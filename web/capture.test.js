import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { runInNewContext } from "node:vm";
import { matchCatalog } from "./catalog.js";
import { configuredRoute, createModelRegistry, modalities, modelEntries } from "./model-registry.js";
import { route } from "./router.js";
import { catalogDisagrees, engineLabel } from "./second-opinion.js";
import { appCheckRejectionStatus } from "./app-check.js";
import { fieldNames, fieldLabels } from "./label-fields.js";
import { applyInterpretation, startInterpretation } from "./operation.js";
import { MANUAL_LIMITS, clampManual, manualFallback, manualFields, matchManualEntry } from "./manual-entry.js";
import { IMAGE_MESSAGES, ImageProblem, inspectImage } from "./image-limits.js";
import { describeStoreError } from "./outbox/store.js";
import { visibleText } from "./visible-text.js";
import { modelReadiness } from "./readiness.js";
import { makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { normalizeTokens } from "./privacy/redact.js";
import { interpret, pendingModelCall } from "./interpret.js";
import { image, response, sdkMethod } from "./test/model-stub.js";
import { chipText, exportJson } from "./outbox/chips.js";
import { buildObservation, modelIdFor } from "./outbox/observation.js";
import { describeState } from "./session.js";

const capture = readFileSync(new URL("./capture.js", import.meta.url), "utf8").replace(/^import .*;$/gm, "");
const html = readFileSync(new URL("./capture.html", import.meta.url), "utf8");
const sample = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "SERIAL=SYN4471920"].map((text, index) => ({
  text, confidence: 99, bbox: { x0: index * 5, x1: index * 5 + 4, y0: 0, y1: 5 },
}));
const valid = '{"manufacturer":[0],"partNumber":[2],"revision":[4]}';
const opinion = '{"manufacturer":[0],"partNumber":[2],"revision":[]}';
const flush = () => new Promise(setImmediate);

