import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SEED_AUTHOR, parseArgs, planItems, planObservations } from "../scripts/seed-project.js";
import { ITEMS, SEED_OBSERVATIONS, USERS, seedObservationDoc } from "../scripts/seed-emulator.js";
import { canonicalJson, hashedFields, sha256Hex } from "./outbox/hash.js";

const ok = ["--project", "partwitness-demo", "--yes"];

test("seed-project accepts a project id with --yes", () => {
  assert.deepEqual(parseArgs(ok, {}), { project: "partwitness-demo" });
});

test("seed-project refuses without --yes, without --project, or with unknown arguments", () => {
  assert.throws(() => parseArgs(["--project", "partwitness-demo"], {}), /--yes/);
  assert.throws(() => parseArgs(["--yes"], {}), /--project/);
  assert.throws(() => parseArgs(["--project", "--yes"], {}), /--project/);
  assert.throws(() => parseArgs([...ok, "--force"], {}), /Unknown argument/);
  assert.throws(() => parseArgs(["--project", "x y", "--yes"], {}), /valid project id/);
});

test("seed-project refuses when either emulator host variable is set", () => {
  assert.throws(() => parseArgs(ok, { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080" }), /emulator/);
  assert.throws(() => parseArgs(ok, { FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" }), /emulator/);
});

test("seed-project refuses emulator-only demo- ids and key files inside the repo", () => {
  assert.throws(() => parseArgs(["--project", "demo-partwitness", "--yes"], {}), /emulator-only/);
  const inside = fileURLToPath(new URL("../service-account.json", import.meta.url));
  assert.throws(() => parseArgs(ok, { GOOGLE_APPLICATION_CREDENTIALS: inside }), /inside this repository/);
  assert.deepEqual(parseArgs(ok, { GOOGLE_APPLICATION_CREDENTIALS: "/somewhere/else/adc.json" }), { project: "partwitness-demo" });
});

test("planItems writes new items and items at or below the seed revision", () => {
  const plan = planItems(new Map([["item-1", 7], ["item-2", 3]]), 7);
  assert.deepEqual(plan, { write: ITEMS, skipped: [] });
});

test("planItems skips an item whose revision is already higher and reports it", () => {
  const plan = planItems(new Map([["item-1", 8], ["item-3", 12]]), 7);
  assert.deepEqual(plan.write, ["item-2", "item-4", "item-5", "item-6"]);
  assert.deepEqual(plan.skipped, [{ id: "item-1", revision: 8 }, { id: "item-3", revision: 12 }]);
});

test("the script exits 1 with a message before any network call when --yes is missing", () => {
  const script = fileURLToPath(new URL("../scripts/seed-project.js", import.meta.url));
  const run = spawnSync(process.execPath, [script, "--project", "partwitness-demo"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /--yes/);
});

const KEYS = ["actorUid", "baseRevision", "catalogVersion", "engine", "manufacturer", "matchResult", "modelId", "opId", "partNumber", "payloadHash", "promptVersion", "revision", "tokenRefs"];

test("seeded observations: one per seeded item, ids unique, reads are confusable-pair halves", () => {
  assert.deepEqual(SEED_OBSERVATIONS.map(o => o.itemId), ITEMS);
  assert.equal(new Set(SEED_OBSERVATIONS.map(o => o.opId)).size, SEED_OBSERVATIONS.length);
  for (const seeded of SEED_OBSERVATIONS) assert.ok(["NEEDS_REVIEW", "AMBIGUOUS"].includes(seeded.matchResult));
});

test("the observation builder makes a rules-shaped document with a real payloadHash", async () => {
  for (const seeded of SEED_OBSERVATIONS) {
    const doc = await seedObservationDoc(seeded, { actorUid: "tech-demo" });
    assert.deepEqual(Object.keys(doc).sort(), KEYS, "exactly the keys the rules allow, minus receivedAt");
    assert.match(doc.payloadHash, /^[0-9a-f]{64}$/);
    assert.equal(doc.payloadHash, await sha256Hex(canonicalJson(hashedFields({ ...doc, payloadHash: undefined, actorUid: undefined }))));
    assert.deepEqual([doc.engine, doc.modelId, doc.promptVersion, doc.baseRevision, doc.catalogVersion, doc.tokenRefs], ["manual", "manual", "v1", 7, "v1", []]);
    assert.equal(doc.actorUid, "tech-demo");
  }
});

test("the builder takes the author and the item's revision", async () => {
  const doc = await seedObservationDoc(SEED_OBSERVATIONS[0], { actorUid: SEED_AUTHOR, baseRevision: 9 });
  assert.deepEqual([doc.actorUid, doc.baseRevision], ["seed-technician", 9]);
});

test("the real-project author is nobody's uid, so any reviewer may approve", () => {
  assert.ok(!USERS.some(user => user.uid === SEED_AUTHOR));
});

test("planObservations creates only for items with no observation yet, never overwriting", () => {
  assert.deepEqual(planObservations(new Set()).map(o => o.opId), ["seed-op-1", "seed-op-2", "seed-op-3", "seed-op-4", "seed-op-5", "seed-op-6"]);
  assert.deepEqual(planObservations(new Set(["item-2"])).map(o => o.opId), ["seed-op-1", "seed-op-3", "seed-op-4", "seed-op-5", "seed-op-6"]);
  assert.deepEqual(planObservations(new Set(ITEMS)), []);
});
