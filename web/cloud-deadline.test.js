import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { interpret, lateFailureOf, pendingModelCall } from "./interpret.js";
import { createModelRegistry } from "./model-registry.js";
import { makeShareablePayload } from "./privacy/payloads.js";
import { payloadFor, response, sdkMethod } from "./test/model-stub.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const tokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B"].map(text => ({ text, confidence: 99 }));
const valid = '{"manufacturer":[0],"partNumber":[2],"revision":[4]}';
const privatePayload = () => payloadFor(tokens);
const shareable = () => makeShareablePayload(privatePayload());
const registryWith = generate => createModelRegistry({ cloudModel: "test-model", sdkFactory: () => ({ [sdkMethod]: generate }) });
// A cloud request that honors the abort signal the way fetch does.
const honoring = (_parts, options) => new Promise((_, reject) => options?.signal?.addEventListener("abort", () => reject(options.signal.reason)));

describe("the wrapper forwards the abort signal to the cloud routes only", () => {
  test("cloud-capable routes get { signal }; the on-device-only route is called exactly as before", async () => {
    const calls = [];
    const registry = registryWith((...args) => { calls.push(args); return response(valid); });
    const controller = new AbortController();
    await registry.get("cloudFirst").generate(shareable(), { signal: controller.signal });
    await registry.get("hybridLocalFirst").generate(shareable(), { signal: controller.signal });
    await registry.get("localOnly").generate(privatePayload(), { signal: controller.signal });
    assert.equal(calls[0].length, 2);
    assert.equal(calls[0][1].signal, controller.signal);
    assert.equal(calls[1][1].signal, controller.signal);
    assert.equal(calls[2].length, 1, "Nano's call has one argument: no options, no signal");
  });

  test("without a signal every route is called with one argument, as before", async () => {
    const calls = [];
    const registry = registryWith((...args) => { calls.push(args); return response(valid); });
    await registry.get("cloudFirst").generate(shareable());
    await registry.get("hybridLocalFirst").generate(shareable());
    await registry.get("localOnly").generate(privatePayload());
    assert.deepEqual(calls.map(args => args.length), [1, 1, 1]);
  });
});

describe("interpret() on the cloud route", () => {
  test("the deadline aborts the request, the timeout is final, and nothing stays pending when the abort reaches the call", async () => {
    let requests = 0;
    let seen;
    const model = registryWith((parts, options) => { requests++; seen = options.signal; return honoring(parts, options); }).get("cloudFirst");
    const result = await interpret(model, shareable(), { timeoutMs: 30, perAttempt: true });
    assert.equal(result.state, "timeout");
    assert.equal(result.aborted, true);
    assert.equal(result.attempts, 1);
    assert.equal(seen.aborted, true);
    assert.equal(seen.reason?.name, "AbortError");
    await pendingModelCall(model);
    assert.equal(await lateFailureOf(model), null, "our own abort is not an error to show");
    await sleep(700);
    assert.equal(requests, 1, "no retry after a timeout, even after the retry pause would have passed");
  });

  test("an unusable answer is retried once; each attempt has its own deadline", async () => {
    let requests = 0;
    const model = registryWith(async () => {
      requests++;
      await sleep(40);
      return response(requests === 1 ? "not json" : valid);
    }).get("cloudFirst");
    const result = await interpret(model, shareable(), { timeoutMs: 60, perAttempt: true });
    assert.equal(result.state, "proposed", "40 + 500 + 40 ms in all, more than one 60 ms budget");
    assert.equal(requests, 2);
    assert.equal(result.attempts, 2);
  });

  test("a cancel (Reset) during the retry pause makes no second request", async () => {
    let requests = 0;
    const reset = new AbortController();
    const model = registryWith(() => { requests++; return response("not json"); }).get("cloudFirst");
    const work = interpret(model, shareable(), { timeoutMs: 5000, perAttempt: true, signal: reset.signal });
    await sleep(100);
    reset.abort();
    const result = await work;
    assert.equal(result.state, "cancelled");
    await sleep(600);
    assert.equal(requests, 1);
  });

  test("a call that cannot be cancelled is still tracked as pending, so the page can keep its lock", async () => {
    const model = registryWith(() => new Promise(() => {})).get("cloudFirst");
    const result = await interpret(model, shareable(), { timeoutMs: 30, perAttempt: true });
    assert.equal(result.state, "timeout");
    assert.ok(pendingModelCall(model), "an uncancellable call is not forgotten");
  });
});

describe("the Nano path is unchanged", () => {
  test("the shared deadline, a pending call after a timeout, and no abort fields", async () => {
    const model = registryWith(() => new Promise(() => {})).get("localOnly");
    const result = await interpret(model, privatePayload(), { timeoutMs: 30 });
    assert.equal(result.state, "timeout");
    assert.equal(result.aborted, undefined);
    assert.equal(result.attemptMs, undefined);
    assert.ok(pendingModelCall(model));
  });

  test("a signal passed to a Nano read is ignored, and the call has one argument", async () => {
    const calls = [];
    const model = registryWith((...args) => { calls.push(args); return response(valid); }).get("localOnly");
    const result = await interpret(model, privatePayload(), { signal: new AbortController().signal });
    assert.equal(result.state, "proposed");
    assert.equal(calls[0].length, 1);
  });

  test("a Nano failure is still retried once, and the retry still shares the single deadline", async () => {
    let requests = 0;
    const model = registryWith(async () => { requests++; throw new Error("SDK failure"); }).get("localOnly");
    const result = await interpret(model, privatePayload(), { timeoutMs: 5000 });
    assert.equal(result.state, "failed");
    assert.equal(requests, 2, "the original path retries any failure once");
  });
});