async function mount({ available = () => "available", prepare = () => {}, generate = () => response(valid),
  decodeError = false, ocrError = false, timeoutMs = 5, refreshAttestation, online = true,
  uid = "tech", getItem, sessionState = { kind: "member", role: "technician" }, savedDraft, itemsError = null, realInspect = false, ocr, watchdogMs = 5, crop, startFails = null, enqueueFails = null, storage: brokenStorage } = {}) {
  let useReal = realInspect;
  const inputs = Object.fromEntries(manualFields.map(name => [name, { name, value: "" }]));
  const node = id => ({
    id, handlers: {}, hidden: true, value: "", textContent: "",
    addEventListener(name, handler) { this.handlers[name] = handler; },
    replaceChildren(...children) { this.children = children; }, removeAttribute() {}, append() {},
  });
  const nodes = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, node(id)]));
  nodes["manual-form"].elements = { namedItem: name => inputs[name] };
  nodes["manual-form"].reset = () => Object.values(inputs).forEach(input => { input.value = ""; });
  let instances = 0;
  const operations = [];
  const storage = new Map(savedDraft ? [["partwitness-manual-draft", JSON.stringify(savedDraft)]] : []);
  const enqueued = [];
  const cached = { itemId: "item-1", revision: 7, catalogVersion: "v1", partId: null };
  const sessionCalls = [];
  let refresh;
  const handle = {
    uid: () => uid, trigger() {}, syncAvailable: true, itemsError: () => itemsError,
    session: {
      get state() { return sessionState; },
      describe: () => describeState(sessionState, "demo"),
      signIn: async () => { sessionCalls.push("signIn"); },
      join: async role => { sessionCalls.push(role); },
    },
    outbox: {
      getItem: getItem ?? (async () => cached),
      enqueue: async row => { if (enqueueFails) throw enqueueFails; enqueued.push(row); return row; },
      listItems: async () => [cached], list: async () => [], retryNow: async () => null,
    },
  };
  runInNewContext(capture, {
    matchCatalog, configuredRoute, modalities, fieldNames, fieldLabels, applyInterpretation, startInterpretation,
    manualFallback, manualFields, matchManualEntry, modelReadiness, makePrivatePayload, makeShareablePayload,
    normalizeTokens, pendingModelCall, modelEntries, route, catalogDisagrees, engineLabel, appCheckRejectionStatus,
    makeRedactedCrop: crop ?? (async () => image),
    mountNav: () => ({ setRole() {} }),
    describeStoreError, visibleText,
    startOutbox: async options => { if (startFails) throw startFails; refresh = options.onChange; return handle; }, workspaceId: "demo", buildObservation, modelIdFor, chipText, exportJson,
    Option: function Option(label, value) { return { label, value }; }, Blob,
    localStorage: brokenStorage ?? { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    createModelRegistry: () => createModelRegistry({ cloudModel: "test-model", refreshAttestation, sdkFactory: options => {
      const instance = ++instances;
      return { initializeDeviceModel: progress => prepare(progress, instance), [sdkMethod]: parts => generate(parts, instance, options) };
    } }),
    interpret: (model, payload, info) => {
      operations.push({ ...info, mode: model.configuredRoute });
      return interpret(model, payload, { ...info, timeoutMs });
    },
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
    readLabel: ocr ?? (async () => {
      if (ocrError) throw new Error("OCR failed");
      return sample;
    }),
    inspectImage: blob => (useReal ? inspectImage(blob) : {}), ImageProblem, IMAGE_MESSAGES, MANUAL_LIMITS, clampManual,
    AbortController, clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, ms === 20000 ? watchdogMs : ms),
    fetch: async () => ({ ok: true, blob: async () => image }),
    URL: { createObjectURL: () => "blob:fixture", revokeObjectURL() {} },
    location: { search: "" }, URLSearchParams, navigator: { onLine: online },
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
  const preview = () => {
    nodes["share-preview"].open = true;
    return nodes["share-preview"].handlers.toggle();
  };
  const setRealInspect = value => { useReal = value; };
  return { nodes, inputs, setRealInspect, click, load, type, preview, operations, storage, enqueued, sessionCalls, refresh: () => refresh(), instances: () => instances };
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

async function openOpinion(app) {
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  await app.preview();
}

test("actual second-opinion handler cannot generate before explicit confirmation", async () => {
  const calls = [];
  const app = await mount({ generate(parts, _, options) {
    calls.push({ parts, options });
    return response(valid);
  } });
  await openOpinion(app);
  await app.click("confirm-second-opinion");
  assert.equal(calls.length, 1);
  await app.click("second-opinion");
  assert.equal(app.nodes["second-opinion-confirmation"].hidden, false);
  assert.equal(calls.length, 1);
  await app.click("confirm-second-opinion");
  assert.equal(calls.length, 2);
  assert.equal(app.operations.at(-1).mode, "PREFER" + "_IN_CLOUD");
  assert.ok(calls[1].options.inCloudParams);
  assert.doesNotMatch(calls[1].parts[0], /SYN4471920/);
  await app.click("confirm-second-opinion");
  assert.equal(calls.length, 2);
});

test("an App Check rejection refreshes once, retries one operation, and saves manual fields", async () => {
  let refreshes = 0;
  const cloudInstances = [];
  const app = await mount({
    refreshAttestation: async () => { refreshes++; },
    generate(_parts, instance, options) {
      if (!options.inCloudParams) return response(valid);
      cloudInstances.push(instance);
      throw Object.assign(new Error("[403 Forbidden] PERMISSION_DENIED"), { customErrorData: { status: 403 } });
    },
  });
  await openOpinion(app);
  await app.click("second-opinion");
  await app.click("confirm-second-opinion");
  assert.equal(refreshes, 1);
  assert.deepEqual(cloudInstances, [2, 2]);
  assert.deepEqual(app.operations.map(({ opId, draftVersion }) => [opId, draftVersion]), [[1, 1], [2, 1]]);
  assert.equal(app.nodes.status.textContent, appCheckRejectionStatus);
  assert.equal(app.nodes["manual-form"].hidden, false);
  assert.equal(JSON.parse([...app.storage.values()][0]).revision, "B");
  app.type("revision", "8");
  assert.match(app.nodes.match.textContent, /2 candidates/);
});

test("catalog disagreement renders both proposals without replacing the local match", async () => {
  const app = await mount({ generate(_parts, _, options) {
    return options.inCloudParams
      ? { response: { text: () => opinion, inferenceSource: "in_cloud" } }
      : response(valid);
  } });
  await openOpinion(app);
  await app.click("second-opinion");
  await app.click("confirm-second-opinion");
  assert.equal(app.nodes["second-opinion-result"].hidden, false);
  assert.equal(app.nodes["second-opinion-reference"].hidden, false);
  assert.match(app.nodes["second-opinion-heading"].textContent, /Engine disagreement/);
  assert.match(app.nodes["second-opinion-local"].textContent, /AMBIGUOUS/);
  assert.match(app.nodes["second-opinion-cloud"].textContent, /NONE/);
  assert.match(app.nodes["second-opinion-engine"].textContent, /Read in cloud \(redacted\)/);
  assert.match(app.nodes.match.textContent, /2 candidates/);
});

test("draft changes invalidate confirmation and discard a late second opinion", async () => {
  let release;
  const app = await mount({ timeoutMs: 2000, generate(_parts, _, options) {
    if (!options.inCloudParams) return response(valid);
    return new Promise(resolve => { release = resolve; });
  } });
  await openOpinion(app);
  await app.click("second-opinion");
  app.type("revision", "C");
  await app.click("confirm-second-opinion");
  assert.equal(app.operations.length, 1);
  await app.click("second-opinion");
  const work = app.click("confirm-second-opinion");
  app.type("revision", "8");
  release(response(opinion));
  await work;
  assert.equal(app.nodes["second-opinion-result"].hidden, true);
  assert.equal(app.inputs.revision.value, "8");
});

test("confirm observation is blocked until an item is selected", async () => {
  const app = await mount();
  await app.load();
  app.type("manufacturer", "ACME");
  app.type("partNumber", "PSU-0X4F-750");
  app.type("revision", "B");
  assert.equal(app.nodes["confirm-observation"].disabled, true);
  await app.click("confirm-observation");
  assert.equal(app.nodes["confirm-status"].textContent, "Choose an item before saving.");
  assert.equal(app.enqueued.length, 0);
});

test("confirm observation writes one PENDING row from the cached item and blocks a second save", async () => {
  const app = await mount();
  await app.load();
  app.type("manufacturer", "ACME");
  app.type("partNumber", "PSU-0X4F-750");
  app.type("revision", "B");
  app.nodes["item-picker"].value = "item-1";
  await app.nodes["item-picker"].handlers.change();
  assert.equal(app.nodes["confirm-observation"].disabled, false);
  await app.click("confirm-observation");
  await flush();
  assert.equal(app.enqueued.length, 1);
  const { observation, itemId, cropBytes, payloadHash } = app.enqueued[0];
  assert.equal(itemId, "item-1");
  assert.equal(cropBytes, null);
  assert.match(payloadHash, /^[0-9a-f]{64}$/);
  assert.equal(observation.baseRevision, 7);
  assert.equal(observation.catalogVersion, "v1");
  assert.equal(observation.engine, "manual");
  assert.equal(observation.modelId, "manual");
  assert.equal(observation.matchResult, "AMBIGUOUS");
  assert.deepEqual(observation.tokenRefs, []);
  assert.equal(observation.actorUid, "tech");
  assert.equal(app.nodes["confirm-observation"].disabled, true);
  await app.click("confirm-observation");
  assert.equal(app.enqueued.length, 1);
});

test("the crop is attached only when Share crop with reviewers is on", async () => {
  const app = await mount();
  await app.load();
  app.type("manufacturer", "ACME");
  app.type("partNumber", "PSU-0X4F-750");
  app.type("revision", "B");
  app.nodes["item-picker"].value = "item-1";
  assert.equal(app.nodes["share-crop"].checked, undefined);
  app.nodes["share-crop"].checked = true;
  await app.click("confirm-observation");
  await flush();
  assert.ok(ArrayBuffer.isView(app.enqueued[0].cropBytes));
  assert.ok(app.enqueued[0].cropBytes.length > 0);
});

test("fields edited while saving cancel the confirmation", async () => {
  let app;
  app = await mount({ getItem: async () => {
    app.type("revision", "C");
    return { itemId: "item-1", revision: 7, catalogVersion: "v1", partId: null };
  } });
  await app.load();
  app.type("manufacturer", "ACME");
  app.type("partNumber", "PSU-0X4F-750");
  app.type("revision", "B");
  app.nodes["item-picker"].value = "item-1";
  await app.click("confirm-observation");
  await flush();
  assert.equal(app.enqueued.length, 0);
  assert.equal(app.nodes["confirm-status"].textContent, "The fields changed while saving. Confirm again.");
});

test("confirm observation refuses to save when not signed in, and says why", async () => {
  const app = await mount({ uid: null, sessionState: { kind: "signedOut" } });
  await app.load();
  app.type("manufacturer", "ACME");
  app.nodes["item-picker"].value = "item-1";
  await app.click("confirm-observation");
  assert.equal(app.enqueued.length, 0);
  assert.equal(app.nodes["confirm-status"].textContent, "Not signed in. Nothing was saved.");
});

const panelStates = [
  [{ kind: "loading" }, "Checking sign-in…", []],
  [{ kind: "signedOut" }, "Not signed in.", [["Try the demo", false]]],
  [{ kind: "signingIn" }, "Signing in…", [["Try the demo", true]]],
  [{ kind: "noMembership" }, "Signed in. Choose a role to join the demo workspace.", [["Join as technician", false], ["Join as reviewer", false]]],
  [{ kind: "joining" }, "Joining…", [["Join as technician", true], ["Join as reviewer", true]]],
  [{ kind: "member", role: "technician" }, "Demo session · technician · workspace demo", [["Switch to reviewer", false]]],
  [{ kind: "member", role: "reviewer" }, "Demo session · reviewer · workspace demo", [["Switch to technician", false]]],
  [{ kind: "inactive", role: "technician" }, "Access removed for this session.", []],
  [{ kind: "error", message: "Too many join attempts. Try again in an hour.", base: { kind: "noMembership" } },
    "Too many join attempts. Try again in an hour.", [["Join as technician", false], ["Join as reviewer", false]]],
];
for (const [state, text, buttons] of panelStates) {
  test(`session panel renders ${state.kind}${state.role ? " " + state.role : ""}`, async () => {
    const app = await mount({ sessionState: state });
    await flush();
    assert.equal(app.nodes["session-status"].textContent, text);
    assert.deepEqual(app.nodes["session-buttons"].children.map(button => [button.textContent, button.disabled]), buttons);
    assert.equal(app.nodes["session-note"].hidden, false);
  });
}

test("session panel buttons call sign-in and join", async () => {
  const signedOut = await mount({ sessionState: { kind: "signedOut" } });
  await flush();
  signedOut.nodes["session-buttons"].children[0].handlers.click();
  assert.deepEqual(signedOut.sessionCalls, ["signIn"]);
  const joining = await mount({ sessionState: { kind: "noMembership" } });
  await flush();
  joining.nodes["session-buttons"].children[1].handlers.click();
  assert.deepEqual(joining.sessionCalls, ["reviewer"]);
});

test("confirm explains the session state when nobody is signed in", async () => {
  for (const [state, text] of [[{ kind: "loading" }, "Checking sign-in…"], [{ kind: "noMembership" }, "Signed in. Choose a role to join the demo workspace."]]) {
    const app = await mount({ uid: null, sessionState: state });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    assert.equal(app.nodes["confirm-status"].textContent, `${text} Nothing was saved.`);
    assert.equal(app.enqueued.length, 0);
  }
});

test("an unchanged session state does not re-render the buttons", async () => {
  const app = await mount({ sessionState: { kind: "noMembership" } });
  await flush();
  const before = app.nodes["session-buttons"].children;
  await app.refresh();
  await flush();
  assert.equal(app.nodes["session-buttons"].children, before);
});

// Regression: seeding the manual form after a model failure never set the assessment, so Catalog
// match stayed "—" and Confirm stayed disabled until the user edited a field.
const hang = () => new Promise(() => {});
async function timeOut(options = {}) {
  const app = await mount({ generate: hang, ...options });
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  await flush();
  return app;
}

test("after a model timeout the seeded manual form shows a match and Confirm needs only an item", async () => {
  const app = await timeOut();
  assert.equal(app.nodes.status.textContent, "Model timed out. Enter fields manually.", "seeding keeps the timeout message");
  assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["ACME", "PSU-0X4F-750", "B"]);
  assert.equal(app.nodes.match.textContent, "Needs review: 2 candidates");
  assert.equal(app.nodes.route.textContent, "Entered manually");
  assert.equal(app.nodes["confirm-observation"].disabled, true, "no item yet");
  app.nodes["item-picker"].value = "item-1";
  await app.nodes["item-picker"].handlers.change();
  assert.equal(app.nodes["confirm-observation"].disabled, false);
  await app.click("confirm-observation");
  await flush();
  assert.equal(app.enqueued.length, 1);
  const { observation } = app.enqueued[0];
  assert.equal(observation.engine, "manual");
  assert.equal(observation.matchResult, "AMBIGUOUS");
  assert.deepEqual([observation.manufacturer, observation.partNumber, observation.revision], ["ACME", "PSU-0X4F-750", "B"]);
  assert.deepEqual(observation.tokenRefs, []);
});

test("seeding does not overwrite what the user typed, and a later edit still updates the match", async () => {
  const app = await timeOut();
  app.type("revision", "C");
  assert.equal(app.nodes.status.textContent, "Manual fields updated.");
  assert.equal(app.nodes.match.textContent, "Proposed match: ACME PSU-0X4F-750 · Rev C");
  assert.equal(app.inputs.revision.value, "C");
});

test("a restored draft shows its match and enables Confirm once an item is chosen", async () => {
  const app = await mount({ savedDraft: { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" } });
  await flush();
  assert.equal(app.nodes["manual-form"].hidden, false);
  assert.equal(app.nodes.match.textContent, "Proposed match: ACME FAN-24V-120 · Rev A");
  app.nodes["item-picker"].value = "item-1";
  await app.nodes["item-picker"].handlers.change();
  assert.equal(app.nodes["confirm-observation"].disabled, false);
});

test("an empty suggestion leaves no assessment, so Confirm cannot save a blank observation", async () => {
  for (const problem of [{ ocrError: true }, { decodeError: true }, { savedDraft: { manufacturer: "", partNumber: "", revision: "" } }]) {
    const app = await mount(problem);
    await app.load();
    app.nodes["item-picker"].value = "item-1";
    await app.nodes["item-picker"].handlers.change();
    assert.equal(app.nodes["confirm-observation"].disabled, true);
    await app.click("confirm-observation");
    await flush();
    assert.equal(app.enqueued.length, 0);
  }
});

test("clearing every manual field removes the assessment again", async () => {
  const app = await timeOut();
  for (const name of ["manufacturer", "partNumber", "revision"]) app.type(name, " ");
  app.nodes["item-picker"].value = "item-1";
  await app.nodes["item-picker"].handlers.change();
  assert.equal(app.nodes["confirm-observation"].disabled, true);
  assert.equal(app.nodes.route.hidden, true);
});

test("seeding counts as a draft change, so a late model result is dropped", async () => {
  let release;
  const app = await mount({ timeoutMs: 20, generate: () => new Promise(resolve => { release = () => resolve(response('{"manufacturer":[0],"partNumber":[2],"revision":[]}')); }) });
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  await flush();
  release();
  await flush();
  assert.equal(app.inputs.revision.value, "B", "the late reply did not replace the manual values");
  assert.equal(app.nodes.match.textContent, "Needs review: 2 candidates");
});

test("a failing item list is shown on the capture page, not swallowed", async () => {
  const app = await mount({ itemsError: "The free daily limit was reached. Try again tomorrow." });
  await flush();
  assert.equal(app.nodes["items-error"].textContent, "The free daily limit was reached. Try again tomorrow.");
  assert.equal(app.nodes["items-error"].hidden, false);
  const fine = await mount();
  await flush();
  assert.equal(fine.nodes["items-error"].hidden, true);
});

// ---- M-E5 item 2: limits and visible failure for images, OCR and fields -------------------------
const pngBytes = (width, height, size = 64) => {
  const bytes = new Uint8Array(Math.max(size, 33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
};
const fileOf = (bytes, type = "image/png") => new Blob([bytes], { type });
const pick = async (app, file) => {
  app.nodes.file.files = [file];
  app.nodes.file.handlers.change();
  await sleep(10);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

describe("picking an image", () => {
  const cases = [
    ["a text file renamed to .png (wrong type)", () => fileOf(new TextEncoder().encode("hello"), "text/plain"), IMAGE_MESSAGES.type],
    ["text bytes with a png type", () => fileOf(new TextEncoder().encode("hello world, not an image at all")), IMAGE_MESSAGES.notImage],
    ["an empty file", () => fileOf(new Uint8Array(0)), IMAGE_MESSAGES.empty],
    ["a file over 10 MB", () => fileOf(pngBytes(100, 100, 10 * 1024 * 1024 + 1)), IMAGE_MESSAGES.tooBig],
    ["an animated GIF renamed to .png", () => fileOf(new TextEncoder().encode("GIF89a\x01\x00\x01\x00 and frames")), IMAGE_MESSAGES.gif],
    ["a 20,000 x 20,000 image (decompression bomb)", () => fileOf(pngBytes(20_000, 20_000)), IMAGE_MESSAGES.dimensions(20_000, 20_000)],
    ["a 8,000 x 8,000 image (64 megapixels)", () => fileOf(pngBytes(8000, 8000)), IMAGE_MESSAGES.dimensions(8000, 8000)],
    ["a PNG whose header size is zero", () => fileOf(pngBytes(0, 0)), IMAGE_MESSAGES.damaged],
  ];
  for (const [name, make, message] of cases) {
    test(`${name}: a plain message, the manual form, and the next image still works`, async () => {
      const app = await mount({ realInspect: true, ocr: async () => sample });
      await pick(app, make());
      assert.equal(app.nodes.error.textContent, message);
      assert.equal(app.nodes.error.hidden, false);
      assert.equal(app.nodes.status.textContent, "Choose another image, or enter the fields manually.");
      assert.equal(app.nodes["manual-form"].hidden, false);
      assert.equal(app.nodes.clear.disabled, false, "the page is usable");
      assert.equal(app.nodes.file.disabled, false);
      // A good image afterwards reads normally and clears the message.
      app.setRealInspect(false);
      await app.load();
      assert.equal(app.nodes.error.hidden, true);
      assert.match(app.nodes.status.textContent, /OCR read \d+ tokens/);
    });
  }

  test("a corrupt PNG whose header is fine but cannot be decoded gets the damaged-image message", async () => {
    const app = await mount({ realInspect: true, decodeError: true });
    await pick(app, fileOf(pngBytes(100, 100)));
    assert.equal(app.nodes.error.textContent, IMAGE_MESSAGES.undecodable);
    assert.equal(app.nodes["manual-form"].hidden, false);
  });

  test("a good PNG header within the limits is accepted", async () => {
    const app = await mount({ realInspect: true });
    await pick(app, fileOf(pngBytes(1200, 800)));
    assert.equal(app.nodes.error.hidden, true);
    assert.match(app.nodes.status.textContent, /OCR read/);
  });
});

describe("the OCR watchdog and superseded reads", () => {
  test("a read that never finishes is stopped, the manual form shows, and a second image loads", async () => {
    let calls = 0;
    let aborted = false;
    const app = await mount({ watchdogMs: 20, ocr: (_image, { signal }) => {
      calls++;
      if (calls > 1) return Promise.resolve(sample);
      return new Promise((_, reject) => signal.addEventListener("abort", () => { aborted = true; reject(Object.assign(new Error("x"), { name: "AbortError" })); }));
    } });
    app.click("worn");
    await sleep(80);
    assert.equal(aborted, true);
    assert.equal(app.nodes.status.textContent, "Reading took too long. Enter the fields manually.");
    assert.equal(app.nodes["manual-form"].hidden, false);
    assert.equal(app.nodes.clear.disabled, false);
    await app.load();
    assert.match(app.nodes.status.textContent, /OCR read \d+ tokens/);
  });

  test("a reader that ignores the abort signal still cannot hold the page", async () => {
    let calls = 0;
    const app = await mount({ watchdogMs: 20, ocr: () => (++calls === 1 ? new Promise(() => {}) : Promise.resolve(sample)) });
    app.click("worn");
    await sleep(80);
    assert.equal(app.nodes.status.textContent, "Reading took too long. Enter the fields manually.");
    await app.load();
    assert.match(app.nodes.status.textContent, /OCR read/);
  });

  test("a second image while the first is still being read: only the second image's result is shown", async () => {
    const first = [{ text: "OLDCO", confidence: 99, bbox: { x0: 0, y0: 0, x1: 4, y1: 5 } }];
    let calls = 0;
    let releaseFirst;
    const signals = [];
    const app = await mount({ watchdogMs: 5000, ocr: (_image, { signal }) => {
      signals.push(signal);
      if (++calls === 1) return new Promise(resolve => { releaseFirst = () => resolve(first); });
      return Promise.resolve(sample);
    } });
    app.click("clear");
    await sleep(20);
    assert.equal(app.nodes.clear.disabled, false, "loading another image is allowed while reading");
    app.click("worn");
    await sleep(40);
    assert.equal(signals[0].aborted, true, "the first read was told to stop");
    assert.match(app.nodes.status.textContent, /OCR read 7 tokens/);
    assert.equal(app.nodes.tokens.children.length, 7);
    releaseFirst(); // the first read finishes late
    await sleep(40);
    assert.match(app.nodes.status.textContent, /OCR read 7 tokens/);
    assert.equal(app.nodes.tokens.children.length, 7, "the old one-token result did not overwrite the new one");
  });

  test("a first read that fails late does not show an error over the second image", async () => {
    let calls = 0;
    let failFirst;
    const app = await mount({ watchdogMs: 5000, ocr: () => (++calls === 1 ? new Promise((_, reject) => { failFirst = () => reject(new Error("late failure")); }) : Promise.resolve(sample)) });
    app.click("clear");
    await sleep(20);
    app.click("worn");
    await sleep(40);
    failFirst();
    await sleep(40);
    assert.equal(app.nodes.error.hidden, true);
    assert.match(app.nodes.status.textContent, /OCR read \d+ tokens/);
  });

  test("while reading, Prepare and Interpret are off and image loading stays on", async () => {
    const app = await mount({ watchdogMs: 5000, ocr: () => new Promise(() => {}) });
    app.click("worn");
    await sleep(20);
    assert.equal(app.nodes.prepare.disabled, true);
    assert.equal(app.nodes.interpret.disabled, true);
    assert.equal(app.nodes.worn.disabled, false);
  });
});

describe("manual field limits", () => {
  test("the three inputs carry the rules' maxlength", () => {
    assert.match(html, /name="manufacturer"[^>]*maxlength="60"/);
    assert.match(html, /name="partNumber"[^>]*maxlength="40"/);
    assert.match(html, /name="revision"[^>]*maxlength="12"/);
    assert.deepEqual(MANUAL_LIMITS, { manufacturer: 60, partNumber: 40, revision: 12 });
  });

  test("clampManual cuts each field, keeps surrogate pairs whole, and names what it cut", () => {
    const { values, message } = clampManual({ manufacturer: "A".repeat(500), partNumber: "B".repeat(41), revision: "ok" });
    assert.deepEqual([values.manufacturer.length, values.partNumber.length, values.revision], [60, 40, "ok"]);
    assert.equal(message, "Text was too long and was cut: Manufacturer to 60 characters, Part number to 40 characters.");
    const emoji = clampManual({ manufacturer: "", partNumber: "", revision: "ab😀cdefghijk" });
    assert.equal(emoji.values.revision.length <= 12, true);
    assert.ok(!/[\ud800-\udbff]$/.test(emoji.values.revision), "no lone half of a pair at the end");
    assert.equal(clampManual({ manufacturer: "a", partNumber: "b", revision: "c" }).message, "");
    assert.deepEqual(clampManual({}).values, { manufacturer: "", partNumber: "", revision: "" });
  });

  test("500 characters pasted into each field are cut with a visible message and nothing over the limit can be saved", async () => {
    const app = await mount();
    await app.load();
    for (const name of manualFields) {
      const field = app.inputs[name];
      field.selectionStart = field.selectionEnd = 0;
      app.nodes["manual-form"].handlers.paste({ target: field, clipboardData: { getData: () => "Z".repeat(500) } });
      field.value = "Z".repeat(500); // what a field without maxlength, or a script, would hold
      app.nodes["manual-form"].handlers.input({ target: field });
      assert.ok(field.value.length <= MANUAL_LIMITS[name], `${name} was cut`);
      assert.match(app.nodes.status.textContent, /was cut to \d+ characters/);
    }
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(20);
    const { observation } = app.enqueued[0];
    assert.ok(observation.manufacturer.length <= 60 && observation.partNumber.length <= 40 && observation.revision.length <= 12);
  });

  test("a restored draft with oversized values is cut, with a message", async () => {
    const big = "Q".repeat(500);
    const app = await mount({ savedDraft: { manufacturer: big, partNumber: big, revision: big } });
    await sleep(10);
    assert.deepEqual(Object.values(app.inputs).map(input => input.value.length), [60, 40, 12]);
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(20);
    assert.equal(app.enqueued[0].observation.revision.length, 12);
  });

  test("a 10,000-character OCR token seeded into the form is cut to the limits", async () => {
    const app = await mount({ available: () => "unavailable", ocr: async () => [{ text: "ACME".repeat(2500), confidence: 99, bbox: { x0: 0, y0: 0, x1: 4, y1: 5 } }, ...sample.slice(1)] });
    await app.load();
    assert.ok(app.inputs.manufacturer.value.length <= 60);
    assert.match(app.nodes.status.textContent, /cut/);
  });
});

describe("the evidence crop never costs the observation", () => {
  async function saveWithCrop(crop) {
    const app = await mount({ crop });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    app.nodes["share-crop"].checked = true;
    await app.click("confirm-observation");
    await sleep(20);
    return app;
  }

  test("a crop that cannot be made small enough: saved without it, and it says so", async () => {
    const app = await saveWithCrop(async () => { throw Object.assign(new Error("big"), { code: "crop-too-large" }); });
    assert.equal(app.enqueued.length, 1);
    assert.equal(app.enqueued[0].cropBytes, null);
    assert.match(app.nodes["confirm-status"].textContent, /Saved without the crop: too large/);
  });

  test("a crop over the rules' 204,800 bytes is dropped, not sent", async () => {
    const app = await saveWithCrop(async () => new Blob([new Uint8Array(204_800)], { type: "image/jpeg" }));
    assert.equal(app.enqueued[0].cropBytes, null);
    assert.match(app.nodes["confirm-status"].textContent, /Saved without the crop: too large/);
  });

  test("any other crop failure also saves the observation, with its own words", async () => {
    const app = await saveWithCrop(async () => { throw new Error("canvas failed"); });
    assert.equal(app.enqueued.length, 1);
    assert.match(app.nodes["confirm-status"].textContent, /Saved without the crop: it could not be prepared/);
    assert.ok(!app.nodes["confirm-status"].textContent.includes("canvas failed"));
  });

  test("a crop that fits is attached", async () => {
    const app = await saveWithCrop(async () => new Blob([new Uint8Array(1000)], { type: "image/jpeg" }));
    assert.equal(app.enqueued[0].cropBytes.length, 1000);
    assert.equal(app.nodes["confirm-status"].textContent, "Saved on this device.");
  });
});

describe("storage and lifecycle faults on the capture page", () => {
  const MESSAGE = "This browser cannot save on the device. You can still read labels, but observations cannot be saved.";

  test("no IndexedDB: the page still reads labels, says saving is impossible, and Confirm stays off", async () => {
    const app = await mount({ startFails: Object.assign(new Error("denied"), { name: "SecurityError" }) });
    await sleep(10);
    assert.equal(app.nodes["confirm-status"].textContent, MESSAGE);
    await app.load();
    assert.match(app.nodes.status.textContent, /OCR read \d+ tokens/);
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    assert.equal(app.nodes["confirm-observation"].disabled, true);
    await app.click("confirm-observation");
    await sleep(10);
    assert.equal(app.enqueued.length, 0);
    assert.equal(app.nodes["confirm-status"].textContent, MESSAGE, "nothing else overwrote the explanation");
  });

  test("a full device: 'Nothing was saved: ...' in plain words, and the page can try again", async () => {
    const quota = Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
    const app = await mount({ enqueueFails: quota });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(10);
    assert.equal(app.nodes["confirm-status"].textContent, "Nothing was saved: this device is out of storage space.");
    assert.equal(app.enqueued.length, 0);
    assert.equal(app.nodes["confirm-observation"].disabled, false, "the user can try again");
  });

  test("an unknown storage failure never shows the browser's own text", async () => {
    const app = await mount({ enqueueFails: Object.assign(new Error("internal secret detail"), { name: "UnknownError" }) });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(10);
    assert.equal(app.nodes["confirm-status"].textContent, "Nothing was saved: this browser could not write to its storage.");
  });

  test("localStorage blocked everywhere: the page loads, reads, saves and restores nothing", async () => {
    const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
    const app = await mount({ storage: blocked });
    await app.load();
    app.type("manufacturer", "ACME");
    app.type("partNumber", "PSU-0X4F-750");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(10);
    assert.equal(app.enqueued.length, 1);
    assert.equal(app.nodes["confirm-status"].textContent, "Saved on this device.");
  });
});
