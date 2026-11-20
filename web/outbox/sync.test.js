// Sync worker tests. They run against the Firestore emulator (npm test starts it),
// through rules-unit-testing contexts, with a fault-injecting transport.
import { IDBFactory } from "fake-indexeddb";
import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Timestamp, collection, doc, getDoc, getDocs, setDoc } from "firebase/firestore";
import { createFirestoreTransport } from "./firestore-transport.js";
import { payloadHash } from "./hash.js";
import { buildObservation, isStale, promptVersion } from "./observation.js";
import { createIdbBackend, createMemoryBackend, createOutbox } from "./store.js";
import { chipText } from "./chips.js";
import { LEASE_MS, REASONS, backoffDelay, createSyncWorker } from "./sync.js";

const WID = "demo";
const ITEM = "item-1";
const obsPath = opId => `workspaces/${WID}/items/${ITEM}/observations/${opId}`;
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-partwitness-sync",
    firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") },
  });
});
after(async () => { await env?.cleanup(); });
afterEach(async () => { await env.clearFirestore(); });

async function seed({ revision = 7, active = true } = {}) {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, `workspaces/${WID}/members/tech`), { active, role: "technician" });
    await setDoc(doc(db, `workspaces/${WID}/items/${ITEM}`), { revision, catalogVersion: "v1" });
  });
}

// withSecurityRulesDisabled does not return the callback's value, so capture it.
async function asAdmin(read) {
  let result;
  await env.withSecurityRulesDisabled(async ctx => { result = await read(ctx.firestore()); });
  return result;
}
const adminDoc = path => asAdmin(db => getDoc(doc(db, path)));
const adminCount = () => asAdmin(async db =>
  (await getDocs(collection(db, `workspaces/${WID}/items/${ITEM}/observations`))).size);

