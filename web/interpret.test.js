import assert from "node:assert/strict";
import test from "node:test";
import { interpret, pendingModelCall } from "./interpret.js";

const tokens = [{ text: "ACME", confidence: 99 }];
const image = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
const rawText = '{"manufacturer":[0],"partNumber":[],"revision":[],"serialNumber":[]}';

test("interpret returns the validated proposal and operation metadata", async () => {
  const model = { async generateContent([text, part]) {
    assert.match(text, /"index":0,"text":"ACME"/);
    assert.deepEqual(part, { inlineData: { mimeType: "image/png", data: "AQID" } });
    return { response: { text: () => rawText, inferenceSource: "on_device" } };
  } };
  const result = await interpret(model, tokens, image, { opId: 9 });
  assert.equal(result.state, "proposed");
  assert.deepEqual(result.proposal.manufacturer, { value: "ACME", indices: [0] });
  assert.equal(result.rawText, rawText);
  assert.equal(result.source, "on_device");
  assert.equal(result.opId, 9);
  assert.equal(result.attempts, 1);
  assert.ok(result.ms >= 0);
});

test("interpret caps oversized input before calling the model", async () => {
  let calls = 0;
  const model = { generateContent() { calls++; } };
  const result = await interpret(model, Array(81).fill(tokens[0]), image, { opId: 10 });
  assert.equal(result.state, "capped");
  assert.equal(result.opId, 10);
  assert.equal(result.attempts, 0);
  assert.equal(calls, 0);
});

test("interpret exposes a timed-out call until it settles", async () => {
  let release;
  const model = { generateContent: () => new Promise(resolve => { release = resolve; }) };
  const result = await interpret(model, tokens, image, { timeoutMs: 5, opId: 11 });
  assert.equal(result.state, "timeout");
  assert.equal(result.attempts, 1);
  assert.equal(result.opId, 11);
  const pending = pendingModelCall(model);
  assert.ok(pending);
  release({ response: { text: () => rawText } });
  await pending;
  assert.equal(pendingModelCall(model), undefined);
});
