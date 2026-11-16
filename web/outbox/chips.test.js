import { test } from "node:test";
import assert from "node:assert/strict";
import { chipText, exportJson } from "./chips.js";

test("chip text comes from outbox state", () => {
  assert.equal(chipText({ state: "PENDING", attempts: 3 }), "Saved on this device");
  assert.equal(chipText({ state: "SYNCING" }), "Syncing...");
  assert.equal(chipText({ state: "SYNCED" }), "Synced");
  assert.equal(chipText({ state: "REJECTED", reason: "access removed" }), "Not synced: access removed. Kept on this device.");
  assert.throws(() => chipText({ state: "DONE" }), TypeError);
});

test("export JSON keeps the observation and leaves the crop out", () => {
  const row = { opId: "o", wid: "demo", itemId: "i", observation: { manufacturer: "ACME" }, payloadHash: "h", state: "REJECTED", reason: "x", createdAt: 1, cropBytes: new Uint8Array(3) };
  const parsed = JSON.parse(exportJson(row));
  assert.equal(parsed.observation.manufacturer, "ACME");
  assert.equal("cropBytes" in parsed, false);
});