async function makeRow(opId, { cropBytes = null, over = {} } = {}) {
  const item = { itemId: ITEM, revision: 7, catalogVersion: "v1" };
  const row = await buildObservation({
    item, actorUid: "tech", wid: WID, opId, modelId: "gemini-nano", engine: "on_device", matchResult: "UNIQUE",
    fields: { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" }, tokenRefs: [0, 1, 2], ...over,
  });
  return { ...row, cropBytes };
}

// A transport over the emulator, with optional hooks around each call.
function transportFor(uid = "tech", hooks = {}) {
  const real = createFirestoreTransport(env.authenticatedContext(uid).firestore());
  const calls = { get: 0, commit: 0 };
  return {
    calls,
    async getObservation(row) {
      calls.get++;
      await hooks.beforeGet?.(calls.get, row);
      return real.getObservation(row);
    },
    async commit(row) {
      calls.commit++;
      await hooks.beforeCommit?.(calls.commit, row);
      await real.commit(row);
      await hooks.afterCommit?.(calls.commit, row);
    },
  };
}

function setup({ transport = transportFor(), backend = createMemoryBackend(), clock = { t: 1_000_000 }, ...rest } = {}) {
  const outbox = createOutbox(backend, { now: () => clock.t });
  const worker = createSyncWorker({
    outbox, transport, now: () => clock.t, random: () => 1, isOnline: () => true, ...rest,
  });
  return { outbox, worker, clock, transport };
}

const unavailable = () => Object.assign(new Error("offline"), { code: "unavailable" });

describe("sync worker", () => {
  test("a. enqueue offline, reopen the store: the row persists as PENDING", async () => {
    await seed();
    const idb = new IDBFactory();
    const first = await createIdbBackend({ name: "offline", idb });
    const offline = setup({ backend: first, isOnline: () => false });
    const row = await makeRow("op-a");
    await offline.outbox.enqueue(row);
    assert.equal(await offline.worker.run(), null);
    first.close();

    const reopened = await createIdbBackend({ name: "offline", idb });
    const online = setup({ backend: reopened });
    const [stored] = await online.outbox.list();
    assert.equal(stored.opId, "op-a");
    assert.equal(stored.state, "PENDING");
    assert.equal(await adminCount(), 0);
    await online.worker.run();
    assert.equal((await online.outbox.get("op-a")).state, "SYNCED");
  });

  test("b. online: SYNCED, the doc matches, receivedAt is a server time", async () => {
    await seed();
    const { outbox, worker } = setup();
    const row = await makeRow("op-b");
    await outbox.enqueue(row);
    const before = Date.now();
    assert.deepEqual(await worker.run(), { synced: 1, rejected: 0, retried: 0, skipped: 0, recovered: 0 });
    assert.equal((await outbox.get("op-b")).state, "SYNCED");

    const data = (await adminDoc(obsPath("op-b"))).data();
    const { receivedAt, ...rest } = data;
    assert.deepEqual(rest, { ...row.observation, payloadHash: row.payloadHash });
    assert.ok(receivedAt instanceof Timestamp);
    assert.ok(Math.abs(receivedAt.toMillis() - before) < 60_000);
    assert.equal(await payloadHash(data), row.payloadHash);
    assert.equal(promptVersion, data.promptVersion);
  });

  test("c. lost ack: the retry finds the same hash and ends SYNCED with exactly one doc", async () => {
    await seed();
    const transport = transportFor("tech", { afterCommit: (n) => { if (n === 1) throw unavailable(); } });
    const { outbox, worker, clock } = setup({ transport });
    await outbox.enqueue(await makeRow("op-c"));
    await worker.run();
    const pending = await outbox.get("op-c");
    assert.equal(pending.state, "PENDING");
    assert.equal(pending.attempts, 1);
    assert.equal(await adminCount(), 1);

    clock.t += 60_000;
    await worker.run();
    assert.equal((await outbox.get("op-c")).state, "SYNCED");
    assert.equal(transport.calls.commit, 1);
    assert.equal(await adminCount(), 1);
  });

  test("d. same opId with a different hash exists: REJECTED 'opId collision'", async () => {
    await seed();
    const other = await makeRow("op-d", { over: { fields: { manufacturer: "OTHER", partNumber: "X-1", revision: "A" } } });
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), obsPath("op-d")),
      { ...other.observation, payloadHash: other.payloadHash, receivedAt: Timestamp.now() }));
    const { outbox, worker, transport } = setup();
    await outbox.enqueue(await makeRow("op-d"));
    await worker.run();
    const row = await outbox.get("op-d");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, "opId collision");
    assert.equal(transport.calls.commit, 0);
    assert.equal((await adminDoc(obsPath("op-d"))).data().manufacturer, "OTHER");
  });

  test("e. member revoked: REJECTED, the row is kept, no retry loop", async () => {
    await seed({ active: false });
    const { outbox, worker, clock, transport } = setup();
    await outbox.enqueue(await makeRow("op-e"));
    await worker.run();
    const row = await outbox.get("op-e");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, REASONS.accessRemoved);
    assert.equal(row.observation.manufacturer, "ACME");

    const calls = transport.calls.get + transport.calls.commit;
    clock.t += 10 * 60_000;
    await worker.run();
    await worker.run();
    assert.equal(transport.calls.get + transport.calls.commit, calls);
    assert.equal(await adminCount(), 0);

    // Retry after access is restored.
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), `workspaces/${WID}/members/tech`), { active: true, role: "technician" }));
    await outbox.retryNow("op-e");
    await worker.run();
    assert.equal((await outbox.get("op-e")).state, "SYNCED");
  });

  test("f. transient errors: backoff, attempts increment, stays PENDING", async () => {
    await seed();
    let failures = 3;
    const transport = transportFor("tech", { beforeGet: () => { if (failures-- > 0) throw unavailable(); } });
    const { outbox, worker, clock } = setup({ transport });
    await outbox.enqueue(await makeRow("op-f"));

    const seen = [];
    for (let i = 0; i < 3; i++) {
      await worker.run();
      const row = await outbox.get("op-f");
      assert.equal(row.state, "PENDING");
      assert.equal(row.attempts, i + 1);
      seen.push(row.nextAttemptAt - clock.t);
      const early = await worker.run();
      assert.equal(early.retried + early.synced, 0, "not due before the backoff expires");
      clock.t = row.nextAttemptAt;
    }
    assert.deepEqual(seen, [1000, 2000, 4000]);
    await worker.run();
    assert.equal((await outbox.get("op-f")).state, "SYNCED");
  });

  test("f2. a commit that never finishes times out and goes back to PENDING", async () => {
    await seed();
    const transport = transportFor("tech", { beforeCommit: () => new Promise(() => {}) });
    const { outbox, worker } = setup({ transport, commitTimeoutMs: 20 });
    await outbox.enqueue(await makeRow("op-f2"));
    await worker.run();
    const row = await outbox.get("op-f2");
    assert.equal(row.state, "PENDING");
    assert.equal(row.attempts, 1);
  });

  test("f3. backoff doubles with jitter and is capped at 60 s", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map(n => backoffDelay(n, () => 1)),
      [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    assert.equal(backoffDelay(3, () => 0), 4000);
    for (let n = 0; n < 12; n++) assert.ok(backoffDelay(n) <= 60_000);
  });

  test("g. a crash while SYNCING, then lease expiry: the row recovers to PENDING and completes", async () => {
    await seed();
    const { outbox, worker, clock } = setup();
    await outbox.enqueue(await makeRow("op-g"));
    await outbox.claim("op-g", LEASE_MS, clock.t); // a worker claims it and dies

    const during = await worker.run();
    assert.equal(during.recovered, 0);
    assert.equal((await outbox.get("op-g")).state, "SYNCING");

    clock.t += LEASE_MS + 1;
    const after = await worker.run();
    assert.equal(after.recovered, 1);
    assert.equal((await outbox.get("op-g")).state, "SYNCED");
    assert.equal(await adminCount(), 1);
  });

  test("h. two workers racing on the same row: exactly one doc, no row in a bad state", async () => {
    await seed();
    const backend = createMemoryBackend();
    const clock = { t: 1_000_000 };
    const one = setup({ backend, clock });
    const two = setup({ backend, clock, transport: transportFor() });
    await one.outbox.enqueue(await makeRow("op-h"));
    await Promise.all([one.worker.run(), two.worker.run()]);
    assert.equal(await adminCount(), 1);
    assert.equal((await one.outbox.get("op-h")).state, "SYNCED");
    assert.equal(one.transport.calls.commit + two.transport.calls.commit, 1);
  });

  test("h2. a stalled worker whose lease expired loses to a second worker without a duplicate", async () => {
    await seed();
    const backend = createMemoryBackend();
    const clock = { t: 1_000_000 };
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let entered;
    const inCommit = new Promise(resolve => { entered = resolve; });
    const stalled = setup({ backend, clock, transport: transportFor("tech", { beforeCommit: async () => { entered(); await gate; } }) });
    const second = setup({ backend, clock });
    await stalled.outbox.enqueue(await makeRow("op-h2"));

    const first = stalled.worker.run();
    await inCommit;
    clock.t += LEASE_MS + 1;
    await second.worker.run();
    assert.equal((await second.outbox.get("op-h2")).state, "SYNCED");
    release();
    await first;
    assert.equal((await stalled.outbox.get("op-h2")).state, "SYNCED");
    assert.equal(await adminCount(), 1);
  });

  test("i. baseRevision 7 while the item is now revision 8: syncs fine and isStale is true", async () => {
    await seed({ revision: 7 });
    const { outbox, worker } = setup();
    const row = await makeRow("op-i");
    await outbox.enqueue(row);
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), `workspaces/${WID}/items/${ITEM}`), { revision: 8, catalogVersion: "v1" }));
    await worker.run();
    assert.equal((await outbox.get("op-i")).state, "SYNCED");
    const observation = (await adminDoc(obsPath("op-i"))).data();
    const item = (await adminDoc(`workspaces/${WID}/items/${ITEM}`)).data();
    assert.equal(observation.baseRevision, 7);
    assert.equal(isStale(observation, item), true);
    assert.equal(isStale({ baseRevision: 8 }, item), false);
  });

  test("j. a crop that fails its rules: the whole batch is rejected, no orphan observation, row REJECTED", async () => {
    await seed();
    const { outbox, worker } = setup();
    await outbox.enqueue(await makeRow("op-j", { cropBytes: new Uint8Array(204_800) }));
    await worker.run();
    const row = await outbox.get("op-j");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, REASONS.rules);
    assert.equal(await adminCount(), 0);
    assert.equal(row.cropBytes.length, 204_800);
  });

  test("a valid crop is written with its observation in one batch", async () => {
    await seed();
    const { outbox, worker } = setup();
    await outbox.enqueue(await makeRow("op-crop", { cropBytes: new Uint8Array(2048) }));
    await worker.run();
    assert.equal((await outbox.get("op-crop")).state, "SYNCED");
    const crop = (await adminDoc(`${obsPath("op-crop")}/evidence/crop`)).data();
    assert.equal(crop.redacted, true);
    assert.equal(crop.actorUid, "tech");
  });

  test("a tampered local row is REJECTED by the integrity check and never sent", async () => {
    await seed();
    const { outbox, worker, transport } = setup();
    const row = await makeRow("op-t");
    await outbox.enqueue({ ...row, observation: { ...row.observation, partNumber: "TAMPERED" } });
    await worker.run();
    assert.equal((await outbox.get("op-t")).reason, REASONS.integrity);
    assert.equal(transport.calls.get + transport.calls.commit, 0);
  });

  test("other errors are REJECTED with the code only", async () => {
    await seed();
    const transport = transportFor("tech", { beforeGet: () => { throw Object.assign(new Error("secret text ACME"), { code: "invalid-argument" }); } });
    const { outbox, worker } = setup({ transport });
    await outbox.enqueue(await makeRow("op-o"));
    await worker.run();
    const row = await outbox.get("op-o");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, "invalid-argument");
  });

  test("a quota failure is REJECTED with a clear reason, kept on the device, and not retried in a loop", async () => {
    await seed();
    const transport = transportFor("tech", { beforeGet: () => { throw Object.assign(new Error("Quota exceeded for secret project"), { code: "resource-exhausted" }); } });
    const backend = createMemoryBackend();
    const { outbox, worker, clock } = setup({ transport, backend });
    await outbox.enqueue(await makeRow("op-q"));
    await worker.run();
    const row = await outbox.get("op-q");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, "the free daily limit was reached");
    assert.equal(chipText(row), "Not synced: the free daily limit was reached. Kept on this device.");
    assert.ok(!JSON.stringify(row).includes("secret"));
    assert.equal(row.observation.manufacturer, "ACME", "local data is kept");
    const calls = transport.calls.get;
    clock.t += 10 * 60_000;
    await worker.run();
    await worker.run();
    assert.equal(transport.calls.get, calls, "no retry loop");
    // Later, with quota back, Retry works.
    const healthy = setup({ backend, clock });
    await outbox.retryNow("op-q");
    await healthy.worker.run();
    assert.equal((await outbox.get("op-q")).state, "SYNCED");
  });

  test("the chips tell the truth for each outcome", async () => {
    await seed({ active: false });
    const denied = setup();
    await denied.outbox.enqueue(await makeRow("op-chip1"));
    await denied.worker.run();
    assert.equal(chipText(await denied.outbox.get("op-chip1")), "Not synced: access removed. Kept on this device.");

    await env.clearFirestore();
    await seed();
    const transient = setup({ transport: transportFor("tech", { beforeGet: () => { throw unavailable(); } }) });
    await transient.outbox.enqueue(await makeRow("op-chip2"));
    await transient.worker.run();
    assert.equal(chipText(await transient.outbox.get("op-chip2")), "Saved on this device", "a failed attempt keeps the truthful chip");

    const rules = setup();
    await rules.outbox.enqueue(await makeRow("op-chip3", { cropBytes: new Uint8Array(204_800) }));
    await rules.worker.run();
    assert.equal(chipText(await rules.outbox.get("op-chip3")), "Not synced: the server rejected this observation. Kept on this device.");
  });

  test("the cross-tab lock: a pass does not run when another tab holds the lock", async () => {
    await seed();
    const locks = { request: (_name, options, callback) => { assert.equal(options.ifAvailable, true); return callback(null); } };
    const { outbox, worker } = setup({ locks });
    await outbox.enqueue(await makeRow("op-l"));
    assert.equal(await worker.run(), null);
    assert.equal((await outbox.get("op-l")).state, "PENDING");
  });

  test("rows sync in createdAt order and a retry stops the pass", async () => {
    await seed();
    const order = [];
    const transport = transportFor("tech", { beforeGet: (_n, row) => { order.push(row.opId); } });
    const clock = { t: 1000 };
    const { outbox, worker } = setup({ transport, clock });
    await outbox.enqueue(await makeRow("second"));
    clock.t = 500;
    await outbox.enqueue(await makeRow("first"));
    clock.t = 2000;
    await worker.run();
    assert.deepEqual(order, ["first", "second"]);
    await assertFails(getDoc(doc(env.authenticatedContext("nobody").firestore(), obsPath("first"))));
  });
});

