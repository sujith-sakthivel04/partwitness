import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";

// SDK CONTRACT TEST (test-only). This is the one file besides web/model-registry.js that may name the SDK's modes and model factory:
// it exercises the real SDK. scripts/verify.mjs exempts exactly this path (SDK_CONTRACT_TEST), and web/privacy.test.js fails if any
// other file names those identifiers or if a production module imports this one. Nothing here ships.
//
// The real @firebase/ai BROWSER build on the PREFER_IN_CLOUD route, with a stubbed fetch and a fake on-device model. No network.
// These pin the SDK behavior the cloud deadline depends on, so a package upgrade that changes it fails here and not in the field.
// This file must not import model-registry.js: that loads the SDK's node build, which registers the AI service without the Chrome
// adapter, and the browser build imported here would then lose the registration.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const valid = '{"manufacturer":[0],"partNumber":[2],"revision":[4]}';

describe("the actual SDK route (offline)", () => {
  let model;
  let app;
  let deleteApp;
  const events = [];
  let fetchMode = "hang";
  const realFetch = globalThis.fetch;
  const realLanguageModel = globalThis.LanguageModel;
  let finishOnDevice;

  before(async () => {
    const appUrl = import.meta.resolve("@firebase/app");
    const aiUrl = new URL("./esm/index.esm.js", import.meta.resolve("@firebase/ai")).href;
    const { initializeApp, deleteApp: del } = await import(appUrl);
    const sdk = await import(aiUrl);
    deleteApp = del;
    globalThis.fetch = (_url, options) => {
      events.push("cloud fetch started");
      if (fetchMode === "500") return Promise.resolve(new Response(JSON.stringify({ error: { code: 500, message: "boom", status: "INTERNAL" } }), { status: 500 }));
      return new Promise((_, reject) => {
        if (options.signal.aborted) return reject(options.signal.reason);
        options.signal.addEventListener("abort", () => { events.push("cloud fetch aborted"); reject(options.signal.reason); });
      });
    };
    globalThis.LanguageModel = {
      availability: async () => "available",
      create: async () => {
        events.push("on-device call started");
        return { destroy() {}, prompt: () => new Promise(resolve => { finishOnDevice = () => resolve(valid); }) };
      },
    };
    app = initializeApp({ apiKey: "x", projectId: "p", appId: "a" }, "sdk-abort-route-test");
    const service = sdk.getAI(app, { backend: new sdk.GoogleAIBackend() });
    model = sdk.getGenerativeModel(service, {
      mode: sdk.InferenceMode.PREFER_IN_CLOUD,
      onDeviceParams: { createOptions: { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] } },
      inCloudParams: { model: "m" },
    });
  });

  after(async () => {
    finishOnDevice?.();
    globalThis.fetch = realFetch;
    if (realLanguageModel === undefined) delete globalThis.LanguageModel; else globalThis.LanguageModel = realLanguageModel;
    await deleteApp?.(app);
  });

  const outcome = promise => {
    let state = "pending";
    promise.then(() => { state = "resolved"; }, error => { state = `rejected:${error?.name}`; });
    return () => state;
  };

  test("abort() with the default reason cancels the pending cloud request cleanly and does not fall back", async () => {
    events.length = 0;
    fetchMode = "hang";
    const controller = new AbortController();
    const state = outcome(model.generateContent(["hello"], { signal: controller.signal }));
    await sleep(150);
    assert.equal(state(), "pending");
    controller.abort();
    await sleep(100);
    assert.equal(state(), "rejected:AbortError");
    assert.deepEqual(events, ["cloud fetch started", "cloud fetch aborted"], "the on-device model was not started");
  });

  test("an abort whose reason is not an AbortError makes the SDK start the on-device call, which then cannot be cancelled", async () => {
    events.length = 0;
    fetchMode = "hang";
    const controller = new AbortController();
    const state = outcome(model.generateContent(["hello"], { signal: controller.signal }));
    await sleep(150);
    controller.abort(new DOMException("deadline", "TimeoutError"));
    await sleep(150);
    assert.equal(state(), "pending", "this is why resilience.js aborts with the default reason");
    assert.ok(events.includes("on-device call started"));
    finishOnDevice?.();
    finishOnDevice = undefined;
    await sleep(20);
  });

  test("after a cloud error the SDK falls back to the on-device model, and a later abort does not cancel that call", async () => {
    events.length = 0;
    fetchMode = "500";
    const controller = new AbortController();
    const state = outcome(model.generateContent(["hello"], { signal: controller.signal }));
    await sleep(200);
    assert.ok(events.includes("on-device call started"), "the cloud error triggered the fallback");
    controller.abort();
    await sleep(150);
    assert.equal(state(), "pending", "not every operation on this route is cloud-cancellable");
    finishOnDevice?.();
    await sleep(30);
    assert.equal(state(), "resolved");
    finishOnDevice = undefined;
  });
});
