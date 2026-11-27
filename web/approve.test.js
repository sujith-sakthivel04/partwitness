import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { APPROVE_MESSAGES, ApproveError, MAX_RETRIES, approve, approveMessage, commandIdFor, revisionMessage, staleMessage } from "./approve.js";
import { backoffDelay } from "./outbox/sync.js";

const command = { wid: "demo", itemId: "item-1", opId: "op-1", decidedPartId: "p1", expectedItemRevision: 7 };
const sha32 = text => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 32);

// A fake Firestore: docs by path, a transaction runner with scripted failures, and call records.
function fake({ docs = {}, failures = [], reads } = {}) {
  const store = new Map(Object.entries(docs));
  const log = { runs: 0, sets: [], updates: [], sleeps: [] };
  const snap = path => ({ exists: () => store.has(path), data: () => structuredClone(store.get(path)) });
  const deps = {
    run: async (_db, work) => {
      log.runs++;
      const failure = failures.shift();
      if (failure) throw failure;
      const staged = { sets: [], updates: [] };
      const result = await work({
        get: async ref => snap(ref.path),
        set: (ref, data) => staged.sets.push([ref.path, data]),
        update: (ref, data) => staged.updates.push([ref.path, data]),
      });
      log.sets.push(...staged.sets);
      log.updates.push(...staged.updates);
      return result;
    },
    docRef: (_db, path) => ({ path }),
    read: reads ?? (async ref => snap(ref.path)),
    now: () => "SERVER_TIME",
    sleep: async ms => { log.sleeps.push(ms); },
    random: () => 1,
    isOnline: () => true,
  };
  return { deps, log, store };
}

const base = "workspaces/demo/items/item-1";
const world = (over = {}) => ({
  [base]: { revision: 7, catalogVersion: "v1", state: "OPEN" },
  [`${base}/observations/op-1`]: { actorUid: "tech", baseRevision: 7 },
  ...over,
});
const call = (f, over = {}) => approve({ db: {}, uid: "rev", ...command, ...over }, f.deps);
const err = code => Object.assign(new Error(code), { code });

describe("commandId", () => {
  test("is the first 32 hex characters of SHA-256 over the canonical command, and deterministic", async () => {
    const canonical = '{"decidedPartId":"p1","expectedItemRevision":7,"itemId":"item-1","opId":"op-1","wid":"demo"}';
    const id = await commandIdFor(command);
    assert.equal(id, sha32(canonical));
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.equal(await commandIdFor({ ...command }), id);
    assert.equal(await commandIdFor({ expectedItemRevision: 7, wid: "demo", opId: "op-1", itemId: "item-1", decidedPartId: "p1" }), id, "key order does not matter");
  });

  test("changes when any field changes", async () => {
    const id = await commandIdFor(command);
    for (const change of [{ wid: "w2" }, { itemId: "item-2" }, { opId: "op-2" }, { decidedPartId: "p2" }, { expectedItemRevision: 8 }]) {
      assert.notEqual(await commandIdFor({ ...command, ...change }), id);
    }
  });
});

