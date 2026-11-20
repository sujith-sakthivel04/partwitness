import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BATCH_LIMIT, EMULATOR_PROJECT, SEED_ITEM, chunk, describePlan, operations, parseArgs, planReset, readState, runReset } from "../scripts/reset-demo.js";
import { ITEMS, SEED_OBSERVATIONS, USERS, seedObservationDoc } from "../scripts/seed-emulator.js";
import { SEED_AUTHOR } from "../scripts/seed-project.js";

const AUTHOR = "tech-demo";
const ok = ["--project", "partwitness-demo", "--yes"];
const seededItem = () => ({ revision: 7, state: "OPEN", catalogVersion: "v1" });
const cleanState = () => ({
  items: new Map(ITEMS.map(id => [id, seededItem()])),
  observations: SEED_OBSERVATIONS.map(({ itemId, opId }) => ({ itemId, opId, actorUid: AUTHOR })),
  decisions: [],
});

describe("reset-demo arguments", () => {
  test("a real project needs --project and --yes", () => {
    assert.deepEqual(parseArgs(ok, {}), { project: "partwitness-demo", emulator: false, author: SEED_AUTHOR, dryRun: false });
    assert.throws(() => parseArgs(["--project", "partwitness-demo"], {}), /--yes/);
    assert.throws(() => parseArgs(["--yes"], {}), /--project/);
    assert.throws(() => parseArgs([], {}), /--project/);
    assert.throws(() => parseArgs(["--project", "", "--yes"], {}), /--project/);
    assert.throws(() => parseArgs(["--project", "--yes"], {}), /--project/);
    assert.throws(() => parseArgs(["--project", "x y", "--yes"], {}), /valid project id/);
    assert.throws(() => parseArgs(["--project", "Bad_ID!", "--yes"], {}), /valid project id/);
    assert.throws(() => parseArgs([...ok, "--force"], {}), /Unknown argument/);
  });

  test("demo- ids are emulator-only, and a key file inside the repo is refused", () => {
    assert.throws(() => parseArgs(["--project", "demo-partwitness", "--yes"], {}), /emulator-only/);
    const inside = new URL("../key.json", import.meta.url).pathname.replace(/^\//, "");
    assert.throws(() => parseArgs(ok, { GOOGLE_APPLICATION_CREDENTIALS: inside }), /inside this repository/);
  });

  test("the emulator variable allows no --yes, uses the emulator author, and refuses a real project id", () => {
    const env = { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080" };
    assert.deepEqual(parseArgs([], env), { project: EMULATOR_PROJECT, emulator: true, author: USERS[0].uid, dryRun: false });
    assert.equal(parseArgs(["--project", "demo-other"], env).project, "demo-other");
    assert.throws(() => parseArgs(ok, env), /emulator host variable is set/);
  });

  test("--dry-run needs no --yes against a real project, because it changes nothing", () => {
    assert.equal(parseArgs(["--project", "partwitness-demo", "--dry-run"], {}).dryRun, true);
  });
});

describe("planReset", () => {
  test("a seeded workspace needs nothing", () => {
    const plan = planReset(cleanState(), { author: AUTHOR });
    assert.equal(plan.empty, true);
    assert.deepEqual(describePlan(plan, { project: "p" }), ["Project p: the demo workspace is already in its seeded state. Nothing to do."]);
    assert.deepEqual(operations(plan), []);
  });

  test("decisions and other people's observations go, the seed author's stay", () => {
    const state = cleanState();
    state.decisions.push({ itemId: "item-1", id: "d".repeat(32) }, { itemId: "item-2", id: "e".repeat(32) });
    state.observations.push({ itemId: "item-1", opId: "user-op", actorUid: "somebody" }, { itemId: "item-2", opId: "other", actorUid: "x" });
    state.items.set("item-1", { revision: 8, state: "DECIDED", catalogVersion: "v1", partId: "p01", lastDecisionId: "d".repeat(32) });
    const plan = planReset(state, { author: AUTHOR });
    assert.deepEqual(plan.deleteDecisions.map(d => d.itemId), ["item-1", "item-2"]);
    assert.deepEqual(plan.deleteObservations, [{ itemId: "item-1", opId: "user-op" }, { itemId: "item-2", opId: "other" }]);
    assert.deepEqual(plan.deleteEvidence, plan.deleteObservations, "each deleted observation loses its crop too");
    assert.deepEqual(plan.restoreItems.map(r => r.itemId), ["item-1"]);
    assert.equal(plan.createObservations.length, 0);
    assert.equal(plan.empty, false);
  });

  test("an item with a leftover partId or an extra key is restored, even at revision 7", () => {
    const state = cleanState();
    state.items.set("item-2", { ...seededItem(), partId: "p01" });
    state.items.set("item-3", { ...seededItem(), extra: 1 });
    assert.deepEqual(planReset(state, { author: AUTHOR }).restoreItems.map(r => r.itemId), ["item-2", "item-3"]);
  });

  test("a missing seeded observation is recreated, and a missing item is restored", () => {
    const state = cleanState();
    state.observations = state.observations.filter(obs => obs.opId !== "seed-op-2");
    state.items.delete("item-3");
    const plan = planReset(state, { author: AUTHOR });
    assert.deepEqual(plan.createObservations, [{ itemId: "item-2", opId: "seed-op-2" }]);
    assert.deepEqual(plan.restoreItems, [{ itemId: "item-3", was: null }]);
    assert.match(describePlan(plan, { project: "p" }).join("\
"), /restore item item-3 .*\(it was missing\)/);
  });

  test("a seeded id that someone else wrote is deleted and recreated as the seed author's", () => {
    const state = cleanState();
    state.observations = [{ itemId: "item-1", opId: "seed-op-1", actorUid: "impostor" }, ...state.observations.filter(obs => obs.opId !== "seed-op-1")];
    const plan = planReset(state, { author: AUTHOR });
    assert.deepEqual(plan.deleteObservations, [{ itemId: "item-1", opId: "seed-op-1" }]);
    assert.deepEqual(plan.createObservations, [{ itemId: "item-1", opId: "seed-op-1" }]);
  });

  test("items outside the seed, config, members and the catalog are never in the plan", () => {
    const state = cleanState();
    state.items.set("item-99", { revision: 50, state: "DECIDED", catalogVersion: "v1" });
    state.observations.push({ itemId: "item-99", opId: "x", actorUid: "y" });
    state.decisions.push({ itemId: "item-99", id: "z" });
    const plan = planReset(state, { author: AUTHOR });
    assert.ok(plan.empty);
    for (const op of operations({ ...plan, deleteDecisions: [{ itemId: "item-1", id: "d" }], restoreItems: [{ itemId: "item-1" }], deleteObservations: [{ itemId: "item-1", opId: "o" }], deleteEvidence: [{ itemId: "item-1", opId: "o" }], createObservations: [{ itemId: "item-1", opId: "seed-op-1" }] })) {
      assert.match(op.path, /^items\/item-1\//.source ? /^items\/item-\d/ : /./);
      assert.ok(!/config|members|catalog/.test(op.path), op.path);
    }
  });

  test("the printed plan names every change and says what is left alone", () => {
    const state = cleanState();
    state.decisions.push({ itemId: "item-1", id: "d".repeat(32) });
    state.observations.push({ itemId: "item-1", opId: "user-op", actorUid: "u" });
    state.items.set("item-1", { revision: 9, state: "DECIDED", catalogVersion: "v1", partId: "p" });
    const text = describePlan(planReset(state, { author: AUTHOR }), { project: "p" }).join("\n");
    assert.match(text, /about to change workspaces\/demo/);
    assert.match(text, /delete decision item-1\/d{32}/);
    assert.match(text, /delete observation item-1\/user-op \(and its evidence crop/);
    assert.match(text, /restore item item-1 to revision 7, state OPEN \(was revision 9, state DECIDED\)/);
    assert.match(text, /not touched: config\/demo, members, the catalog/);
    assert.match(describePlan(planReset(state, { author: AUTHOR }), { project: "p", dryRun: true }).join("\n"), /this would change/);
  });
});

describe("batching", () => {
  test("chunk keeps every batch within the limit and loses nothing", () => {
    const list = Array.from({ length: 1001 }, (_, i) => i);
    const batches = chunk(list);
    assert.ok(batches.every(batch => batch.length <= BATCH_LIMIT));
    assert.deepEqual(batches.flat(), list);
    assert.equal(batches.length, 3);
    assert.deepEqual(chunk([]), []);
  });

  test("a large plan is applied in bounded batches through a fake database, then a second plan is empty", async () => {
    const store = new Map();
    const writes = [];
    const fakeDb = {
      doc: path => ({
        path,
        collection: name => ({ doc: id => fakeDb.doc(`${path}/${name}/${id}`), get: async () => ({ docs: [...store.keys()].filter(key => key.startsWith(`${path}/${name}/`) && !key.slice(path.length + name.length + 2).includes("/")).map(key => ({ id: key.split("/").at(-1), data: () => store.get(key) })) }) }),
        get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      }),
      batch: () => {
        const ops = [];
        return {
          delete: ref => ops.push(["delete", ref.path]),
          set: (ref, data) => ops.push(["set", ref.path, data]),
          commit: async () => { writes.push(ops.length); for (const [type, path, data] of ops) { if (type === "delete") store.delete(path); else store.set(path, data); } },
        };
      },
    };
    const base = "workspaces/demo/items";
    for (const id of ITEMS) store.set(`${base}/${id}`, { revision: 9, state: "DECIDED", catalogVersion: "v1", partId: "p" });
    for (let i = 0; i < 1300; i++) store.set(`${base}/item-1/observations/user-${i}`, { actorUid: "user" });
    for (let i = 0; i < 5; i++) store.set(`${base}/item-2/decisions/${String(i).repeat(32).slice(0, 32)}`, { opId: "x" });

    const plan = planReset(await readState(fakeDb), { author: AUTHOR });
    assert.equal(plan.deleteObservations.length, 1300);
    const applied = await runReset(fakeDb, plan, { author: AUTHOR, serverTimestamp: () => "NOW" });
    assert.ok(writes.every(count => count <= BATCH_LIMIT), `batches: ${writes}`);
    assert.equal(applied, operations(plan).length);
    assert.equal(writes.length, Math.ceil(applied / BATCH_LIMIT), "bounded: 2,600 deletes plus a few writes need seven batches, not one");

    for (const id of ITEMS) assert.deepEqual(store.get(`${base}/${id}`), SEED_ITEM);
    assert.equal([...store.keys()].filter(key => key.includes("/observations/user-")).length, 0);
    assert.equal([...store.keys()].filter(key => key.includes("/decisions/")).length, 0);
    for (const { itemId, opId } of SEED_OBSERVATIONS) {
      const doc = store.get(`${base}/${itemId}/observations/${opId}`);
      assert.equal(doc.actorUid, AUTHOR);
      assert.equal(doc.receivedAt, "NOW");
      assert.match(doc.payloadHash, /^[0-9a-f]{64}$/);
    }
    const again = planReset(await readState(fakeDb), { author: AUTHOR });
    assert.equal(again.empty, true, "safe to run twice");
  });
});

describe("against the Firestore emulator (Admin SDK)", () => {
  const require = createRequire(new URL("./package.json", import.meta.url));

  test("a dirty workspace is restored, evidence goes with its observation, and nothing else is touched; twice is a no-op", async () => {
    assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "run through npm test");
    const { initializeApp } = require("firebase-admin/app");
    const { FieldValue, getFirestore } = require("firebase-admin/firestore");
    const db = getFirestore(initializeApp({ projectId: "demo-partwitness-reset" }, "reset-test"));
    const ws = db.doc("workspaces/demo");
    // Untouchables.
    await db.doc("config/demo").set({ joinOpen: false });
    await ws.collection("members").doc("m1").set({ active: true, role: "reviewer" });
    await ws.collection("catalogVersions").doc("v1").collection("parts").doc("p01").set({ manufacturer: "ACME" });
    await ws.collection("items").doc("item-99").set({ revision: 50, state: "DECIDED", catalogVersion: "v1" });
    // A used workspace.
    for (const id of ITEMS) await ws.collection("items").doc(id).set({ revision: 9, state: "DECIDED", catalogVersion: "v1", partId: "p01", lastDecisionId: "d".repeat(32) });
    await ws.collection("items").doc("item-1").collection("decisions").doc("d".repeat(32)).set({ opId: "u1" });
    await ws.collection("items").doc("item-1").collection("observations").doc("u1").set({ actorUid: "someone" });
    await ws.collection("items").doc("item-1").collection("observations").doc("u1").collection("evidence").doc("crop").set({ redacted: true });
    await ws.collection("items").doc("item-2").collection("observations").doc("seed-op-2").set({ ...(await seedObservationDoc(SEED_OBSERVATIONS[1], { actorUid: AUTHOR })), receivedAt: FieldValue.serverTimestamp() });

    const run = async () => {
      const plan = planReset(await readState(db), { author: AUTHOR });
      if (!plan.empty) await runReset(db, plan, { author: AUTHOR, serverTimestamp: () => FieldValue.serverTimestamp() });
      return plan;
    };
    const first = await run();
    assert.equal(first.empty, false);
    assert.deepEqual((await ws.collection("items").doc("item-1").get()).data(), SEED_ITEM);
    assert.equal((await ws.collection("items").doc("item-1").collection("decisions").get()).size, 0);
    assert.equal((await ws.collection("items").doc("item-1").collection("observations").doc("u1").get()).exists, false);
    assert.equal((await ws.collection("items").doc("item-1").collection("observations").doc("u1").collection("evidence").doc("crop").get()).exists, false, "the crop went with its observation");
    for (const { itemId, opId } of SEED_OBSERVATIONS) assert.equal((await ws.collection("items").doc(itemId).collection("observations").doc(opId).get()).exists, true, `${opId} exists`);
    // Untouched.
    assert.deepEqual((await db.doc("config/demo").get()).data(), { joinOpen: false });
    assert.equal((await ws.collection("members").doc("m1").get()).exists, true);
    assert.equal((await ws.collection("catalogVersions").doc("v1").collection("parts").doc("p01").get()).exists, true);
    assert.equal((await ws.collection("items").doc("item-99").get()).data().revision, 50);
    const second = await run();
    assert.equal(second.empty, true, "the second run finds nothing to do");
  });
});
