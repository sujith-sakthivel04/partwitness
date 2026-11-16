import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, planItems } from "../scripts/seed-project.js";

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
  assert.deepEqual(plan, { write: ["item-1", "item-2", "item-3"], skipped: [] });
});

test("planItems skips an item whose revision is already higher and reports it", () => {
  const plan = planItems(new Map([["item-1", 8], ["item-3", 12]]), 7);
  assert.deepEqual(plan.write, ["item-2"]);
  assert.deepEqual(plan.skipped, [{ id: "item-1", revision: 8 }, { id: "item-3", revision: 12 }]);
});

test("the script exits 1 with a message before any network call when --yes is missing", () => {
  const script = fileURLToPath(new URL("../scripts/seed-project.js", import.meta.url));
  const run = spawnSync(process.execPath, [script, "--project", "partwitness-demo"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /--yes/);
});
