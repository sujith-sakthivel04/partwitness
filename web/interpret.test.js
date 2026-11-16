import assert from "node:assert/strict";
import test from "node:test";
import { interpret, pendingModelCall } from "./interpret.js";
import { modelStub, payloadFor, response, sdkMethod } from "./test/model-stub.js";

const tokens = [{ text: "ACME", confidence: 99 }];
const rawText = '{"manufacturer":[0],"partNumber":[],"revision":[]}';

test("interpret returns the validated proposal and operation metadata", async () => {
  const model = modelStub(([prompt]) => {
    assert.match(prompt, /"index":0,"text":"ACME"/);
    return response(rawText);
  });
  const result = await interpret(model, payloadFor(tokens), { opId: 9 });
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
  const model = modelStub(() => { calls++; });
  const result = await interpret(model, payloadFor(Array(81).fill(tokens[0])), { opId: 10 });
  assert.equal(result.state, "capped");
  assert.equal(result.opId, 10);
  assert.equal(result.attempts, 0);
  assert.equal(calls, 0);
});

test("interpret exposes a timed-out call until it settles", async () => {
  let release;
  const model = modelStub(() => new Promise(resolve => { release = resolve; }));
  const result = await interpret(model, payloadFor(tokens), { timeoutMs: 5, opId: 11 });
  assert.equal(result.state, "timeout");
  assert.equal(result.attempts, 1);
  assert.equal(result.opId, 11);
  const pending = pendingModelCall(model);
  assert.ok(pending);
  release({ response: { text: () => rawText } });
  await pending;
  assert.equal(pendingModelCall(model), undefined);
});

test("interpret rejects a raw SDK object and an untyped payload", async () => {
  await assert.rejects(interpret({ [sdkMethod]: () => assert.fail("SDK was called") }, payloadFor(tokens)), /registry wrapper/);
  await assert.rejects(interpret(modelStub(() => assert.fail("SDK was called")), { tokens }), /typed payload/);
});

test("saved replies citing low-confidence OCR fail the production interpreter", async () => {
  const payload = payloadFor([{ text: "ACME", confidence: 10 }, { text: "C", confidence: 99 }]);
  const result = await interpret(modelStub(() => response(rawText)), payload, { opId: 12 });
  assert.equal(result.state, "failed");
  assert.equal(result.attempts, 2);
});