describe("approve", () => {
  test("writes the decision under the commandId and moves the item by exactly one revision", async () => {
    const f = fake({ docs: world() });
    const result = await call(f);
    const id = await commandIdFor(command);
    assert.equal(result.decisionId, id);
    assert.equal(result.receipt, false);
    assert.deepEqual(f.log.sets, [[`${base}/decisions/${id}`, {
      opId: "op-1", decidedPartId: "p1", catalogVersion: "v1", fromRevision: 7, toRevision: 8,
      actorUid: "rev", observationActorUid: "tech", stale: false, decidedAt: "SERVER_TIME",
    }]]);
    assert.deepEqual(f.log.updates, [[base, { revision: 8, partId: "p1", lastDecisionId: id, state: "DECIDED" }]]);
  });

  test("a decision under the same id with the same values and author is returned as the receipt, writing nothing", async () => {
    const id = await commandIdFor(command);
    const decision = { opId: "op-1", decidedPartId: "p1", fromRevision: 7, toRevision: 8, actorUid: "rev" };
    const f = fake({ docs: world({ [`${base}/decisions/${id}`]: decision, [base]: { revision: 8, catalogVersion: "v1" } }) });
    const result = await call(f);
    assert.deepEqual(result, { decisionId: id, decision, receipt: true });
    assert.equal(f.log.sets.length + f.log.updates.length, 0);
  });

  test("the same id with different values fails already-exists", async () => {
    const id = await commandIdFor(command);
    const f = fake({ docs: world({ [`${base}/decisions/${id}`]: { opId: "op-1", decidedPartId: "other", fromRevision: 7, actorUid: "rev" } }) });
    await assert.rejects(call(f), error => error.reason === "already-exists");
  });

  test("the same choice made first by another reviewer reports the new revision", async () => {
    const id = await commandIdFor(command);
    const f = fake({ docs: world({ [`${base}/decisions/${id}`]: { opId: "op-1", decidedPartId: "p1", fromRevision: 7, toRevision: 8, actorUid: "rev2" } }) });
    await assert.rejects(call(f), error => error.reason === "revision" && error.currentRevision === 8);
  });

  test("a changed item fails with the current revision and writes nothing", async () => {
    const f = fake({ docs: world({ [base]: { revision: 9, catalogVersion: "v1" } }) });
    await assert.rejects(call(f), error => error.reason === "revision" && error.currentRevision === 9);
    assert.equal(f.log.sets.length, 0);
  });

  test("self-approval fails with self", async () => {
    const f = fake({ docs: world({ [`${base}/observations/op-1`]: { actorUid: "rev", baseRevision: 7 } }) });
    await assert.rejects(call(f), error => error.reason === "self");
    assert.equal(f.log.sets.length, 0);
  });

  test("a stale observation needs confirmStale, and the decision records stale true when confirmed", async () => {
    const docs = world({ [`${base}/observations/op-1`]: { actorUid: "tech", baseRevision: 5 } });
    const f = fake({ docs });
    await assert.rejects(call(f), error => error.reason === "stale" && error.baseRevision === 5 && error.currentRevision === 7);
    assert.equal(f.log.sets.length, 0);
    await call(f, { confirmStale: true });
    assert.equal(f.log.sets[0][1].stale, true);
  });

  test("a missing item or observation fails with not-found", async () => {
    await assert.rejects(call(fake({ docs: {} })), error => error.reason === "not-found");
    await assert.rejects(call(fake({ docs: { [base]: { revision: 7, catalogVersion: "v1" } } })), error => error.reason === "not-found");
  });

  test("offline: fails with the connection message and starts no transaction", async () => {
    const f = fake({ docs: world() });
    f.deps.isOnline = () => false;
    await assert.rejects(call(f), error => error.reason === "offline" && approveMessage(error) === "Approving needs a connection");
    assert.equal(f.log.runs, 0);
  });
});

describe("retries", () => {
  test("unavailable is retried with the same commandId and the backoff helper, then succeeds", async () => {
    const f = fake({ docs: world(), failures: [err("unavailable"), err("deadline-exceeded")] });
    const result = await call(f);
    assert.equal(f.log.runs, 3);
    assert.deepEqual(f.log.sleeps, [backoffDelay(0, () => 1), backoffDelay(1, () => 1)]);
    assert.equal(result.decisionId, await commandIdFor(command));
    assert.equal(f.log.sets.length, 1, "only the attempt that succeeded wrote");
  });

  test("a retry after a commit that did succeed finds its own decision and writes nothing more", async () => {
    const id = await commandIdFor(command);
    const f = fake({ docs: world() });
    const original = f.deps.run;
    let first = true;
    f.deps.run = async (db, work) => {
      const result = await original(db, work);
      f.store.set(`${base}/decisions/${id}`, { ...f.log.sets[0][1] });
      f.store.set(base, { revision: 8, catalogVersion: "v1" });
      if (first) { first = false; throw err("unavailable"); }
      return result;
    };
    const result = await call(f);
    assert.equal(result.receipt, true);
    assert.equal(f.log.sets.length, 1);
    assert.equal(f.log.updates.length, 1);
  });

  test("gives up after the maximum number of retries and throws the last error", async () => {
    const f = fake({ docs: world(), failures: Array.from({ length: MAX_RETRIES + 3 }, () => err("unavailable")) });
    await assert.rejects(call(f), error => error.code === "unavailable");
    assert.equal(f.log.runs, MAX_RETRIES + 1);
    assert.equal(f.log.sleeps.length, MAX_RETRIES);
  });

  test("permission-denied, revision, stale, self, already-exists and unknown errors are never retried", async () => {
    const cases = [
      [fake({ docs: world(), failures: [err("permission-denied")] }), {}],
      [fake({ docs: world(), failures: [err("invalid-argument")] }), {}],
      [fake({ docs: world({ [base]: { revision: 9, catalogVersion: "v1" } }) }), {}],
      [fake({ docs: world({ [`${base}/observations/op-1`]: { actorUid: "tech", baseRevision: 1 } }) }), {}],
      [fake({ docs: world({ [`${base}/observations/op-1`]: { actorUid: "rev", baseRevision: 7 } }) }), {}],
    ];
    for (const [f, over] of cases) {
      await assert.rejects(call(f, over));
      assert.equal(f.log.runs, 1);
      assert.equal(f.log.sleeps.length, 0);
    }
  });
});

