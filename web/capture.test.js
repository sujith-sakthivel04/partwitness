import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { matchCatalog } from "./catalog.js";
import { configuredRoute, createModelRegistry, modalities, modelEntries } from "./model-registry.js";
import { route } from "./router.js";
import { catalogDisagrees, engineLabel } from "./second-opinion.js";
import { fieldNames, fieldLabels } from "./label-fields.js";
import { applyInterpretation, startInterpretation } from "./operation.js";
import { manualFallback, manualFields, matchManualEntry } from "./manual-entry.js";
import { modelReadiness } from "./readiness.js";
import { makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { normalizeTokens } from "./privacy/redact.js";
import { interpret, pendingModelCall } from "./interpret.js";
import { image, response, sdkMethod } from "./test/model-stub.js";

const capture = readFileSync(new URL("./capture.js", import.meta.url), "utf8").replace(/^import .*;$/gm, "");
const html = readFileSync(new URL("./capture.html", import.meta.url), "utf8");
const sample = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "SERIAL=SYN4471920"].map((text, index) => ({
  text, confidence: 99, bbox: { x0: index * 5, x1: index * 5 + 4, y0: 0, y1: 5 },
}));
const valid = '{"manufacturer":[0],"partNumber":[2],"revision":[4]}';
const flush = () => new Promise(setImmediate);

async function mount({ available = () => "available", prepare = () => {}, generate = () => response(valid),
  decodeError = false, ocrError = false, timeoutMs = 5 } = {}) {
  const inputs = Object.fromEntries(manualFields.map(name => [name, { name, value: "" }]));
  const node = id => ({
    id, handlers: {}, hidden: true, value: "", textContent: "",
    addEventListener(name, handler) { this.handlers[name] = handler; },
    replaceChildren() {}, removeAttribute() {}, append() {},
  });
  const nodes = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, node(id)]));
  nodes["manual-form"].elements = { namedItem: name => inputs[name] };
  nodes["manual-form"].reset = () => Object.values(inputs).forEach(input => { input.value = ""; });
  let instances = 0;
  runInNewContext(capture, {
    matchCatalog, configuredRoute, modalities, fieldNames, fieldLabels, applyInterpretation, startInterpretation,
    manualFallback, manualFields, matchManualEntry, modelReadiness, makePrivatePayload, makeShareablePayload,
    normalizeTokens, pendingModelCall, modelEntries, route, catalogDisagrees, engineLabel,
    createModelRegistry: () => createModelRegistry({ sdkFactory: () => {
      const instance = ++instances;
      return { initializeDeviceModel: progress => prepare(progress, instance), [sdkMethod]: parts => generate(parts, instance) };
    } }),
    interpret: (model, payload, info) => interpret(model, payload, { ...info, timeoutMs }),
    document: {
      querySelectorAll: () => Object.values(nodes), createTextNode: text => text,
      createElement: tag => tag === "canvas" ? {
        getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: resolve => resolve(image),
      } : node(tag),
    },
    createImageBitmap: async () => {
      if (decodeError) throw new Error("decode failed");
      return { width: 12, height: 12, close() {} };
    },
    readLabel: async () => {
      if (ocrError) throw new Error("OCR failed");
      return sample;
    },
    fetch: async () => ({ ok: true, blob: async () => image }),
    URL: { createObjectURL: () => "blob:fixture", revokeObjectURL() {} },
    location: { search: "" }, URLSearchParams, navigator: { onLine: true },
    window: { addEventListener() {} }, LanguageModel: { availability: async () => available() },
    clearUrl: "clear", wornUrl: "worn", performance,
  });
  await flush();
  const click = id => nodes[id].handlers.click();
  const load = async () => { click("worn"); await flush(); };
  const type = (name, value) => {
    inputs[name].value = value;
    nodes["manual-form"].handlers.input({ target: inputs[name] });
  };
  return { nodes, inputs, click, load, type, instances: () => instances };
}

test("actual capture handlers block synthetic clicks and keep each timeout lock with its owner", async () => {
  const requests = [];
  const app = await mount({ generate: (_parts, instance) => new Promise((resolve, reject) =>
    requests.push({ instance, resolve, reject })) });
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  assert.equal(app.nodes.interpret.disabled, true);
  assert.equal(app.nodes["reset-model"].hidden, false);
  await app.click("interpret");
  assert.equal(requests.length, 1);
  app.type("revision", "C");
  await app.click("reset-model");
  assert.equal(app.instances(), 2);
  assert.equal(app.nodes.interpret.disabled, false);
  assert.equal(app.inputs.revision.value, "C");
  await app.click("interpret");
  assert.deepEqual(requests.map(({ instance }) => instance), [1, 2]);
  requests[0].reject(new Error("stale rejection"));
  await flush();
  assert.equal(app.nodes.interpret.disabled, true);
  assert.equal(app.inputs.revision.value, "C");
  requests[1].resolve(response(valid));
  await flush();
  assert.equal(app.nodes.interpret.disabled, false);
  assert.equal(app.inputs.revision.value, "C");
  assert.equal(app.nodes.proposal.textContent, "—");
});

test("actual capture handlers show empty manual inputs after decode or OCR failure", async () => {
  for (const problem of [{ decodeError: true }, { ocrError: true }]) {
    const app = await mount(problem);
    await app.load();
    assert.equal(app.nodes["manual-form"].hidden, false);
    assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["", "", ""]);
    assert.equal(app.nodes.interpret.disabled, true);
  }
});

test("actual preparation handler refreshes readiness and drops stale download progress", async () => {
  let checks = 0;
  const app = await mount({
    available: () => ++checks === 1 ? "downloadable" : "unavailable",
    prepare(progress) { progress(0.6); throw new Error("download rejected"); },
  });
  await app.click("prepare");
  assert.equal(checks, 2);
  assert.equal(app.nodes.availability.textContent, "Unavailable");
  assert.equal(app.nodes["manual-form"].hidden, false);
  assert.match(app.nodes.error.textContent, /download rejected/);
});

test("actual proposal panel omits an earlier reply when the last attempt cannot return text", async () => {
  let calls = 0;
  const app = await mount({ timeoutMs: 2000, generate: () => ++calls === 1 ? response("invalid first") : {
    response: { text() { throw new Error("missing final text"); } },
  } });
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  assert.equal(calls, 2);
  assert.equal(app.nodes.proposal.textContent, "—");
  assert.equal(app.nodes["manual-form"].hidden, false);
});
