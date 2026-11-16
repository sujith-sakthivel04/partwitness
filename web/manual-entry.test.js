import assert from "node:assert/strict";
import test from "node:test";
import { interpret } from "./interpret.js";
import { manualFallback, matchManualEntry } from "./manual-entry.js";
import { modelStub, payloadFor, response } from "./test/model-stub.js";

const tokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "S/N:", "SYN4471920"]
  .map(text => ({ text, confidence: 99 }));
const suggestions = { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" };

test("prefills manual suggestions from the first word and prefix values", () => {
  assert.deepEqual(manualFallback("unavailable", tokens), suggestions);
  assert.deepEqual(manualFallback("capped", []), { manufacturer: "", partNumber: "", revision: "" });
  assert.equal(manualFallback("proposed", tokens), null);
});

test("manual edits use catalog rules for unique, ambiguous, and near matches", () => {
  for (const [partNumber, revision, kind] of [
    ["PSU-0X4F-750", "C", "UNIQUE"],
    ["PSU-0X4F-750", "8", "AMBIGUOUS"],
    ["PSU-OX4F-75O", "C", "NEEDS_REVIEW"],
  ]) {
    const result = matchManualEntry({ manufacturer: "ACME", partNumber, revision });
    assert.equal(result.engine, "Entered manually");
    assert.equal(result.match.kind, kind);
  }
});

test("a failed interpretation selects the manual form with OCR suggestions", async () => {
  const model = modelStub(() => response("invalid"));
  const result = await interpret(model, payloadFor(tokens), { opId: 1 });
  assert.equal(result.state, "failed");
  assert.deepEqual(manualFallback(result.state, tokens), suggestions);
});