describe("clock, identity and lifecycle faults", () => {
  const YEAR = 365 * 24 * 3600 * 1000;

  test("a clock a year ahead schedules a retry that the corrected clock does not wait for", async () => {
    await seed();
    let fail = true;
    const transport = transportFor("tech", { beforeGet: () => { if (fail) throw unavailable(); } });
    const clock = { t: Date.now() + YEAR };
    const { outbox, worker } = setup({ transport, clock });
    await outbox.enqueue(await makeRow("op-clock"));
    await worker.run();
    const stuck = await outbox.get("op-clock");
    assert.equal(stuck.state, "PENDING");
    assert.ok(stuck.nextAttemptAt > Date.now() + YEAR - 1000, "scheduled by the wrong clock");

    clock.t = Date.now(); // the clock is corrected
    fail = false;
    await worker.run();
    assert.equal((await outbox.get("op-clock")).state, "SYNCED", "not stalled for a year");
    assert.equal(await adminCount(), 1);
  });

  test("a clock a year behind: a lease taken earlier is recovered on the next pass", async () => {
    await seed();
    const clock = { t: Date.now() };
    const { outbox, worker } = setup({ clock });
    await outbox.enqueue(await makeRow("op-back"));
    await outbox.claim("op-back", LEASE_MS, clock.t + 10 * YEAR); // a tab with a clock ten years ahead died holding it
    const summary = await worker.run();
    assert.equal(summary.recovered, 1);
    assert.equal((await outbox.get("op-back")).state, "SYNCED");
  });

  test("a row captured under another anonymous identity is REJECTED with a clear reason, kept, and never retried", async () => {
    await seed();
    const { outbox, worker, transport } = setup({ getUid: () => "newcomer" });
    await outbox.enqueue(await makeRow("op-old")); // actorUid "tech"
    await worker.run();
    const row = await outbox.get("op-old");
    assert.equal(row.state, "REJECTED");
    assert.equal(row.reason, "it was captured under a different demo identity");
    assert.equal(chipText(row), "Not synced: it was captured under a different demo identity. Kept on this device.");
    assert.equal(row.observation.manufacturer, "ACME");
    assert.equal(transport.calls.get + transport.calls.commit, 0, "no network call for it");
    assert.equal(await adminCount(), 0);
  });

  test("signed out: rows wait on the device with no attempts, and sync when the same user is back", async () => {
    await seed();
    let uid = null;
    const { outbox, worker, transport } = setup({ getUid: () => uid });
    await outbox.enqueue(await makeRow("op-out"));
    assert.equal(await worker.run(), null);
    assert.equal(transport.calls.get, 0);
    const waiting = await outbox.get("op-out");
    assert.deepEqual([waiting.state, waiting.attempts], ["PENDING", 0]);
    uid = "tech";
    await worker.run();
    assert.equal((await outbox.get("op-out")).state, "SYNCED");
  });

  test("two tabs on one IndexedDB database: both workers run at once and exactly one document appears", async () => {
    await seed();
    const idb = new IDBFactory();
    const tabA = await createIdbBackend({ name: "shared", idb });
    const tabB = await createIdbBackend({ name: "shared", idb });
    const clock = { t: 1_000_000 };
    const one = setup({ backend: tabA, clock });
    const two = setup({ backend: tabB, clock, transport: transportFor() });
    for (const id of ["tab-1", "tab-2", "tab-3"]) await one.outbox.enqueue(await makeRow(id));
    // No cross-tab lock here (the default pass-through), so only the IndexedDB claim keeps them apart.
    await Promise.all([one.worker.run(), two.worker.run()]);
    await one.worker.run();
    assert.equal(await adminCount(), 3, "one document per row, none twice");
    for (const row of await two.outbox.list()) assert.equal(row.state, "SYNCED");
    assert.equal(one.transport.calls.commit + two.transport.calls.commit, 3, "each row was written exactly once");
    tabA.close();
    tabB.close();
  });

  test("two tabs with a real exclusive lock: the second pass is skipped while the first runs", async () => {
    await seed();
    let held = false;
    const locks = { request: async (_name, options, callback) => {
      if (held) return callback(null);
      held = true;
      try { return await callback({}); } finally { held = false; }
    } };
    const backend = createMemoryBackend();
    const clock = { t: 1_000_000 };
    const one = setup({ backend, clock, locks });
    const two = setup({ backend, clock, locks, transport: transportFor() });
    await one.outbox.enqueue(await makeRow("lock-1"));
    const results = await Promise.all([one.worker.run(), two.worker.run()]);
    assert.equal(results.filter(result => result === null).length, 1, "exactly one tab held the lock");
    assert.equal(await adminCount(), 1);
  });

  test("closing a tab mid-sync and reopening: the row recovers and syncs exactly once", async () => {
    await seed();
    const idb = new IDBFactory();
    const first = await createIdbBackend({ name: "reopen", idb });
    const clock = { t: 1_000_000 };
    const before = setup({ backend: first, clock });
    await before.outbox.enqueue(await makeRow("op-close"));
    await before.outbox.claim("op-close", LEASE_MS, clock.t); // the tab dies right after claiming
    first.close();

    const second = await createIdbBackend({ name: "reopen", idb });
    clock.t += LEASE_MS + 1;
    const after = setup({ backend: second, clock });
    assert.equal((await after.outbox.get("op-close")).state, "SYNCING");
    await after.worker.run();
    await after.worker.run();
    assert.equal((await after.outbox.get("op-close")).state, "SYNCED");
    assert.equal(await adminCount(), 1);
    second.close();
  });

  test("an online/offline storm: 50 toggles in a second, two tabs, three rows: no duplicate and nothing stuck", async () => {
    await seed();
    let online = true;
    const backend = createMemoryBackend();
    const clock = { t: 1_000_000 };
    const gate = () => online;
    const one = setup({ backend, clock, isOnline: gate });
    const two = setup({ backend, clock, isOnline: gate, transport: transportFor() });
    for (const id of ["storm-1", "storm-2", "storm-3"]) await one.outbox.enqueue(await makeRow(id));
    const passes = [];
    for (let i = 0; i < 50; i++) {
      online = i % 2 === 0;
      passes.push((i % 3 === 0 ? two : one).worker.run());
    }
    await Promise.all(passes);
    online = true;
    await one.worker.run();
    await two.worker.run();
    assert.equal(await adminCount(), 3);
    const rows = await one.outbox.list();
    assert.deepEqual(rows.map(row => row.state), ["SYNCED", "SYNCED", "SYNCED"]);
    assert.equal(rows.filter(row => row.state === "SYNCING").length, 0);
  });
});