describe("a commit denied by the rules", () => {
  test("is a revision error when the item moved on (another reviewer committed first)", async () => {
    const f = fake({ docs: world({ [base]: { revision: 8, catalogVersion: "v1" } }), failures: [err("permission-denied")] });
    await assert.rejects(call(f), error => error.reason === "revision" && error.currentRevision === 8);
    assert.equal(f.log.runs, 1);
  });

  test("is our own receipt when our decision is already there", async () => {
    const id = await commandIdFor(command);
    const decision = { opId: "op-1", decidedPartId: "p1", fromRevision: 7, toRevision: 8, actorUid: "rev" };
    const f = fake({ docs: world({ [`${base}/decisions/${id}`]: decision, [base]: { revision: 8, catalogVersion: "v1" } }), failures: [err("permission-denied")] });
    assert.equal((await call(f)).receipt, true);
  });

  test("stays permission-denied when nothing moved, or when the read-back fails", async () => {
    const quiet = fake({ docs: world(), failures: [err("permission-denied")] });
    await assert.rejects(call(quiet), error => error.code === "permission-denied");
    const broken = fake({ docs: world(), failures: [err("permission-denied")], reads: async () => { throw err("unavailable"); } });
    await assert.rejects(call(broken), error => error.code === "permission-denied");
  });
});

describe("messages", () => {
  test("approved and each failure map to the documented text", () => {
    assert.equal(approveMessage({ decisionId: "x" }), "Approved.");
    assert.equal(approveMessage(new ApproveError("revision", { currentRevision: 9 })), "Item changed to version 9. Review again?");
    assert.equal(approveMessage(new ApproveError("stale", { baseRevision: 5, currentRevision: 7 })), "Based on version 5, current is 7. Confirm against the current version.");
    assert.equal(approveMessage(new ApproveError("self")), "You saved this observation; a different reviewer must approve it.");
    assert.equal(approveMessage(Object.assign(new Error("x"), { code: "permission-denied" })), "Only reviewers can approve.");
    assert.equal(approveMessage(new ApproveError("offline")), "Approving needs a connection");
  });

  test("message helpers and constants agree", () => {
    assert.equal(revisionMessage(3), "Item changed to version 3. Review again?");
    assert.equal(staleMessage(1, 2), "Based on version 1, current is 2. Confirm against the current version.");
    assert.equal(APPROVE_MESSAGES.denied, "Only reviewers can approve.");
  });

  test("an unknown failure shows the code only, never server text", () => {
    const text = approveMessage(Object.assign(new Error("secret server text"), { code: "internal" }));
    assert.equal(text, "Could not approve: internal");
    assert.ok(!text.includes("secret"));
  });
});

describe("quota", () => {
  test("resource-exhausted has its own message, never server text", () => {
    const text = approveMessage(Object.assign(new Error("Quota exceeded for project secret-123"), { code: "resource-exhausted" }));
    assert.equal(text, "The free daily limit was reached. Try again tomorrow.");
    assert.ok(!text.includes("secret"));
  });

  test("approve() does not retry a quota failure and does not read back or write anything", async () => {
    let reads = 0;
    const f = fake({ docs: world(), failures: [err("resource-exhausted")], reads: async () => { reads++; throw err("resource-exhausted"); } });
    await assert.rejects(call(f), error => error.code === "resource-exhausted" && approveMessage(error).includes("daily limit"));
    assert.equal(f.log.runs, 1);
    assert.equal(f.log.sleeps.length, 0);
    assert.equal(reads, 0);
    assert.equal(f.log.sets.length + f.log.updates.length, 0);
  });
});
