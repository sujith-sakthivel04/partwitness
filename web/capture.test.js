import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { runInNewContext } from "node:vm";
import { matchCatalog } from "./catalog.js";
import { configuredRoute, createModelRegistry, modalities, modelEntries } from "./model-registry.js";
import { route } from "./router.js";
import { catalogDisagrees, engineLabel } from "./second-opinion.js";
import { createAutoJoin } from "./auto-join.js";
import { itemLabel } from "./item-label.js";
import { reviewLink } from "./review-link.js";
import { appCheckRejectionStatus } from "./app-check.js";
import { fieldNames, fieldLabels } from "./label-fields.js";
import { applyInterpretation, startInterpretation } from "./operation.js";
import { MANUAL_LIMITS, clampManual, manualFallback, manualFields, matchManualEntry } from "./manual-entry.js";
import { IMAGE_MESSAGES, ImageProblem, inspectImage } from "./image-limits.js";
import { createMemoryBackend, createOutbox, describeStoreError } from "./outbox/store.js";
import { stripBox } from "./overlay.js";
import { groupOf } from "./plate.js";
import { describeResolution, tokenResolution } from "./token-resolve.js";
import { createSyncWorker } from "./outbox/sync.js";
import { visibleText } from "./visible-text.js";
import { modelReadiness } from "./readiness.js";
import { makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { normalizeTokens } from "./privacy/redact.js";
import { interpret, lateFailureOf, pendingModelCall } from "./interpret.js";
import { installRejectionBanner } from "./boot-errors.js";
import { createRuntime, isStorageFailure } from "./outbox/runtime-core.js";
import { readWithFallback } from "./ocr-fallback.js";
import { reconcileProposal } from "./reconcile.js";
import { MORE_SAMPLES } from "./more-samples.js";
import { labelImageSize, ocrImageSize, rescaleTokens } from "./image-prep.js";
import { image, modelStub, payloadFor, response, sdkMethod } from "./test/model-stub.js";
import { chipText, exportJson } from "./outbox/chips.js";
import { buildObservation, modelIdFor } from "./outbox/observation.js";
import { describeState } from "./session.js";
import { CLOUD_FALLBACK_MESSAGE, OCR_ONLY_LABEL, RESTORED_LABEL, cloudFailureMessage, readinessReason, routeNote, unavailableReason } from "./model-explain.js";
import { observeFetch } from "./cloud-diagnostics.js";

const capture = readFileSync(new URL("./capture.js", import.meta.url), "utf8").replace(/^import .*;$/gm, "");
const html = readFileSync(new URL("./capture.html", import.meta.url), "utf8");
const sample = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "SERIAL=SYN4471920"].map((text, index) => ({
  text, confidence: 99, bbox: { x0: index * 5, x1: index * 5 + 4, y0: 0, y1: 5 },
}));
const valid = '{"manufacturer":[0],"partNumber":[2],"revision":[4]}';
const opinion = '{"manufacturer":[0],"partNumber":[2],"revision":[]}';
const flush = () => new Promise(setImmediate);
const TIMEOUT_TEXT = "The on-device model is still starting up. Fields are pre-filled from the label text; check them, or press Try again.";
const TIMEOUT_NO_BUTTON_TEXT = "The on-device model is still starting up. Fields are pre-filled from the label text; check them, or click Interpret tokens again.";

async function mount({ available = () => "available", prepare = () => {}, generate = () => response(valid),
  decodeError = false, ocrError = false, timeoutMs = 5, refreshAttestation, online = true,
  uid = "tech", getItem, sessionState = { kind: "member", role: "technician" }, savedDraft, itemsError = null, realInspect = false, ocr, watchdogMs = 5, graceMs = 5, crop, startFails = null, enqueueFails = null, storage: brokenStorage, search = "", clipboard, hash = "", pendingCall, bitmapSize = { width: 880, height: 400 }, noApi = false, observe = observeFetch, probeAttestation } = {}) {
  const fetches = [];
  const windowHandlers = {};
  const canvases = [];
  let useReal = realInspect;
  const inputs = Object.fromEntries(manualFields.map(name => [name, { name, value: "" }]));
  const node = id => ({
    id, handlers: {}, hidden: true, value: "", textContent: "", attrs: {}, style: {}, className: "",
    addEventListener(name, handler) { this.handlers[name] = handler; },
    setAttribute(name, value) { this.attrs[name] = String(value); }, getAttribute(name) { return this.attrs[name] ?? null; },
    replaceChildren(...children) { this.children = children; }, removeAttribute() {}, append() {},
    // <dialog>: showModal opens it, close() ends it and fires the close event, like the real element
    showModal() { this.open = true; }, close() { if (!this.open) return; this.open = false; this.handlers.close?.(); }, focus() {},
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
  let reloads = 0;
  let disposals = 0;
  let refresh;
  const handle = {
    uid: () => uid, trigger() {}, dispose() { disposals += 1; }, syncAvailable: true, itemsError: () => itemsError,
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
    CLOUD_FALLBACK_MESSAGE, OCR_ONLY_LABEL, RESTORED_LABEL, cloudFailureMessage, readinessReason, routeNote, unavailableReason, observeFetch: observe,
    matchCatalog, configuredRoute, modalities, fieldNames, fieldLabels, applyInterpretation, startInterpretation,
    createAutoJoin, itemLabel, reviewLink, manualFallback, manualFields, matchManualEntry, modelReadiness, makePrivatePayload, makeShareablePayload,
    normalizeTokens, pendingModelCall: pendingCall ?? pendingModelCall, lateFailureOf, installRejectionBanner, MORE_SAMPLES, readWithFallback, reconcileProposal, isStorageFailure, labelImageSize, ocrImageSize, rescaleTokens, modelEntries, route, catalogDisagrees, engineLabel, appCheckRejectionStatus,
    makeRedactedCrop: crop ?? (async () => image),
    mountNav: () => ({ setRole() {} }),
    describeStoreError, visibleText, stripBox, groupOf, describeResolution, tokenResolution,
    startOutbox: async options => { if (startFails) throw startFails; refresh = options.onChange; return handle; }, workspaceId: "demo", buildObservation, modelIdFor, chipText, exportJson,
    Option: function Option(label, value) { return { label, value }; }, Blob,
    localStorage: brokenStorage ?? { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    createModelRegistry: () => createModelRegistry({ cloudModel: "test-model", refreshAttestation, ...(probeAttestation && { probeAttestation }), sdkFactory: options => {
      const instance = ++instances;
      return { initializeDeviceModel: progress => prepare(progress, instance), [sdkMethod]: (parts, requestOptions) => generate(parts, instance, options, requestOptions) };
    } }),
    interpret: (model, payload, info) => {
      operations.push({ ...info, mode: model.configuredRoute });
      return interpret(model, payload, { ...info, timeoutMs });
    },
    document: {
      querySelectorAll: () => Object.values(nodes), createTextNode: text => text,
      createElement: tag => {
        if (tag !== "canvas") return node(tag);
        const canvas = { getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: resolve => resolve(image) };
        canvases.push(canvas);
        return canvas;
      },
    },
    createImageBitmap: async () => {
      if (decodeError) throw new Error("decode failed");
      return { width: bitmapSize.width, height: bitmapSize.height, close() {} };
    },
    readLabel: ocr ?? (async () => {
      if (ocrError) throw new Error("OCR failed");
      return sample;
    }),
    inspectImage: blob => (useReal ? inspectImage(blob) : {}), ImageProblem, IMAGE_MESSAGES, MANUAL_LIMITS, clampManual,
    AbortController, clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, ms === 20000 ? watchdogMs : ms === 750 ? graceMs : ms),
    fetch: async url => { fetches.push(url); return { ok: true, blob: async () => image }; },
    URL: { createObjectURL: () => "blob:fixture", revokeObjectURL() {} },
    location: { search, hash, pathname: "/capture.html", reload() { reloads += 1; } }, URLSearchParams, navigator: { onLine: online, ...(clipboard && { clipboard }) },
    window: { addEventListener(name, handler) { windowHandlers[name] = handler; } }, LanguageModel: noApi ? undefined : { availability: async () => available() },
    clearUrl: "clear", wornUrl: "worn", performance,
  });
  await flush();
  const click = id => nodes[id].handlers.click();
  const load = async () => { click("worn"); await flush(); };
  const type = (name, value) => {
    inputs[name].value = value;
    nodes["manual-form"].handlers.input({ target: inputs[name] });
  };
  // Opening the dialog (the Ask for a second opinion button) builds the preview; nothing is sent by it.
  const preview = () => nodes["second-opinion"].handlers.click();
  const setRealInspect = value => { useReal = value; };
  return { windowHandlers, canvases, nodes, inputs, fetches, setRealInspect, click, load, type, preview, operations, storage, enqueued, sessionCalls, refresh: () => refresh(), instances: () => instances, reloads: () => reloads, disposals: () => disposals };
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
  app.type("revision", "C"); // a touched draft: the one cold-start retry (tested below) must not fire here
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
  assert.equal(app.nodes["second-opinion-dialog"].open, true, "the button opened the dialog at its first step");
  assert.equal(app.nodes["so-step-share"].hidden, false);
  assert.equal(app.nodes["second-opinion-confirmation"].hidden, false);
  assert.equal(calls.length, 1, "opening the dialog and its preview sent nothing");
  await app.click("cancel-second-opinion");
  assert.equal(app.nodes["second-opinion-dialog"].open, false);
  await app.click("confirm-second-opinion");
  assert.equal(calls.length, 1, "a cancelled dialog leaves nothing approved");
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

// Rewritten on purpose (second-opinion App Check fix): this test used to assert that the failure opened the manual form and showed
// appCheckRejectionStatus. A second opinion that cannot verify the device now keeps the local assessment, like every other failure.

test("an App Check rejection of a second opinion makes ONE request, no refresh and no retry, keeps the local assessment and says so", async () => {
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
  const matchBefore = app.nodes.match.textContent;
  await app.click("second-opinion");
  await app.click("confirm-second-opinion");
  await sleep(700);
  assert.equal(refreshes, 0, "the single-attempt policy never refreshes the attestation");
  assert.deepEqual(cloudInstances, [2], "exactly one cloud request");
  assert.deepEqual(app.operations.map(({ opId, draftVersion }) => [opId, draftVersion]), [[1, 1], [2, 1]]);
  assert.equal(app.nodes.status.textContent, "Second opinion could not verify this device. Your local assessment is still available.");
  assert.notEqual(app.nodes.status.textContent, appCheckRejectionStatus);
  assert.equal(app.nodes["manual-form"].hidden, true, "the manual form stays closed");
  assert.equal(app.nodes.match.textContent, matchBefore, "the match panel is the local one, untouched");
  assert.equal(JSON.parse([...app.storage.values()][0]).revision, "B", "the draft is still saved");
});

test("after an App Check failure of a second opinion the local assessment is the model's, unchanged: saving it records the on-device values", async () => {
  const app = await mount({
    generate(_parts, _instance, options) {
      if (!options.inCloudParams) return response(valid);
      throw Object.assign(new Error("[403 Forbidden] PERMISSION_DENIED"), { customErrorData: { status: 403 } });
    },
  });
  await openOpinion(app);
  await app.click("second-opinion");
  await app.click("confirm-second-opinion");
  assert.equal(app.nodes["manual-form"].hidden, true);
  app.nodes["item-picker"].value = "item-1";
  await app.nodes["item-picker"].handlers.change();
  assert.equal(app.nodes["confirm-observation"].disabled, false, "the local assessment can still be confirmed");
  await app.click("confirm-observation");
  await flush();
  const { observation } = app.enqueued[0];
  assert.equal(observation.engine, "on_device", "not replaced by the manual (plain OCR) assessment");
  assert.notEqual(observation.modelId, "manual");
  assert.deepEqual(observation.tokenRefs, [0, 2, 4], "the model's own token references are kept");
  assert.equal(observation.revision, "B");
});

test("an App Check rejection of the model's own local reading still takes the manual route (the path this fix did not touch)", async () => {
  const app = await mount({
    generate() { throw Object.assign(new Error("[403 Forbidden] PERMISSION_DENIED"), { customErrorData: { status: 403 } }); },
    timeoutMs: 3000,
  });
  await app.load();
  await app.click("prepare");
  await app.click("interpret");
  assert.equal(app.nodes["manual-form"].hidden, false);
  assert.equal(app.nodes.status.textContent, appCheckRejectionStatus);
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
  [{ kind: "signingIn" }, "Joining the demo as a technician…", []], // the buttons wait while the page joins on its own
  [{ kind: "noMembership" }, "Signed in. Choose a role to join the demo workspace.", [["Join as technician", false], ["Join as reviewer", false]]],
  [{ kind: "joining" }, "Joining…", [["Join as technician", true], ["Join as reviewer", true]]],
  [{ kind: "member", role: "technician" }, "Demo session: technician, workspace demo", []], // switching lives in the header
  [{ kind: "member", role: "reviewer" }, "Demo session: reviewer, workspace demo", []],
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

// The page signs in and joins as a technician by itself (the fake session never changes state, which counts as a failure),
// so the manual buttons are the fallback and every click is a second attempt.
test("session panel buttons call sign-in and join", async () => {
  const signedOut = await mount({ sessionState: { kind: "signedOut" } });
  await flush();
  assert.deepEqual(signedOut.sessionCalls, ["signIn"]);
  signedOut.nodes["session-buttons"].children[0].handlers.click();
  assert.deepEqual(signedOut.sessionCalls, ["signIn", "signIn"]);
  const joining = await mount({ sessionState: { kind: "noMembership" } });
  await flush();
  assert.deepEqual(joining.sessionCalls, ["technician"]);
  joining.nodes["session-buttons"].children[1].handlers.click();
  assert.deepEqual(joining.sessionCalls, ["technician", "reviewer"]);
});

test("a reviewer who opens capture is switched to technician once; a manual switch afterwards is left alone", async () => {
  const app = await mount({ sessionState: { kind: "member", role: "reviewer" } });
  await flush();
  assert.deepEqual(app.sessionCalls, ["technician"]);
  await app.refresh();
  await flush();
  assert.deepEqual(app.sessionCalls, ["technician"]);
});

test("a closed demo is not joined, and the message says so", async () => {
  const app = await mount({ sessionState: { kind: "closed" } });
  await flush();
  assert.deepEqual(app.sessionCalls, []);
  assert.equal(app.nodes["session-status"].textContent, "The demo is closed.");
  assert.deepEqual(app.nodes["session-buttons"].children, []);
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
  assert.equal(app.nodes.status.textContent, TIMEOUT_TEXT, "seeding keeps the timeout message");
  assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["ACME", "PSU-0X4F-750", "B"]);
  assert.equal(app.nodes.match.textContent, "Needs review: 2 candidates");
  assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL, "values read from OCR text are not 'Entered manually': nobody typed them");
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
  assert.equal(app.nodes.match.textContent, "Proposed match: ACME PSU-0X4F-750 Rev C");
  assert.equal(app.inputs.revision.value, "C");
});

test("a restored draft shows its match and enables Confirm once an item is chosen", async () => {
  const app = await mount({ savedDraft: { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" } });
  await flush();
  assert.equal(app.nodes["manual-form"].hidden, false);
  assert.equal(app.nodes.match.textContent, "Proposed match: ACME FAN-24V-120 Rev A");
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
    // (The maker is no longer seeded from an unsupported word, so the part number carries the oversized token.)
    const app = await mount({ available: () => "unavailable", ocr: async () => sample.map((token, index) => (index === 2 ? { ...token, text: "PSU-".repeat(2500) } : token)) });
    await app.load();
    assert.ok(app.inputs.partNumber.value.length <= 40);
    assert.ok(app.inputs.partNumber.value.length > 0, "it was seeded, then cut");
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
    // marked the way createRuntime marks an error from openStorage
    const denied = Object.assign(new Error("denied"), { name: "SecurityError" });
    await assert.rejects(createRuntime({ onChange() {}, deps: { openStorage: async () => { throw denied; } } }));
    const app = await mount({ startFails: denied });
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

// ---- M-E5 item 5: the privacy canary, end to end ------------------------------------------------
// Distinctive strings are planted in the serial line, in a free-text OCR token and in the crop's
// pixels. Every sink that can leave the device (model calls, sync requests, exports, logs, UI error
// text, storage, clipboard) is recorded, and the canaries must not appear in any of them. The
// redacted crop is the one allowed exception: only when the box is ticked, only in the evidence write.
describe("privacy canary", () => {
  const SERIAL = ["CANARYSERIAL5A7D", "CANARYSN9C21"];
  const FREE = "CANARYFREE3E88";
  const CROP_PIXELS = "CANARYCROPPIXELS0B1F";
  const ALL = [...SERIAL, FREE, CROP_PIXELS];
  const box = i => ({ x0: i * 10, y0: 0, x1: i * 10 + 8, y1: 5 });
  const labelTokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", `SERIAL=${SERIAL[0]}`, "S/N:", SERIAL[1], FREE]
    .map((text, i) => ({ text, confidence: 99, bbox: box(i), lineIndex: i < 5 ? 0 : 1 }));

  // A fake redaction: the label's pixels carry the serial and some free pixels; blurred serial boxes vanish.
  const fakeCrop = async (_image, _tokens, serialBoxes) =>
    new Blob(["JPEGHEAD ", serialBoxes.length ? "[serial blurred]" : SERIAL[0], " ", CROP_PIXELS], { type: "image/jpeg" });

  const bytesToText = bytes => (bytes ? Buffer.from(bytes).toString("latin1") : "");
  const leaks = text => ALL.filter(canary => String(text).includes(canary));

  function patchConsole() {
    const seen = [];
    const original = {};
    for (const name of ["log", "info", "warn", "error", "debug", "trace"]) {
      original[name] = console[name];
      console[name] = (...args) => { seen.push(args.map(arg => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")); };
    }
    return { seen, restore() { for (const name of Object.keys(original)) console[name] = original[name]; } };
  }

  function uiText(app) {
    const out = [];
    for (const node of Object.values(app.nodes)) {
      if (node.textContent) out.push(node.textContent);
      if (typeof node.value === "string" && node.value) out.push(node.value);
      for (const child of node.children ?? []) if (child?.textContent) out.push(child.textContent);
    }
    return out;
  }

  async function runWholeFlow({ search = "", clipboard, afterSecond } = {}) {
    const calls = [];
    const app = await mount({
      search, clipboard, ocr: async () => labelTokens, crop: fakeCrop,
      generate(parts, instance, options) {
        calls.push({ cloud: Boolean(options.inCloudParams), prompt: JSON.stringify(parts) });
        return options.inCloudParams ? { response: { text: () => valid, inferenceSource: "in_cloud" } } : response(valid);
      },
    });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await app.preview();
    const cloudBefore = calls.filter(call => call.cloud).length;
    await app.click("second-opinion");
    const cloudAfterRequest = calls.filter(call => call.cloud).length;
    await app.click("confirm-second-opinion");
    await afterSecond?.(app);

    // Save once without the crop, once with it ticked.
    app.nodes["item-picker"].value = "item-1";
    await app.nodes["item-picker"].handlers.change();
    await app.click("confirm-observation");
    await sleep(20);
    app.type("revision", "B");
    app.nodes["share-crop"].checked = true;
    await app.click("confirm-observation");
    await sleep(20);
    return { app, calls, cloudBefore, cloudAfterRequest };
  }

  test("no canary reaches a model prompt, a sync request, an export, a log, the UI, storage or the clipboard", async () => {
    const logs = patchConsole();
    try {
      const { app, calls, cloudBefore, cloudAfterRequest } = await runWholeFlow();

      // Models: the local model never sees the serial line or free text, and the cloud sees only the allowlist.
      assert.ok(calls.some(call => !call.cloud), "the local model was called");
      assert.ok(calls.some(call => call.cloud), "the cloud second opinion was called after the explicit confirm");
      assert.equal(cloudBefore, 0, "no cloud call before the second-opinion request");
      assert.equal(cloudAfterRequest, 0, "no cloud call until the preview is confirmed");
      for (const call of calls) assert.deepEqual(leaks(call.prompt), [], `${call.cloud ? "cloud" : "local"} prompt leaked: ${call.prompt.slice(0, 200)}`);

      // The outbox rows: fields only, and a crop only on the observation where the box was ticked.
      assert.equal(app.enqueued.length, 2);
      const [plain, withCrop] = app.enqueued;
      assert.equal(plain.cropBytes, null, "the crop is off by default");
      assert.ok(withCrop.cropBytes?.length > 0);
      for (const row of app.enqueued) assert.deepEqual(leaks(JSON.stringify(row.observation)), [], "observation fields");
      const cropText = bytesToText(withCrop.cropBytes);
      assert.ok(cropText.includes(CROP_PIXELS), "the allowed exception: the crop's own pixels");
      assert.ok(!cropText.includes(SERIAL[0]), "the serial was blurred out of the crop");

      // Sync: record every request body the worker would send.
      const bodies = [];
      const outbox = createOutbox(createMemoryBackend());
      for (const row of app.enqueued) await outbox.enqueue({ ...row, wid: "demo" });
      const transport = {
        getObservation: async () => ({ exists: false }),
        commit: async row => { bodies.push({ observation: JSON.stringify({ ...row.observation, payloadHash: row.payloadHash }), crop: bytesToText(row.cropBytes) }); },
      };
      const worker = createSyncWorker({ outbox, transport, isOnline: () => true, getUid: () => "tech" });
      await worker.run();
      assert.equal(bodies.length, 2);
      for (const body of bodies) assert.deepEqual(leaks(body.observation), [], "sync request body");
      assert.equal(bodies.filter(body => body.crop).length, 1, "the crop is sent only for the ticked observation");
      assert.deepEqual(leaks(bodies.find(body => body.crop).crop).sort(), [CROP_PIXELS], "and carries only its own pixels");

      // Export JSON, for every state a row can be in.
      for (const row of await outbox.list()) {
        for (const state of ["PENDING", "SYNCED", "REJECTED"]) assert.deepEqual(leaks(exportJson({ ...row, state, reason: "x" })), [], `export JSON (${state})`);
      }
      assert.ok(!exportJson((await outbox.list())[1]).includes("jpeg"), "exports leave the crop out");

      // Logs, UI text and storage.
      assert.deepEqual(leaks(logs.seen.join("\n")), [], "console output");
      for (const text of uiText(app).filter(text => !app.nodes.tokens.children.some(child => child.textContent === text))) {
        if (text === app.inputs.manufacturer.value) continue;
        assert.deepEqual(leaks(text), [], `UI text: ${text.slice(0, 120)}`);
      }
      for (const [key, value] of app.storage) assert.deepEqual(leaks(value), [], `localStorage ${key}`);
      for (const url of app.fetches) assert.deepEqual(leaks(String(url)), [], "request URL");
    } finally {
      logs.restore();
    }
  });

  test("the share preview lists only allowlisted tokens and names removals by index, never by text", async () => {
    const { app } = await runWholeFlow();
    const removed = app.nodes["share-preview-removed"].textContent;
    assert.match(removed, /Removed from normalized OCR: .*serial-like/);
    assert.deepEqual(leaks(removed), []);
    const shown = app.nodes["share-preview-tokens"].children.map(child => child.textContent ?? "").join(" ");
    assert.deepEqual(leaks(shown), []);
  });

  test("a cloud error that echoes its request back shows nothing private", async () => {
    const logs = patchConsole();
    try {
      const app = await mount({
        ocr: async () => labelTokens, crop: fakeCrop,
        generate(parts, _instance, options) {
          if (options.inCloudParams) throw new Error(`400 Bad Request: could not process ${JSON.stringify(parts)}`);
          return response(valid);
        },
      });
      await app.load();
      await app.click("prepare");
      await app.click("interpret");
      await app.preview();
      await app.click("second-opinion");
      await app.click("confirm-second-opinion");
      for (const text of uiText(app).filter(text => !app.nodes.tokens.children.some(child => child.textContent === text))) assert.deepEqual(leaks(text), [], text.slice(0, 120));
      assert.deepEqual(leaks(logs.seen.join("\n")), []);
    } finally {
      logs.restore();
    }
  });

  test("an App Check rejection saves a draft that holds only the manual fields", async () => {
    const app = await mount({
      ocr: async () => labelTokens,
      refreshAttestation: async () => {},
      generate(_parts, _instance, options) {
        if (options.inCloudParams) throw Object.assign(new Error("[403 Forbidden] PERMISSION_DENIED"), { customErrorData: { status: 403 } });
        return response(valid);
      },
    });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await app.preview();
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.ok(app.storage.size > 0, "a draft was saved");
    for (const [key, value] of app.storage) assert.deepEqual(leaks(value), [], key);
  });

  test("debug copy buttons are hidden by default; with ?debug=1 what they copy still holds no canary", async () => {
    const plain = await mount({ ocr: async () => labelTokens });
    assert.equal(plain.nodes["copy-output"].hidden, true);
    assert.equal(plain.nodes["cloud-copy-tools"].hidden, true);
    assert.equal(plain.nodes["copy-raw"].disabled, true);

    const copied = [];
    await runWholeFlow({
      search: "?debug=1", clipboard: { writeText: async text => { copied.push(text); } },
      afterSecond: async page => {
        assert.equal(page.nodes["copy-output"].hidden, false);
        assert.equal(page.nodes["cloud-copy-tools"].hidden, false);
        await page.click("copy-raw");
        await page.click("copy-cloud-raw");
        await page.click("copy-cloud-tokens");
      },
    });
    assert.equal(copied.length, 3, "the raw model output, the raw cloud reply and the redacted token list were copied");
    for (const text of copied) assert.deepEqual(leaks(text), [], "clipboard");
  });

  test("with the box unticked no crop exists anywhere, and the crop function is not even called", async () => {
    let called = 0;
    const app = await mount({ ocr: async () => labelTokens, crop: async (...args) => { called++; return fakeCrop(...args); } });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await sleep(20);
    assert.equal(app.enqueued[0].cropBytes, null);
    assert.equal(called, 0);
  });
});

describe("checklist rows A5 and E4", () => {
  test("A5: over 80 catalog-like OCR tokens say so and offer manual entry, and nothing throws", async () => {
    const many = Array.from({ length: 81 }, (_, i) => ({ text: "ACME", confidence: 99, bbox: { x0: i, y0: 0, x1: i + 1, y1: 5 }, lineIndex: 0 }));
    const app = await mount({ ocr: async () => many });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    assert.equal(app.nodes.status.textContent, "Too many OCR tokens. Enter fields manually.");
    assert.equal(app.nodes["manual-form"].hidden, false);
  });

  test("A5: 0 tokens and 1 token each end in a clear state", async () => {
    const none = await mount({ ocr: async () => [] });
    await none.load();
    assert.equal(none.nodes.status.textContent, "OCR found no tokens. Try a clearer crop.");
    const one = await mount({ ocr: async () => [{ text: "ACME", confidence: 99, bbox: { x0: 0, y0: 0, x1: 4, y1: 5 } }] });
    await one.load();
    assert.match(one.nodes.status.textContent, /OCR read 1 tokens/);
  });

  test("E4: the cloud request carries exactly the tokens the share preview lists", async () => {
    const prompts = [];
    const tokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "SERIAL=SYN4471920", "NOTE", "hello"]
      .map((text, i) => ({ text, confidence: 99, bbox: { x0: i * 10, y0: 0, x1: i * 10 + 8, y1: 5 }, lineIndex: 0 }));
    const app = await mount({ ocr: async () => tokens, generate(parts, _i, options) { if (options.inCloudParams) prompts.push(parts[0]); return response(valid); } });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await app.preview();
    // The preview is built from this same allowlist (makeShareablePayload), so this is exactly what it lists.
    const previewed = makeShareablePayload(makePrivatePayload(image, normalizeTokens(tokens))).tokens.map(token => token.text);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.equal(prompts.length, 1);
    const sent = JSON.parse(prompts[0].split("\n").at(-1));
    assert.ok(sent.length > 0);
    assert.deepEqual(sent.map(entry => entry.text), previewed, "exactly what the preview lists");
    assert.ok(!JSON.stringify(sent).includes("SYN4471920") && !JSON.stringify(sent).includes("hello"));
  });
});

describe("Try the demo on the landing page", () => {
  test("the link carries #demo, and capture starts the demo once", async () => {
    const app = await mount({ hash: "#demo", sessionState: { kind: "signedOut" } });
    await sleep(10);
    assert.deepEqual(app.sessionCalls, ["signIn"]);
    await app.refresh();
    await sleep(10);
    assert.deepEqual(app.sessionCalls, ["signIn"], "only once");
  });

  test("without #demo capture signs in by itself too, once", async () => {
    const app = await mount({ sessionState: { kind: "signedOut" } });
    await sleep(10);
    assert.deepEqual(app.sessionCalls, ["signIn"]);
  });

  test("#demo does nothing when a session already exists", async () => {
    const app = await mount({ hash: "#demo", sessionState: { kind: "member", role: "technician" } });
    await sleep(10);
    assert.deepEqual(app.sessionCalls, []);
  });
});

describe("the capture workbench", () => {
  test("the stage indicator follows the page: read, then check, then confirm", async () => {
    const app = await mount({ available: () => "unavailable" });
    await flush();
    assert.equal(app.nodes.stages.attrs["data-stage"], "1");
    assert.equal(app.nodes["stage-label"].textContent, "Step 1 of 3: Read the label");
    await app.load();
    assert.equal(app.nodes.stages.attrs["data-stage"], "3", "a pre-filled manual form already has an assessment");
    app.type("manufacturer", " ");
    app.type("partNumber", " ");
    app.type("revision", " ");
    assert.equal(app.nodes.stages.attrs["data-stage"], "2", "blank fields: back to checking the characters");
    app.type("manufacturer", "ACME");
    assert.equal(app.nodes["stage-label"].textContent, "Step 3 of 3: Confirm and save");
  });

  test("highlighter strips are drawn over the label from the real OCR boxes, as percentages", async () => {
    const app = await mount({});
    app.nodes.preview.naturalWidth = 100;
    app.nodes.preview.naturalHeight = 20;
    await app.load();
    const strips = app.nodes.strips.children;
    assert.equal(strips.length, 7, "one per OCR word");
    assert.deepEqual(strips[0].style.left, "0%");
    assert.equal(strips[0].style.top, "0%");
    assert.equal(strips[1].style.left, "5%");
    assert.equal(strips[1].getAttribute("data-index"), "1");
    assert.ok(strips.every(strip => strip.className === "strip"));
  });

  test("no strips are drawn until the image size is known, and a box without bounds draws nothing", async () => {
    const app = await mount({});
    await app.load();
    assert.equal(app.nodes.strips.children.length, 0);
    const bare = await mount({ ocr: async () => [{ text: "ACME", confidence: 99 }] });
    bare.nodes.preview.naturalWidth = 100;
    bare.nodes.preview.naturalHeight = 20;
    await bare.load();
    assert.equal(bare.nodes.strips.children.length, 0);
  });

  test("hovering or focusing a word's chip lights its strip, and leaving puts it out", async () => {
    const app = await mount({});
    app.nodes.preview.naturalWidth = 100;
    app.nodes.preview.naturalHeight = 20;
    await app.load();
    const chip = app.nodes.tokens.children[2];
    assert.equal(chip.attrs.tabindex, "0", "chips are reachable by keyboard");
    const strip = () => app.nodes.strips.children.find(candidate => candidate.getAttribute("data-index") === "2");
    chip.handlers.mouseenter();
    assert.equal(strip().className, "strip on");
    chip.handlers.mouseleave();
    assert.equal(strip().className, "strip");
    chip.handlers.focus();
    assert.equal(strip().className, "strip on");
    chip.handlers.blur();
    assert.equal(strip().className, "strip");
  });

  test("hovering a chip shows the real resolution of that word, and leaving clears it; look-alike characters get their own element", async () => {
    const app = await mount({});
    app.nodes.preview.naturalWidth = 100;
    app.nodes.preview.naturalHeight = 20;
    await app.load();
    const chip = app.nodes.tokens.children[2];
    chip.handlers.mouseenter();
    assert.equal(app.nodes["token-resolve"].textContent, `[2] ${describeResolution(tokenResolution("PSU-0X4F-750"))}`);
    assert.match(app.nodes["token-resolve"].textContent, /Catalog: ACME PSU-0X4F-750 Rev B/);
    chip.handlers.mouseleave();
    assert.equal(app.nodes["token-resolve"].textContent, "");
    chip.handlers.focus();
    assert.match(app.nodes["token-resolve"].textContent, /^\[2\] /);
    chip.handlers.blur();
    assert.equal(app.nodes["token-resolve"].textContent, "");
  });

  test("an ambiguous read rings its look-alike characters; a unique read shows no rings", async () => {
    const app = await mount({ available: () => "unavailable" });
    await app.load();
    const plate = app.nodes["match-plate"];
    assert.equal(plate.hidden, false);
    const classes = plate.children.filter(child => child.className).map(child => child.className + ":" + child.textContent);
    assert.ok(classes.includes("ring:S"), "S can be 5");
    assert.ok(classes.includes("ring:0"), "0 can be O");
    assert.ok(classes.includes("plain:P"), "P has no look-alike");
    app.type("manufacturer", "ACME");
    app.type("partNumber", "FAN-24V-120");
    app.type("revision", "A");
    assert.equal(app.nodes.match.textContent, "Proposed match: ACME FAN-24V-120 Rev A");
    assert.equal(plate.hidden, true, "a unique, exact read has nothing to doubt");
    app.type("partNumber", "ZZZ-999");
    assert.equal(plate.hidden, true, "no catalog part: no rings either");
  });
});

describe("failures outside a user action", () => {
  test("an unhandled rejection shows one fixed sentence in the error line and never touches the reason", async () => {
    const app = await mount();
    const canary = "SERIAL-CANARY-SYN4471920";
    let reasonRead = false;
    const logged = [];
    const originalLog = console.log, originalError = console.error;
    console.log = (...args) => logged.push(args); console.error = (...args) => logged.push(args);
    let prevented = false;
    try {
      app.windowHandlers.unhandledrejection({ preventDefault() { prevented = true; }, get reason() { reasonRead = true; return canary; } });
    } finally { console.log = originalLog; console.error = originalError; }
    assert.equal(prevented, true);
    assert.equal(reasonRead, false);
    assert.equal(app.nodes.error.hidden, false);
    assert.match(app.nodes.error.textContent, /^Something went wrong in the background\./);
    assert.ok(!app.nodes.error.textContent.includes(canary));
    assert.deepEqual(logged, []);
  });

  test("a model call that rejects after its timeout lands in the error line", async () => {
    const failing = Promise.reject(Object.assign(new Error("model fell over"), { name: "ModelError", code: "late" }));
    failing.catch(() => {});
    const app = await mount({ pendingCall: () => failing });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await flush();
    assert.equal(app.nodes.error.hidden, false);
    assert.equal(app.nodes.error.textContent, "ModelError [late]: model fell over");
  });
});

describe("More samples", () => {
  const css = readFileSync(new URL("./capture.css", import.meta.url), "utf8");
  const manifest = JSON.parse(readFileSync(new URL("./test/fixtures/measure/manifest.json", import.meta.url), "utf8"));

  test("the original controls are exactly as they were, and the new select sits beside them", () => {
    assert.match(html, /<button id="clear" class="btn-secondary" type="button">Clear fixture<\/button>/);
    assert.match(html, /<button id="worn" class="btn-secondary" type="button">Worn fixture<\/button>/);
    assert.match(html, /<input id="file" type="file" accept="image\/png,image\/jpeg">/);
    assert.match(html, /<span class="upload-empty">Drop a label here, or choose a file<\/span>/);
    const presets = html.match(/<div class="presets fixture-actions">([\s\S]*?)<\/div>/)[1];
    assert.match(presets, /id="clear"[\s\S]*id="worn"[\s\S]*<select id="more-samples"/);
    assert.equal((html.match(/<select id="more-samples"/g) ?? []).length, 1);
  });

  test("it is a native select labelled 'More samples', so it is keyboard operable with a 44px target", () => {
    const tag = html.match(/<select id="more-samples"[^>]*>/)[0];
    assert.match(tag, /aria-label="More samples"/);
    assert.ok(!/tabindex/i.test(tag));
    assert.match(css, /input:not\(\[type\]\), input\[type="text"\], select \{[^}]*min-height: 2\.75rem/);
    assert.match(css, /^select \{[^}]*appearance: none/m);
    assert.ok(!/(#[0-9a-f]{3,8}\b)/i.test(css.match(/\.presets \.more-samples \{[^}]*\}/)[0]), "new rule uses no raw colour");
  });

  test("six entries, each a real fixture from the measurement set", () => {
    assert.equal(MORE_SAMPLES.length, 6);
    const files = new Set(manifest.map(entry => entry.file.replace(/\.png$/, "")));
    for (const sample of MORE_SAMPLES) {
      assert.ok(files.has(sample.id), sample.id);
      assert.ok(sample.url.endsWith(`${sample.id}.png`));
      assert.ok(sample.label.length > 0);
    }
    assert.equal(new Set(MORE_SAMPLES.map(sample => sample.id)).size, 6);
  });

  test("choosing a sample loads it through the same fixture path, then returns to the placeholder", async () => {
    const app = await mount();
    const choice = MORE_SAMPLES[1];
    app.nodes["more-samples"].value = choice.id;
    await app.nodes["more-samples"].handlers.change();
    await flush();
    assert.deepEqual(app.fetches, [choice.url]);
    assert.equal(app.nodes["more-samples"].value, "");
    assert.match(app.nodes.status.textContent, /./);
    // the original buttons still fetch their own images
    await app.click("worn");
    assert.equal(app.fetches.at(-1), "worn");
  });

  test("the placeholder and an unknown value load nothing", async () => {
    const app = await mount();
    for (const value of ["", "nope"]) {
      app.nodes["more-samples"].value = value;
      await app.nodes["more-samples"].handlers.change();
    }
    await flush();
    assert.deepEqual(app.fetches, []);
  });

  test("the select is locked while a read is running, like the other presets", async () => {
    const app = await mount({ ocr: () => new Promise(() => {}), watchdogMs: 60000 });
    await app.click("clear");
    await flush();
    assert.equal(app.nodes.clear.disabled, app.nodes["more-samples"].disabled);
  });
});

describe("the image the OCR engine reads", () => {
  const sizes = app => app.canvases.map(canvas => [canvas.width, canvas.height]);
  const word = { text: "ACME", confidence: 99, bbox: { x0: 100, y0: 50, x1: 200, y1: 100 } };

  test("a small image is enlarged for OCR only, and its boxes are mapped back onto the kept image", async () => {
    const app = await mount({ bitmapSize: { width: 320, height: 145 }, ocr: async () => [word] });
    app.nodes.preview.naturalWidth = 320;
    app.nodes.preview.naturalHeight = 145;
    await app.load();
    assert.deepEqual(sizes(app), [[320, 145], [1000, 453]], "the kept image first, then the enlarged copy for OCR");
    // x0 100 on the 1000 px image is 32 on the 320 px image: 10% of the width
    assert.equal(app.nodes.strips.children[0].style.left, "10%");
  });

  test("an image of ordinary size is read as it is", async () => {
    const app = await mount({ bitmapSize: { width: 880, height: 400 }, ocr: async () => [word] });
    app.nodes.preview.naturalWidth = 880;
    app.nodes.preview.naturalHeight = 400;
    await app.load();
    assert.deepEqual(sizes(app), [[880, 400]]);
    assert.equal(app.nodes.strips.children[0].style.left, `${(100 / 880) * 100}%`);
  });

  test("a large photo is kept at 1600 on its long edge and read as that, with no second copy", async () => {
    const app = await mount({ bitmapSize: { width: 4000, height: 3000 } });
    await app.load();
    assert.deepEqual(sizes(app), [[1600, 1200]]);
  });
});

describe("when OCR finds no part number", () => {
  // each entry is [text, line]: words on one line share a line index, as OCR reports them
  const word = ([text, line], i) => ({ text, confidence: 99, bbox: { x0: i * 10, y0: line * 10, x1: i * 10 + 8, y1: line * 10 + 5 }, lineIndex: line });
  const read = list => async () => list.map(word);

  test("the status line says so, names a likely cause and the next step, and the field stays empty", async () => {
    const app = await mount({ available: () => "unavailable", ocr: read([["ACME", 0], ["N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["B", 2]]) });
    await app.load();
    assert.match(app.nodes.status.textContent, /^OCR read 5 tokens in \d+ ms\. No part number was found\. The label may be too small or blurry\. Enter the fields manually\.$/);
    assert.equal(app.inputs.partNumber.value, "", "no guess in the part number field");
    assert.equal(app.nodes["manual-form"].hidden, false, "manual entry is there to use");
    assert.ok(!/Proposed match/i.test(app.nodes.match.textContent), "no match is proposed");
    assert.equal(app.nodes["confirm-observation"].disabled, true);
  });

  test("a label with a part number gets the ordinary status line", async () => {
    const app = await mount({ available: () => "unavailable", ocr: read([["ACME", 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]]) });
    await app.load();
    assert.match(app.nodes.status.textContent, /^OCR read 5 tokens in \d+ ms\.$/);
    assert.equal(app.inputs.partNumber.value, "PSU-0X4F-750");
  });

  test("a lost maker line leaves the maker empty and the part number filled, with no extra warning", async () => {
    const app = await mount({ available: () => "unavailable", ocr: read([["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]]) });
    await app.load();
    assert.equal(app.inputs.manufacturer.value, "");
    assert.equal(app.inputs.partNumber.value, "PSU-0X4F-750");
    assert.match(app.nodes.status.textContent, /^OCR read 4 tokens in \d+ ms\.$/);
  });

  test("no tokens at all keeps the existing sentence", async () => {
    const app = await mount({ available: () => "unavailable", ocr: async () => [] });
    await app.load();
    assert.equal(app.nodes.status.textContent, "OCR found no tokens. Try a clearer crop.");
  });
});

describe("capture start-up failures", () => {
  const STORAGE = "This browser cannot save on the device. You can still read labels, but observations cannot be saved.";
  const GENERIC = "Saving on this device could not start. You can still read labels, but observations cannot be saved. Reload the page to try again.";

  test("a failure that is not about storage does not blame the browser's storage", async () => {
    const app = await mount({ startFails: new Error("local storage exploded in some other module") });
    await sleep(10);
    assert.equal(app.nodes["confirm-status"].textContent, GENERIC);
    assert.notEqual(app.nodes["confirm-status"].textContent, STORAGE);
    await app.load();
    assert.match(app.nodes.status.textContent, /OCR read \d+ tokens/, "reading labels still works");
    assert.equal(app.nodes["confirm-observation"].disabled, true, "Confirm stays off with no outbox");
  });

  test("odd things that are thrown (a string, undefined) get the generic sentence too", async () => {
    for (const thrown of ["a string", undefined, 42]) {
      const app = await mount({ startFails: thrown ?? Symbol.for("x") });
      await sleep(5);
      assert.equal(app.nodes["confirm-status"].textContent, GENERIC);
    }
  });
});

describe("the fallback OCR passes on the capture page", () => {
  const word = ([text, line], i) => ({ text, confidence: 99, bbox: { x0: i * 10, y0: line * 10, x1: i * 10 + 8, y1: line * 10 + 5 }, lineIndex: line });
  const good = [["ACME", 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]].map(word);
  const nopart = [["ACME", 0], ["REV:", 2], ["C", 2]].map(word);

  test("a first pass with no catalog match is followed by a pass that finds the part, and the page uses that reading", async () => {
    const modes = [];
    const app = await mount({ available: () => "unavailable", ocr: async (_blob, { mode }) => { modes.push(mode); return mode === "sparse-rotate" ? good : nopart; } });
    await app.load();
    assert.deepEqual(modes, ["sparse", "sparse-local", "sparse-rotate"]);
    assert.equal(app.inputs.partNumber.value, "PSU-0X4F-750");
    assert.match(app.nodes.status.textContent, /^OCR read 5 tokens in \d+ ms\.$/, "no extra warning when a pass found the part");
  });

  test("a first pass that matches is the only pass", async () => {
    const modes = [];
    const app = await mount({ available: () => "unavailable", ocr: async (_blob, { mode }) => { modes.push(mode); return good; } });
    await app.load();
    assert.deepEqual(modes, ["sparse"]);
  });

  test("when no pass finds a part, the first reading stays and the honest next step is shown", async () => {
    const app = await mount({ available: () => "unavailable", ocr: async () => nopart });
    await app.load();
    assert.equal(app.inputs.partNumber.value, "");
    assert.match(app.nodes.status.textContent, /No part number was found\./);
  });

  test("a first pass that never finishes is stopped by the one watchdog, and no fallback pass is started", async () => {
    const modes = [];
    const app = await mount({ available: () => "unavailable", ocr: (_blob, { mode }) => { modes.push(mode); return new Promise(() => {}); }, watchdogMs: 20 });
    await app.load();
    await sleep(60);
    assert.deepEqual(modes, ["sparse"]);
    assert.equal(app.nodes.status.textContent, "Reading took too long. Enter the fields manually.");
  });
});

describe("a model proposal that left the manufacturer empty", () => {
  const noMaker = '{"manufacturer":[],"partNumber":[2],"revision":[4]}';
  const wrongMaker = '{"manufacturer":[4],"partNumber":[2],"revision":[]}';

  test("the plain OCR reading is shown for it, the status line says so, and the match still comes from the matcher", async () => {
    const app = await mount({ generate: () => response(noMaker) });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    assert.match(app.nodes.status.textContent, /^Proposal validated in \d+ ms\. Manufacturer from OCR\.$/);
    assert.ok(!/No catalog match/.test(app.nodes.match.textContent), app.nodes.match.textContent);
    assert.equal(app.nodes["confirm-observation"].disabled, true, "nothing is confirmed on its own: an item must still be chosen and Confirm pressed");
  });

  test("a manufacturer that disagrees with the OCR reading is replaced the same way", async () => {
    const app = await mount({ generate: () => response(wrongMaker) });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    assert.match(app.nodes.status.textContent, /Manufacturer, Revision from OCR\.$/);
  });

  test("a proposal that agrees with the OCR reading gets the ordinary status line", async () => {
    const app = await mount({ generate: () => response(valid) });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    assert.match(app.nodes.status.textContent, /^Proposal validated in \d+ ms\.$/);
  });
});

describe("the cloud second opinion when it cannot be asked", () => {
  test("offline with no on-device model: a plain message, and nothing is sent", async () => {
    const calls = [];
    const app = await mount({ available: () => "unavailable", online: false, generate(_parts, _i, options) { calls.push(options.inCloudParams ? "cloud" : "device"); return response(valid); } });
    await app.load();
    await app.preview();
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.equal(app.nodes.status.textContent, "You are offline. The cloud second opinion needs a connection. The local assessment is still available.");
    assert.deepEqual(calls, []);
    assert.equal(app.nodes["confirm-second-opinion"].disabled, false, "nothing is left busy: it can be tried again when back online");
  });

  test("a cloud call that fails for any other reason ends in the plain failure line, not a stuck state", async () => {
    const app = await mount({ timeoutMs: 3000, generate(_parts, _i, options) { if (options.inCloudParams) throw new Error("fetch failed"); return response(valid); } });
    await openOpinion(app);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.equal(app.nodes.status.textContent, "Second opinion failed. The local assessment is still available.");
    assert.equal(app.nodes["so-retry"].hidden, false, "Try again is offered in the dialog");
    assert.equal(app.nodes["so-step-result"].hidden, false);
  });

  test("a cloud call that never answers is stopped by the deadline with its own line", async () => {
    const app = await mount({ timeoutMs: 30, generate(_parts, _i, options) { return options.inCloudParams ? new Promise(() => {}) : response(valid); } });
    await openOpinion(app);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.equal(app.nodes.status.textContent, "Second opinion timed out. The local assessment is still available.");
  });
});

describe("a model call that never settles", () => {
  const never = () => new Promise(() => {});
  const cloudNever = (_parts, _instance, options) => (options.inCloudParams ? never() : response(valid));

  async function timedOutSecondOpinion(generate = cloudNever) {
    const app = await mount({ timeoutMs: 20, generate });
    await openOpinion(app);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    await sleep(40);
    return app;
  }

  test("(a) interpret() returns timeout, and the call is remembered as still pending", async () => {
    const model = modelStub(never);
    const result = await interpret(model, payloadFor(sample), { timeoutMs: 20 });
    assert.equal(result.state, "timeout");
    assert.ok(pendingModelCall(model), "the unsettled call is tracked so a new one cannot start on top of it");
  });

  test("(b) the page shows 'Model busy' and the Reset model session control, and says it timed out", async () => {
    const app = await timedOutSecondOpinion();
    assert.equal(app.nodes["model-busy"].hidden, false);
    assert.equal(app.nodes["reset-model"].hidden, false);
    assert.equal(app.nodes.status.textContent, "Second opinion timed out. The local assessment is still available.");
    assert.equal(app.nodes["second-opinion"].disabled, true, "no second call can start on top of the stuck one");
  });

  test("(c) clicking Reset clears the busy state and enables the cloud button again", async () => {
    const app = await timedOutSecondOpinion();
    await app.click("reset-model");
    await flush();
    assert.equal(app.nodes["model-busy"].hidden, true);
    assert.equal(app.nodes["reset-model"].hidden, true);
    assert.equal(app.nodes["second-opinion"].disabled, false);
    assert.equal(app.nodes.status.textContent, "Second-opinion model reset. Confirm again to retry.");
  });

  const lateFailure = (_parts, _instance, options) => (options.inCloudParams
    ? new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("late failure"), { name: "LateError" })), 150))
    : response(valid));

  test("(d1) a late failure of the stuck call clears the busy state", async () => {
    const app = await timedOutSecondOpinion(lateFailure);
    assert.equal(app.nodes["model-busy"].hidden, false, "still busy right after the timeout");
    await sleep(250);
    assert.equal(app.nodes["model-busy"].hidden, true, "the late settle releases the lock");
    assert.equal(app.nodes["second-opinion"].disabled, false);
  });

  test("(d2) a late failure of the stuck call shows the error line, once", async () => {
    const app = await timedOutSecondOpinion(lateFailure);
    await sleep(250);
    assert.match(app.nodes.error.textContent, /LateError: late failure/);
    assert.equal(app.nodes.error.hidden, false);
  });

  test("(d3) a late failure after Reset is not shown: the page is no longer waiting for that call", async () => {
    const app = await timedOutSecondOpinion(lateFailure);
    await app.click("reset-model");
    await flush();
    await sleep(250);
    assert.equal(app.nodes.error.hidden, true);
    assert.equal(app.nodes["model-busy"].hidden, true);
  });

  test("(d4) a stuck call that finally succeeds shows no error", async () => {
    const lateOk = (_parts, _instance, options) => (options.inCloudParams ? new Promise(resolve => setTimeout(() => resolve(response(valid)), 150)) : response(valid));
    const app = await timedOutSecondOpinion(lateOk);
    await sleep(250);
    assert.equal(app.nodes["model-busy"].hidden, true);
    assert.equal(app.nodes.error.hidden, true);
  });
});

describe("the cloud second opinion: deadline abort, Reset, late answers and the busy lock", () => {
  const status = app => app.nodes.status.textContent;
  const timedOut = "Second opinion timed out. The local assessment is still available.";
  const resetLine = "Second-opinion model reset. Confirm again to retry.";
  // A cloud request that the test controls. `honorAbort` makes it end when the page aborts it, the way a cancelled fetch does.
  function controlledCloud({ honorAbort }) {
    const requests = [];
    const generate = (_parts, _instance, options, request) => {
      if (!options.inCloudParams) return response(valid); // the on-device read before the preview
      return new Promise((resolve, reject) => {
        requests.push({ resolve, reject, signal: request?.signal });
        if (honorAbort) request.signal.addEventListener("abort", () => reject(request.signal.reason));
      });
    };
    return { requests, generate };
  }
  async function startOpinion(app) {
    await openOpinion(app);
    await app.click("second-opinion");
    return app.click("confirm-second-opinion");
  }

  test("a request that ends when aborted: the timeout line, no Model busy, no error line, and it can be tried again at once", async () => {
    const cloud = controlledCloud({ honorAbort: true });
    const app = await mount({ timeoutMs: 20, graceMs: 200, generate: cloud.generate });
    await startOpinion(app);
    assert.equal(status(app), timedOut);
    assert.equal(cloud.requests[0].signal.aborted, true, "the client request was aborted at the deadline");
    assert.equal(cloud.requests[0].signal.reason?.name, "AbortError");
    assert.equal(app.nodes["model-busy"].hidden, true);
    assert.equal(app.nodes["reset-model"].hidden, true);
    assert.equal(app.nodes.error.hidden, true, "our own abort is not shown as an error");
    assert.equal(app.nodes["second-opinion"].disabled, false);
    assert.equal(cloud.requests.length, 1, "a timeout makes no second request");
  });

  test("a request that cannot be cancelled still holds the lock after the grace period, and Reset releases it", async () => {
    const cloud = controlledCloud({ honorAbort: false });
    const app = await mount({ timeoutMs: 20, graceMs: 20, generate: cloud.generate });
    await startOpinion(app);
    assert.equal(status(app), timedOut);
    assert.equal(app.nodes["model-busy"].hidden, false);
    assert.equal(app.nodes["second-opinion"].disabled, true);
    await app.click("reset-model");
    await flush();
    assert.equal(app.nodes["model-busy"].hidden, true);
    assert.equal(status(app), resetLine);
  });

  test("Reset during a request aborts it, makes no new request, and a late completion changes nothing, including typed text", async () => {
    const cloud = controlledCloud({ honorAbort: true });
    const app = await mount({ timeoutMs: 60000, generate: cloud.generate });
    await openOpinion(app);
    await app.click("second-opinion");
    const confirming = app.click("confirm-second-opinion");
    await flush();
    assert.equal(cloud.requests.length, 1, "the request is in flight");
    assert.equal(app.nodes["reset-model"].hidden, false, "Reset is offered while the request runs");
    assert.equal(app.nodes["reset-model"].disabled, false);
    app.type("revision", "C");
    await app.click("reset-model");
    assert.equal(await Promise.race([confirming.then(() => "ended"), sleep(1000).then(() => "still running")]), "ended",
      "Reset ends the request at once, not at its 60 s deadline");
    assert.equal(cloud.requests[0].signal.aborted, true);
    assert.equal(status(app), resetLine);
    assert.equal(app.nodes["second-opinion-result"].hidden, true);
    assert.equal(app.nodes["model-busy"].hidden, true);
    assert.equal(app.nodes["reset-model"].hidden, true);
    assert.equal(app.inputs.revision.value, "C");
    cloud.requests[0].resolve(response(opinion)); // a late answer from the abandoned request
    await sleep(30);
    assert.equal(app.nodes["second-opinion-result"].hidden, true, "a late answer is never applied");
    assert.equal(status(app), resetLine);
    assert.equal(app.inputs.revision.value, "C", "the typed text is untouched");
    assert.equal(cloud.requests.length, 1, "Reset starts no new request");
  });

  test("an unusable cloud answer is final: one request, no retry, a calm failure, nothing shown as a second opinion", async () => {
    let requests = 0;
    const app = await mount({ timeoutMs: 5000, generate: (_parts, _instance, options) => {
      if (!options.inCloudParams) return response(valid);
      requests++;
      return response("not json");
    } });
    await openOpinion(app);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    await sleep(700);
    assert.equal(requests, 1, "no second attempt after the pause the old policy had");
    assert.equal(status(app), "Second opinion failed. The local assessment is still available.");
    assert.equal(app.nodes["second-opinion-result"].hidden, true);
    assert.equal(app.nodes["reset-model"].hidden, true, "nothing is running, so there is nothing to reset");
  });

  test("a good second answer is never fetched after an unusable first one: the first failure is final", async () => {
    let requests = 0;
    const app = await mount({ timeoutMs: 5000, generate: (_parts, _instance, options) => {
      if (!options.inCloudParams) return response(valid);
      return response(++requests === 1 ? "not json" : opinion);
    } });
    await startOpinion(app);
    await sleep(700);
    assert.equal(requests, 1);
    assert.equal(app.nodes["second-opinion-result"].hidden, true);
  });

  test("an old request's late completion cannot clear a newer operation's busy lock", async () => {
    const cloud = controlledCloud({ honorAbort: false });
    const app = await mount({ timeoutMs: 20, graceMs: 20, generate: cloud.generate });
    await startOpinion(app); // operation 1 times out and cannot be cancelled: it holds the lock
    assert.equal(app.nodes["model-busy"].hidden, false);
    await app.click("reset-model"); // the owner abandons it
    await flush();
    assert.equal(app.nodes["model-busy"].hidden, true);
    await app.click("second-opinion");
    await app.click("confirm-second-opinion"); // operation 2 also times out and holds the lock
    assert.equal(cloud.requests.length, 2);
    assert.equal(app.nodes["model-busy"].hidden, false);
    cloud.requests[0].resolve(response(valid)); // operation 1 finally completes
    await sleep(40);
    assert.equal(app.nodes["model-busy"].hidden, false, "the old completion did not release the newer lock");
    assert.equal(app.nodes["second-opinion"].disabled, true);
    cloud.requests[1].resolve(response(valid)); // the current operation completes
    await sleep(40);
    assert.equal(app.nodes["model-busy"].hidden, true, "its own completion does");
  });

  test("a Reset during a request cannot let that request take the lock afterwards", async () => {
    const cloud = controlledCloud({ honorAbort: false }); // ignores the abort, so it could try to hold the lock
    const app = await mount({ timeoutMs: 60000, graceMs: 20, generate: cloud.generate });
    await openOpinion(app);
    await app.click("second-opinion");
    const confirming = app.click("confirm-second-opinion");
    await flush();
    await app.click("reset-model");
    assert.equal(await Promise.race([confirming.then(() => "ended"), sleep(1000).then(() => "still running")]), "ended");
    await sleep(50);
    assert.equal(app.nodes["model-busy"].hidden, true, "a request the owner abandoned does not lock the page");
    assert.equal(app.nodes["second-opinion"].disabled, false);
  });

  test("a call that fails on its own right after the abort still shows its error, once", async () => {
    let fail;
    const app = await mount({ timeoutMs: 20, graceMs: 300, generate: (_parts, _instance, options) => {
      if (!options.inCloudParams) return response(valid);
      return new Promise((_, reject) => { fail = () => reject(Object.assign(new Error("failed by itself"), { name: "OwnError" })); });
    } });
    await openOpinion(app);
    await app.click("second-opinion");
    const confirming = app.click("confirm-second-opinion");
    await sleep(60);
    fail();
    await confirming;
    assert.match(app.nodes.error.textContent, /OwnError: failed by itself/);
    assert.equal(app.nodes["model-busy"].hidden, true);
  });

  test("Nano is unchanged: no signal is passed, the lock appears at once (no grace wait), and Reset works as before", async () => {
    const seen = [];
    const app = await mount({ timeoutMs: 20, graceMs: 5000, generate: (_parts, _instance, options, request) => {
      seen.push(request);
      return options.inCloudParams ? response(valid) : new Promise(() => {});
    } });
    await app.load();
    await app.click("prepare");
    const started = Date.now();
    await app.click("interpret");
    assert.ok(Date.now() - started < 2000, "a Nano timeout does not wait for the cloud grace period");
    assert.equal(app.nodes.status.textContent, TIMEOUT_TEXT);
    assert.equal(app.nodes["model-busy"].hidden, false);
    assert.deepEqual(seen, [undefined], "the on-device call got no options and no signal");
    await app.click("reset-model");
    await flush();
    assert.equal(app.nodes["model-busy"].hidden, true);
  });

  const rejected = () => Object.assign(new Error("App Check verification failed."), { code: "app-check/rejected" });

  test("an attestation rejection never starts a refresh, even a slow one: the run ends at once and nothing waits", async () => {
    let requests = 0;
    let refreshes = 0;
    const app = await mount({
      timeoutMs: 60000,
      refreshAttestation: () => { refreshes++; return new Promise(() => {}); },
      generate: (_parts, _instance, options) => {
        if (!options.inCloudParams) return response(valid);
        requests++;
        throw rejected();
      },
    });
    await openOpinion(app);
    await app.click("second-opinion");
    assert.equal(await Promise.race([app.click("confirm-second-opinion").then(() => "ended"), sleep(1000).then(() => "still waiting")]), "ended");
    assert.equal(refreshes, 0);
    assert.equal(requests, 1);
    assert.equal(status(app), "Second opinion could not verify this device. Your local assessment is still available.");
    assert.equal(app.nodes["reset-model"].hidden, true, "nothing is running");
    assert.equal(app.nodes["second-opinion"].disabled, false);
  });

  test("a failed cloud request is never repeated on its own: a rejection, an unusable answer and a service error each make one request", async () => {
    const failures = [
      () => { throw rejected(); },
      () => response("not json"),
      () => { throw Object.assign(new Error("[500 ] internal"), { code: "fetch-error", customErrorData: { status: 500 } }); },
    ];
    for (const failure of failures) {
      let requests = 0;
      const app = await mount({ timeoutMs: 5000, refreshAttestation: async () => {}, generate: (_parts, _instance, options) => {
        if (!options.inCloudParams) return response(valid);
        requests++;
        return failure();
      } });
      await openOpinion(app);
      await app.click("second-opinion");
      await app.click("confirm-second-opinion");
      await sleep(700);
      assert.equal(requests, 1);
    }
  });

});

describe("the no-model manual form seeded from OCR", () => {
  const word = ([text, line], i) => ({ text, confidence: 99, bbox: { x0: i * 10, y0: line * 10, x1: i * 10 + 8, y1: line * 10 + 5 }, lineIndex: line });
  const label = first => [[first, 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]].map(word);

  test("a noise first word leaves the manufacturer field empty, with the part number and revision filled", async () => {
    for (const noise of ["$5", "Be"]) {
      const app = await mount({ available: () => "unavailable", ocr: async () => label(noise) });
      await app.load();
      assert.equal(app.inputs.manufacturer.value, "", noise);
      assert.equal(app.inputs.partNumber.value, "PSU-0X4F-750");
      assert.equal(app.inputs.revision.value, "C");
      assert.equal(app.nodes["manual-form"].hidden, false);
    }
  });

  test("a plausible first word still prefills the manufacturer", async () => {
    const app = await mount({ available: () => "unavailable", ocr: async () => label("ACME") });
    await app.load();
    assert.equal(app.inputs.manufacturer.value, "ACME");
  });
});

describe("preparing the on-device model on arrival, and the calmer messages", () => {
  test("an available model is prepared by itself on load, with the same prepare call as the button", async () => {
    const app = await mount();
    await flush();
    assert.equal(app.instances(), 1, "the model session was created without a click");
    assert.equal(app.nodes.status.textContent, "Model ready.");
    assert.equal(app.nodes.interpret.disabled, true, "no label loaded yet, so there is nothing to interpret");
  });

  test("a model that is not available is not touched on load", async () => {
    for (const state of ["unavailable", "downloadable", "downloading"]) {
      const app = await mount({ available: () => state });
      await flush();
      assert.equal(app.instances(), 0, state);
    }
  });

  test("while it prepares the page says so, and a failed start-up is a calm sentence with Prepare model as the retry", async () => {
    let release;
    const slow = await mount({ prepare: () => new Promise(resolve => { release = resolve; }) });
    assert.equal(slow.nodes.status.textContent, "Preparing on-device model…");
    release();
    await flush();
    assert.equal(slow.nodes.status.textContent, "Model ready.");

    const broken = await mount({ prepare: () => { throw new Error("boom"); } });
    await flush();
    assert.equal(broken.nodes.status.textContent, "The on-device model could not start. Press Prepare model to try again.");
    assert.equal(broken.nodes.error.hidden, true, "not an error banner: Prepare model is the retry");
  });

  test("the first on-device read gets 15 s, a read after a good one gets the usual default, and a timeout leaves it cold", async () => {
    const app = await mount();
    await app.load();
    await app.click("interpret");
    await flush();
    await app.click("interpret");
    await flush();
    const local = app.operations.filter(operation => operation.mode === "ONLY_ON_DEVICE");
    assert.equal(local[0].timeoutMs, 15_000);
    assert.equal(local[1].timeoutMs, undefined, "warm: resilience.js keeps its own 6 s default");

    const cold = await mount({ generate: () => new Promise(() => {}) });
    await cold.load();
    await cold.click("interpret");
    await flush();
    await sleep(30);
    await cold.click("reset-model");
    await flush();
    await cold.click("interpret");
    await flush();
    const again = cold.operations.filter(operation => operation.mode === "ONLY_ON_DEVICE");
    assert.equal(again.at(-1).timeoutMs, 15_000, "no good read yet: still the cold allowance");
  });

  test("the cloud second opinion makes one attempt of up to 30 s, with no app retry", () => {
    assert.match(capture, /timeoutMs: 30000, perAttempt: true, singleAttempt: true/);
  });

  test("the Item dropdown is not inside a <label> (a label forwards clicks to the hidden native select) and keeps its accessible name", () => {
    const block = html.slice(html.indexOf('id="item-name"') - 400, html.indexOf("</div>", html.indexOf('id="item-picker"')) + 6).replace(/<!--[\s\S]*?-->/g, "");
    assert.doesNotMatch(block, /<label/, "no <label> around the Item control");
    assert.match(html, /<span id="item-name">Item<\/span>/);
    assert.match(html, /<select id="item-picker" aria-label="Item">/, "the dropdown script copies aria-label to its trigger and list");
    assert.match(capture, /ui\["item-name"\]\?\.addEventListener\("click"/, "clicking the text still focuses the trigger");
  });

  test("the busy text and the single action are calm, and a timeout is not shown as a model result", () => {
    assert.match(html, /<button id="reset-model" type="button" hidden>Try again<\/button>/);
    assert.match(html, /The on-device model is still finishing its last read\. Press Try again to start fresh\./);
    assert.doesNotMatch(html, /Model busy/);
  });
});

describe("Reading label… while a sample or file is read", () => {
  const off = app => ["check", "prepare", "interpret", "reset-model", "second-opinion", "confirm-second-opinion", "confirm-observation"]
    .filter(id => !app.nodes[id].disabled);

  test("it shows while any loader is reading, turns the dependent buttons off, and goes away on success", async () => {
    let finish;
    const app = await mount({ ocr: () => new Promise(resolve => { finish = resolve; }) });
    await app.nodes.worn.handlers.click();
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, false);
    assert.deepEqual(off(app), [], "nothing that acts on a finished read is enabled");
    finish(sample);
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, true);
  });

  test("the same for a More samples pick, and it goes away when the read fails", async () => {
    let fail;
    const app = await mount({ ocr: () => new Promise((_, reject) => { fail = reject; }) });
    app.nodes["more-samples"].value = MORE_SAMPLES[0].id;
    await app.nodes["more-samples"].handlers.change();
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, false);
    fail(new Error("OCR failed"));
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, true);
    assert.equal(app.nodes["more-samples"].disabled, false, "another sample can be picked at once");
  });

  test("a newer pick replaces the read in progress, and the line stays until the newer read ends", async () => {
    const finishers = [];
    const app = await mount({ ocr: () => new Promise(resolve => finishers.push(resolve)) });
    await app.nodes.worn.handlers.click();
    await flush();
    await app.nodes.clear.handlers.click();
    await flush();
    finishers[0](sample); // the abandoned read ends: it must not clear the line of the current one
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, false);
    finishers[1](sample);
    await flush();
    assert.equal(app.nodes["reading-state"].hidden, true);
  });
});

describe("the item picker during refreshes", () => {
  test("a refresh with the same items leaves the picker's options alone, so an open list is never rebuilt", async () => {
    const app = await mount();
    await flush();
    const before = app.nodes["item-picker"].children;
    assert.ok(before.length > 1);
    app.nodes["item-picker"].value = "item-1";
    await app.refresh();
    await flush();
    await app.refresh();
    await flush();
    assert.equal(app.nodes["item-picker"].children, before, "same option objects: nothing was replaced");
    assert.equal(app.nodes["item-picker"].value, "item-1", "the choice survives the refreshes");
  });
});

describe("the second-opinion dialog", () => {
  const dialogHtml = html.slice(html.indexOf('<dialog id="second-opinion-dialog"'), html.indexOf("</dialog>"));

  test("the button is always in the Catalog match card: off with a short reason until there is an assessment, then on", async () => {
    const app = await mount();
    assert.equal(app.nodes["second-opinion"].hidden, false);
    assert.equal(app.nodes["second-opinion"].disabled, true);
    assert.equal(app.nodes["second-opinion-reason"].textContent, "Read a label first.");
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    assert.equal(app.nodes["second-opinion"].disabled, false);
    assert.equal(app.nodes["second-opinion-reason"].textContent, "");
  });

  test("offline the button is off and says why", async () => {
    const app = await mount({ online: false });
    await openOpinionWith(app);
    assert.equal(app.nodes["second-opinion"].disabled, true);
    assert.match(app.nodes["second-opinion-reason"].textContent, /offline/i);
  });

  async function openOpinionWith(app) {
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
  }

  test("three steps: what would be shared, progress while it runs, then the result in the dialog and in the Catalog match card", async () => {
    let release;
    const app = await mount({ timeoutMs: 2000, generate(_parts, _i, options) {
      if (!options.inCloudParams) return response(valid);
      return new Promise(resolve => { release = resolve; });
    } });
    const fromCloud = text => ({ response: { text: () => text, inferenceSource: "in_cloud" } });
    await openOpinionWith(app);
    await app.click("second-opinion");
    assert.equal(app.nodes["second-opinion-dialog"].open, true);
    assert.equal(app.nodes["so-step-share"].hidden, false);
    assert.equal(app.nodes["so-step-progress"].hidden, true);
    assert.ok(app.nodes["share-preview-tokens"].children.length > 0, "the redacted token list is in the dialog");
    assert.equal(app.nodes["share-preview-removed"].hidden, false);
    const sending = app.click("confirm-second-opinion");
    await flush();
    assert.equal(app.nodes["so-step-share"].hidden, true);
    assert.equal(app.nodes["so-step-progress"].hidden, false, "progress while the request runs");
    release(fromCloud(opinion));
    await sending;
    assert.equal(app.nodes["so-step-result"].hidden, false);
    assert.equal(app.nodes["so-step-progress"].hidden, true);
    assert.equal(app.nodes["so-result-engine"].textContent, app.nodes["second-opinion-engine"].textContent);
    assert.match(app.nodes["so-result-engine"].textContent, /^Read in cloud \(redacted\)/);
    assert.equal(app.nodes["so-result-heading"].textContent, app.nodes["second-opinion-heading"].textContent);
    assert.equal(app.nodes["so-result-cloud"].textContent, app.nodes["second-opinion-cloud"].textContent, "the same result in both places");
    assert.equal(app.nodes["second-opinion-result"].hidden, false, "and it stays in the Catalog match card after the dialog closes");
    assert.equal(app.nodes["so-retry"].hidden, true);
    await app.click("so-close");
    assert.equal(app.nodes["second-opinion-dialog"].open, false);
    assert.equal(app.nodes["second-opinion-result"].hidden, false);
  });

  test("a failure is calm, keeps the local assessment, and Try again sends the same approved payload once more", async () => {
    let calls = 0;
    const app = await mount({ timeoutMs: 2000, generate(_parts, _i, options) {
      if (!options.inCloudParams) return response(valid);
      calls += 1;
      if (calls === 1) throw new Error("fetch failed");
      return { response: { text: () => opinion, inferenceSource: "in_cloud" } };
    } });
    await openOpinionWith(app);
    const local = app.nodes.match.textContent;
    await app.click("second-opinion");
    await app.click("confirm-second-opinion");
    assert.equal(app.nodes["so-step-result"].hidden, false);
    assert.match(app.nodes["so-result-message"].textContent, /Second opinion failed\. The local assessment is still available\. Press Try again/);
    assert.equal(app.nodes["so-retry"].hidden, false);
    assert.equal(app.nodes.match.textContent, local, "the local assessment is untouched");
    await app.click("so-retry");
    assert.equal(calls, 2);
    assert.equal(app.nodes["so-retry"].hidden, true, "the retry worked");
    assert.equal(app.nodes["so-result-engine"].hidden, false);
  });

  test("Cancel while it runs (and Escape, the dialog's cancel event) stops the request and offers Try again", async () => {
    for (const how of ["button", "escape"]) {
      const app = await mount({ timeoutMs: 60000, generate: (_p, _i, options) => (options.inCloudParams ? new Promise(() => {}) : response(valid)) });
      await openOpinionWith(app);
      await app.click("second-opinion");
      app.click("confirm-second-opinion");
      await flush();
      assert.equal(app.nodes["so-step-progress"].hidden, false, how);
      assert.equal(app.nodes["so-cancel-run"].disabled, false, how);
      if (how === "button") {
        await app.click("so-cancel-run");
        assert.equal(app.nodes["so-step-result"].hidden, false);
        assert.equal(app.nodes["so-retry"].hidden, false);
        assert.match(app.nodes["so-result-message"].textContent, /Your local assessment is still available/);
      } else {
        app.nodes["second-opinion-dialog"].handlers.cancel();
        await sleep(60);
        assert.equal(app.nodes["second-opinion"].disabled, false, "nothing is left running");
      }
    }
  });

  test("a new label closes the dialog and clears what would be shared", async () => {
    const app = await mount();
    await openOpinionWith(app);
    await app.click("second-opinion");
    assert.equal(app.nodes["second-opinion-dialog"].open, true);
    await app.load();
    assert.equal(app.nodes["second-opinion-dialog"].open, false);
    assert.equal(app.nodes["share-preview-tokens"].children.length, 0);
  });

  test("the markup: an accessible modal that holds the preview and the consent words; the old controls are gone", () => {
    assert.match(dialogHtml, /<dialog id="second-opinion-dialog" class="so-dialog" aria-labelledby="so-title">/);
    assert.match(dialogHtml, /<h2 id="so-title">/);
    for (const id of ["share-preview-tokens", "share-preview-removed", "share-preview-crop", "confirm-second-opinion", "cancel-second-opinion", "so-retry"]) {
      assert.ok(dialogHtml.includes(`id="${id}"`), id);
    }
    assert.match(dialogHtml, /numbered text tokens/);
    assert.match(dialogHtml, /not sent/);
    assert.match(dialogHtml, /Nothing is sent until you press Send/);
    assert.doesNotMatch(html, /<details id="share-preview"/);
    assert.doesNotMatch(html, /Get cloud second opinion|Preview what would be shared/);
    assert.match(html, /<button id="second-opinion" type="button" aria-haspopup="dialog" disabled>Ask for a second opinion<\/button>/);
    assert.ok(html.indexOf('id="second-opinion"') > html.indexOf('id="catalog-read-heading"'), "the button is in the Catalog match card");
    assert.ok(html.indexOf('id="second-opinion"') < html.indexOf('id="confirm-heading"'), "and before the Save card");
  });
});

describe("prepare, interpret and reset do not race", () => {
  function slowPrepare() {
    const control = { calls: 0 };
    control.prepare = () => { control.calls += 1; return new Promise((resolve, reject) => { control.release = resolve; control.fail = reject; }); };
    return control;
  }

  test("Interpret pressed while the automatic prepare runs waits for that same prepare, and says so", async () => {
    const slow = slowPrepare();
    const app = await mount({ prepare: slow.prepare });
    assert.equal(app.nodes.status.textContent, "Preparing on-device model…");
    await app.load();
    assert.equal(app.nodes.interpret.disabled, false, "not locked out while the model starts");
    assert.equal(app.nodes.prepare.disabled, true, "and Prepare cannot start a second one");
    const interpreting = app.click("interpret");
    await flush();
    assert.equal(app.nodes.status.textContent, "Preparing on-device model…");
    assert.equal(slow.calls, 1, "one prepare");
    slow.release();
    await interpreting;
    await flush();
    assert.equal(slow.calls, 1, "still one prepare, and one model session");
    assert.equal(app.instances(), 1);
    assert.equal(app.operations.length, 1, "the read ran after it");
    assert.match(app.nodes.status.textContent, /^Proposal validated/);
  });

  test("the Prepare button pressed during the warm-up shares the in-flight prepare", async () => {
    const slow = slowPrepare();
    const app = await mount({ prepare: slow.prepare });
    const pressed = app.click("prepare");
    await flush();
    assert.equal(slow.calls, 1);
    slow.release();
    await pressed;
    await flush();
    assert.equal(slow.calls, 1);
    assert.equal(app.nodes.status.textContent, "Model ready.");
  });

  test("a prepare that fails while Interpret waits ends in the manual form, with a plain line, and a later press can try again", async () => {
    const slow = slowPrepare();
    const app = await mount({ prepare: slow.prepare });
    await app.load();
    const interpreting = app.click("interpret");
    await flush();
    slow.fail(new Error("no session"));
    await interpreting;
    await flush();
    assert.equal(app.nodes["manual-form"].hidden, false);
    assert.equal(app.nodes.status.textContent, "Enter fields manually while the model is unavailable.");
    assert.equal(app.nodes.prepare.disabled, false, "Prepare model is the retry");
  });

  test("Reset during the warm-up does nothing (there is no busy lock yet) and starts no second prepare", async () => {
    const slow = slowPrepare();
    const app = await mount({ prepare: slow.prepare });
    await app.click("reset-model");
    await flush();
    assert.equal(slow.calls, 1);
    slow.release();
    await flush();
    assert.equal(app.nodes.status.textContent, "Model ready.");
  });

  test("debug diagnostics: timings and state names only, never label text; absent without debug", async () => {
    const app = await mount({ search: "?debug=1" });
    await app.load();
    await app.click("interpret");
    await flush();
    const log = app.nodes["diagnostics-log"].textContent;
    assert.equal(app.nodes.diagnostics.hidden, false);
    for (const event of ["availability", "prepare start", "prepare ok", "read start", "read end"]) assert.ok(log.includes(event), event);
    assert.match(log, /"cold":true/);
    assert.match(log, /"state":"proposed"/);
    assert.doesNotMatch(log, /ACME|PSU|0X4F|SYN4471920|P\/N|REV/, "no label text");
    const quiet = await mount();
    await quiet.load();
    await quiet.click("interpret");
    assert.equal(quiet.nodes["diagnostics-log"].textContent, "");
    assert.equal(quiet.nodes.diagnostics.hidden, true);
  });
});

describe("leaving the page and coming back from the back/forward cache", () => {
  test("pagehide stops the page's runtime once; a page restored from the cache starts again from scratch", async () => {
    const app = await mount();
    app.windowHandlers.pagehide();
    assert.equal(app.disposals(), 1);
    app.windowHandlers.pageshow({ persisted: false });
    assert.equal(app.reloads(), 0, "a normal load is not reloaded");
    app.windowHandlers.pageshow({ persisted: true });
    assert.equal(app.reloads(), 1, "a restored (stopped) page reloads itself");
  });
});

describe("one silent retry after a cold-start timeout", () => {
  function cold(options = {}) {
    const requests = [];
    return { requests, mounted: mount({ generate: () => new Promise((resolve, reject) => requests.push({ resolve, reject })), ...options }) };
  }
  async function firstRead(app) {
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await flush();
  }

  test("the stuck call finishes by itself: the page retries once, says so, and shows the retry's real answer", async () => {
    const { requests, mounted } = cold();
    const app = await mounted;
    await firstRead(app);
    assert.equal(app.nodes.status.textContent, TIMEOUT_TEXT, "the timeout is shown as a timeout, with Try again while it exists");
    assert.equal(app.nodes["reset-model"].hidden, false);
    requests[0].resolve(response(valid));
    await flush();
    await flush();
    assert.equal(requests.length, 2, "one more request");
    assert.equal(app.nodes.status.textContent, "Model is warming up, retrying once…");
    requests[1].resolve(response(valid));
    await flush();
    assert.match(app.nodes.status.textContent, /^Proposal validated/);
    assert.equal(app.nodes["manual-form"].hidden, true, "a real model result replaced the pre-filled form");
  });

  test("a retry that times out again is shown as a timeout and is not retried again", async () => {
    const { requests, mounted } = cold();
    const app = await mounted;
    await firstRead(app);
    requests[0].resolve(response(valid));
    await flush();
    await flush();
    assert.equal(requests.length, 2);
    await sleep(30); // the retry's own deadline passes
    assert.match(app.nodes.status.textContent, /still starting up/);
    assert.equal(app.nodes["manual-form"].hidden, false);
    requests[1].resolve(response(valid));
    await sleep(30);
    assert.equal(requests.length, 2, "never a third request");
  });

  test("no retry when the draft was touched, when the stuck call failed, or when the model was already warm", async () => {
    const touched = cold();
    const a = await touched.mounted;
    await firstRead(a);
    a.type("revision", "D");
    touched.requests[0].resolve(response(valid));
    await sleep(20);
    assert.equal(touched.requests.length, 1, "typed text is never raced");
    assert.equal(a.inputs.revision.value, "D");

    const failed = cold();
    const b = await failed.mounted;
    await firstRead(b);
    failed.requests[0].reject(new Error("model crashed"));
    await sleep(20);
    assert.equal(failed.requests.length, 1);
    assert.equal(b.nodes["manual-form"].hidden, false);

    const requests = [];
    const warm = await mount({ generate: () => (requests.length === 0 ? (requests.push({}), response(valid)) : new Promise(resolve => requests.push({ resolve }))) });
    await warm.load();
    await warm.click("prepare");
    await warm.click("interpret"); // a good first read: warm
    await warm.click("interpret"); // the second read times out
    await flush();
    requests[1].resolve(response(valid));
    await sleep(20);
    assert.equal(requests.length, 2, "a warm model's timeout is not retried");
  });

  test("the retry stays inside the on-device route: no cloud wrapper, no second-opinion call", async () => {
    const { requests, mounted } = cold();
    const app = await mounted;
    await firstRead(app);
    requests[0].resolve(response(valid));
    await flush();
    await flush();
    assert.ok(app.operations.every(operation => operation.mode === "ONLY_ON_DEVICE"));
  });
});

describe("messages only name controls that exist in that state", () => {
  const LABELS = { "Try again": ["reset-model", "so-retry"], "Prepare model": ["prepare"], "Interpret tokens": ["interpret"], "Check readiness": ["check"] };
  const SAID = ["status", "model-reason", "model-busy", "so-result-message", "confirm-status", "error"];
  const startsVisible = id => !new RegExp(`<[^>]*id="${id}"[^>]*\\shidden`).test(html);
  const present = (app, id) => (startsVisible(id) ? true : app.nodes[id].hidden === false) && !app.nodes[id].disabled;
  function check(app, where) {
    for (const id of SAID) {
      const text = app.nodes[id]?.textContent ?? "";
      if (!text || (id === "model-busy" && app.nodes[id].hidden !== false) || (id === "so-result-message" && app.nodes["so-step-result"].hidden !== false)) continue;
      for (const [label, ids] of Object.entries(LABELS)) {
        if (!text.includes(label)) continue;
        assert.ok(ids.some(control => present(app, control)), `${where}: "${text.slice(0, 90)}" names "${label}" but no such button is available`);
      }
    }
  }

  test("in every model state the page can be in", async () => {
    for (const [name, options] of [
      ["available", {}],
      ["unavailable", { available: () => "unavailable" }],
      ["downloadable", { available: () => "downloadable" }],
      ["downloading", { available: () => "downloading" }],
      ["warm-up fails", { prepare: () => { throw new Error("boom"); } }],
    ]) {
      const app = await mount(options);
      await flush();
      check(app, `${name} on load`);
      await app.load();
      check(app, `${name} with a label`);
      await app.click("interpret");
      await flush();
      check(app, `${name} after Interpret`);
    }
  });

  test("after a timeout: with the lock the line names Try again; once the lock is gone it names Interpret tokens", async () => {
    const requests = [];
    const app = await mount({ generate: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) });
    await app.load();
    await app.click("prepare");
    await app.click("interpret");
    await flush();
    check(app, "timeout with the lock");
    requests[0].reject(new Error("stopped")); // it ends in failure: no retry, so we can look at the released state
    await sleep(20);
    assert.equal(app.nodes["reset-model"].hidden, true, "the Try again button is gone");
    assert.equal(app.nodes.status.textContent, TIMEOUT_NO_BUTTON_TEXT);
    check(app, "timeout after the lock");
  });

  test("source strings: every control a message names is a button in the page", () => {
    const source = readFileSync(new URL("./capture.js", import.meta.url), "utf8");
    const quoted = [...source.matchAll(/"([^"\n]{12,})"/g)].map(match => match[1]);
    const named = quoted.flatMap(text => Object.keys(LABELS).filter(label => text.includes(label)).map(label => [label, text]));
    for (const [label] of named) assert.ok(html.includes(`>${label}</button>`), `"${label}" has no button in capture.html`);
    assert.ok(named.length >= 4, "the scan found the messages");
  });
});

describe("Open in Review follows the save", () => {
  test("before a save the link is the plain review page; after a save it names the item and the observation just saved", async () => {
    const app = await mount();
    assert.equal(app.nodes["open-review"].attrs.href, undefined, "the page's own href is untouched");
    await app.load();
    app.type("manufacturer", "ACME");
    app.type("partNumber", "PSU-0X4F-750");
    app.type("revision", "B");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await flush();
    assert.equal(app.enqueued.length, 1);
    assert.equal(app.nodes["open-review"].attrs.href, reviewLink("item-1", app.enqueued[0].opId));
    assert.match(app.nodes["open-review"].attrs.href, /^\/review\.html\?item=item-1&op=[A-Za-z0-9_-]+$/);
  });

  test("a save that fails leaves the link alone", async () => {
    const app = await mount({ enqueueFails: new Error("disk full") });
    await app.load();
    app.type("manufacturer", "ACME");
    app.nodes["item-picker"].value = "item-1";
    await app.click("confirm-observation");
    await flush();
    assert.equal(app.nodes["open-review"].attrs.href, undefined);
  });
});

// ---- on-device model state is not OCR state; provenance is exact; a second opinion never depends on Nano ----------------------------
describe("Nano unavailable: OCR, provenance and the cloud second opinion", () => {
  const cloudReply = raw => ({ response: { text: () => raw, inferenceSource: "in_cloud" } });

  for (const [label, options, reason] of [
    ["the browser has no on-device AI API at all (a phone)", { noApi: true }, /does not offer Chrome's on-device AI/],
    ["the API says unavailable for this device", { available: () => "unavailable" }, /unavailable on this device/],
  ]) {
    test(`${label}: OCR still runs, the state is explained, and nothing is called manual`, async () => {
      const app = await mount(options);
      await app.load();
      assert.equal(app.nodes.availability.textContent, "Unavailable");
      assert.equal(app.nodes.prepare.disabled, true, "no button for an unsupported capability");
      assert.equal(app.nodes.interpret.disabled, true);
      const said = app.nodes["model-reason"].textContent;
      assert.match(said, reason);
      assert.doesNotMatch(said, /Check readiness first/, "readiness HAS been checked: that line would contradict Unavailable");
      assert.match(said, /OCR and manual entry still work/);
      assert.match(app.nodes.status.textContent, /OCR read 5 tokens|OCR read \d+ tokens/, "OCR ran on its own");
      assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL);
      assert.notEqual(app.nodes.route.textContent, "Entered manually");
      assert.equal(app.nodes["second-opinion"].disabled, false, "a cloud second opinion does not need a Nano interpretation");
    });
  }

  test("only a real input in the form makes the provenance 'Entered manually'", async () => {
    const app = await mount({ available: () => "unavailable" });
    await app.load();
    assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL);
    app.type("revision", "C");
    assert.equal(app.nodes.route.textContent, "Entered manually");
    await app.load(); // a new label starts again from OCR
    assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL);
  });

  test("a draft restored from storage is labeled as restored, not as typed", async () => {
    const app = await mount({ savedDraft: { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" } });
    await flush();
    assert.equal(app.nodes.route.textContent, RESTORED_LABEL);
  });

  test("states that can be used keep their buttons: downloadable and available allow Prepare, checking and offline do not, each with its own reason", async () => {
    const downloadable = await mount({ available: () => "downloadable" });
    await downloadable.load();
    assert.equal(downloadable.nodes.availability.textContent, "Downloadable");
    assert.equal(downloadable.nodes.prepare.disabled, false);
    assert.equal(downloadable.nodes["model-reason"].textContent, "Prepare the model first.", "the Interpret line only; nothing says the model is unavailable");
    const offline = await mount({ available: () => "downloadable", online: false });
    await offline.load();
    assert.equal(offline.nodes.prepare.disabled, true);
    assert.match(offline.nodes["model-reason"].textContent, /offline, so the on-device model cannot be downloaded/);
  });

  test("with Nano unavailable the cloud second opinion works after consent, and its answer is shown as a cloud answer", async () => {
    const sent = [];
    const app = await mount({ available: () => "unavailable", generate: (parts, _i, options) => { sent.push({ parts, cloud: Boolean(options.inCloudParams) }); return cloudReply(valid); } });
    await app.load();
    await app.preview();
    assert.equal(sent.length, 0, "opening the dialog sends nothing");
    await app.click("confirm-second-opinion");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].cloud, true);
    assert.doesNotMatch(JSON.stringify(sent[0].parts), /SYN4471920/, "no serial leaves the device");
    assert.match(app.nodes["second-opinion-engine"].textContent, /Read in cloud \(redacted\) \(source: in_cloud\)/);
  });

  test("an answer the SDK produced on the device after the cloud call failed is NOT shown as a second opinion", async () => {
    const app = await mount({ available: () => "unavailable", generate: () => response(valid) }); // response() carries source on_device
    await app.load();
    await app.preview();
    await app.click("confirm-second-opinion");
    assert.equal(app.nodes["second-opinion-result"].hidden, true, "no cloud result block");
    assert.match(app.nodes.status.textContent, /The cloud request did not work, so there is no second opinion/);
    assert.doesNotMatch(app.nodes["so-result-message"].textContent, /cloud model agrees/);
    assert.equal(app.nodes["so-retry"].hidden, true, "no Try again: a fallback means the cloud call failed, and repeating it at once does not help");
    assert.match(app.nodes["so-result-message"].textContent, /usage limit was reached or the service had a problem.*try again later/);
    assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL, "the local assessment is untouched");
  });

  test("cloud HTTP failures are named with their status and an accurate next step: 429 is a usage limit, 5xx a service problem; no Try again, no invented reset time", async () => {
    for (const [status, heading, message] of [
      [429, /usage limit was reached/, /usage limit was reached \(HTTP 429\).*Trying again straight away will not help.*later/],
      [503, /service had a problem/, /service had a problem \(HTTP 503\).*in a little while/],
      [400, /refused the request/, /refused the request \(HTTP 400\)/],
    ]) {
      const app = await mount({ available: () => "unavailable", generate: () => { throw Object.assign(new Error("Error fetching: [" + status + " ] x"), { code: "fetch-error", customErrorData: { status } }); } });
      await app.load();
      await app.preview();
      await app.click("confirm-second-opinion");
      assert.match(app.nodes["so-result-heading"].textContent, heading, String(status));
      assert.match(app.nodes["so-result-message"].textContent, message, String(status));
      assert.equal(app.nodes["so-retry"].hidden, true, "no Try again after a limit or service error: " + status);
      assert.doesNotMatch(app.nodes["so-result-message"].textContent, /\b(midnight|hours?|minutes?|tomorrow|reset[s]? at)\b/i, "no invented reset time");
      assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL, "the local assessment is untouched: " + status);
    }
  });

  test("with no on-device model the Nano-only steps are not shown, the route note says what happens instead, and the model-output block is absent", async () => {
    for (const options of [{ noApi: true }, { available: () => "unavailable" }]) {
      const app = await mount(options);
      await app.load();
      assert.equal(app.nodes.prepare.hidden, true);
      assert.equal(app.nodes.interpret.hidden, true);
      assert.match(app.nodes["route-note"].textContent, /On-device AI is not available in this browser.*OCR.*cloud model for a second opinion/);
      assert.doesNotMatch(app.nodes["route-note"].textContent, /on this device first/);
      assert.equal(app.nodes["proposal-details"].hidden, true, "no model ran, so no 'On-device model output' block is offered");
    }
    for (const available of ["available", "downloadable", "downloading"]) {
      const app = await mount({ available: () => available });
      await app.load();
      assert.equal(app.nodes.prepare.hidden, false, available + ": Prepare stays");
      assert.equal(app.nodes.interpret.hidden, false, available + ": Interpret stays");
      assert.match(app.nodes["route-note"].textContent, /on this device first/);
    }
  });
});

// ---- the debug diagnostics: passive outside ?debug=1, cancellable during the attestation check, phases timed apart ------------------------
describe("cloud diagnostics (?debug=1) and their limits", () => {
  const cloudReply = raw => ({ response: { text: () => raw, inferenceSource: "in_cloud" } });
  const secondOpinion = async app => { await app.load(); await app.preview(); return app.click("confirm-second-opinion"); };

  test("outside ?debug=1 nothing is observed, no attestation check runs, and the diagnostics panel stays empty and hidden", async () => {
    let observed = 0;
    let probed = 0;
    const app = await mount({ available: () => "unavailable", generate: () => cloudReply(valid), observe: () => { observed++; }, probeAttestation: async () => { probed++; return { ok: true, ms: 1 }; } });
    await secondOpinion(app);
    assert.equal(observed, 0, "fetch is not wrapped");
    assert.equal(probed, 0, "no extra token request before the call");
    assert.equal(app.nodes["diagnostics-log"].textContent, "");
    assert.equal(app.nodes.diagnostics.hidden, true);
    assert.match(app.nodes["second-opinion-engine"].textContent, /in_cloud/, "the real call still ran");
  });

  test("with ?debug=1 the fetch observer is installed once and the attestation check is logged by operation, apart from generation and total", async () => {
    let observed = 0;
    const app = await mount({ search: "?debug=1", available: () => "unavailable", generate: () => cloudReply(valid), observe: () => { observed++; }, probeAttestation: async () => ({ ok: true, ms: 12 }) });
    await secondOpinion(app);
    assert.equal(observed, 1);
    const log = app.nodes["diagnostics-log"].textContent;
    assert.match(log, /cloud: attestation \{"op":\d+,"ok":true,"ms":12\}/);
    const end = log.split("\n").filter(line => line.includes('"kind":"cloudFirst"') && line.includes("read end")).at(-1);
    const phases = JSON.parse(/"phaseMs":(\{[^}]*\})/.exec(end)[1]);
    assert.deepEqual(Object.keys(phases), ["probe", "generation", "total"]);
    assert.ok(phases.total >= phases.generation, "the total contains the generation time");
    assert.doesNotMatch(log, /token":|X-Firebase|SECRET/i, "no token or header text in the log");
  });

  test("a check that throws is logged and the call still goes ahead", async () => {
    const app = await mount({ search: "?debug=1", available: () => "unavailable", generate: () => cloudReply(valid), probeAttestation: async () => { throw Object.assign(new Error("secret detail"), { code: "app-check/boom" }); } });
    await secondOpinion(app);
    assert.match(app.nodes["diagnostics-log"].textContent, /cloud: attestation \{"op":\d+,"ok":false,"name":"Error","code":"app-check\/boom"\}/);
    assert.doesNotMatch(app.nodes["diagnostics-log"].textContent, /secret detail/);
    assert.match(app.nodes["second-opinion-engine"].textContent, /in_cloud/);
  });

  test("Cancel during the attestation check ends the run at once, starts no generation, and a late check result is only a stale log line", async () => {
    let releaseProbe;
    let generated = 0;
    const app = await mount({ search: "?debug=1", available: () => "unavailable", generate: () => { generated++; return cloudReply(valid); },
      probeAttestation: () => new Promise(resolve => { releaseProbe = () => resolve({ ok: true, ms: 9999 }); }) });
    await app.load();
    await app.preview();
    const sending = app.click("confirm-second-opinion");
    await flush();
    assert.equal(app.nodes["so-cancel-run"].disabled, false, "Cancel is available while the check runs");
    await app.click("so-cancel-run");
    await sending; // the run ended without waiting for the check
    assert.equal(generated, 0, "cancelled during the check: no generation attempt");
    assert.equal(app.nodes["so-retry"].hidden, false, "Try again is available");
    const statusAfterCancel = app.nodes.status.textContent;
    releaseProbe();
    await flush();
    const log = app.nodes["diagnostics-log"].textContent;
    assert.match(log, /attestation check abandoned \(cancelled\)/);
    assert.match(log, /attestation finished late \(stale, ignored\) \{"op":\d+,"stale":true,"ok":true/);
    assert.equal(generated, 0, "a late check never starts a generation");
    assert.equal(app.nodes.status.textContent, statusAfterCancel, "a stale check changes nothing on the page");
  });

  test("a newer operation is not touched by an older run's late check result", async () => {
    const releases = [];
    let generated = 0;
    const app = await mount({ search: "?debug=1", available: () => "unavailable", generate: () => { generated++; return cloudReply(valid); },
      probeAttestation: () => new Promise(resolve => { releases.push(() => resolve({ ok: true, ms: 5 })); }) });
    await app.load();
    await app.preview();
    const first = app.click("confirm-second-opinion");
    await flush();
    await app.click("so-cancel-run");
    await first;
    // a second, newer run (not awaited: it waits for its own check)
    const second = app.click("so-retry");
    await flush();
    releases[1]();           // the newer run's check finishes, and it generates
    await second;
    releases[0]();           // the OLDER run's check finishes later
    await flush();
    assert.equal(generated, 1, "exactly one generation: the newer run's");
    const log = app.nodes["diagnostics-log"].textContent;
    const ops = [...log.matchAll(/cloud: attestation \{"op":(\d+),"ok"/g)].map(match => Number(match[1]));
    const stale = [...log.matchAll(/finished late \(stale, ignored\) \{"op":(\d+)/g)].map(match => Number(match[1]));
    assert.equal(ops.length, 1, "only the newer run's check counts as its check");
    assert.equal(stale.length, 1);
    assert.notEqual(ops[0], stale[0], "the stale line carries the older operation's id");
    assert.match(app.nodes["second-opinion-engine"].textContent, /in_cloud/, "the newer run's answer is shown");
  });
});

// ---- fields can be corrected or entered after ANY reading outcome ------------------------------------------------------------------------
describe("the manual editor after any interpretation outcome", () => {
  const emptyProposal = '{"manufacturer":[],"partNumber":[],"revision":[]}';
  const interpretOnce = async app => { await app.load(); await app.click("prepare"); await app.click("interpret"); };
  const chooseItemAndConfirm = async app => {
    app.nodes["item-picker"].value = "item-1";
    await app.nodes["item-picker"].handlers.change();
    await app.click("confirm-observation");
    await flush();
  };

  // the recorded package label: OCR read only background fragments
  const noise = ["$5", "l", "2", "LN", "|", "Fre", "Wo", "nN", "oon", "oh"].map((text, index) => ({ text, confidence: 99, bbox: { x0: index * 5, x1: index * 5 + 4, y0: 0, y1: 5 } }));

  test("a validated proposal with every field unreadable still offers the editor, and opening it labels nothing 'Entered manually'", async () => {
    const app = await mount({ generate: () => response(emptyProposal), ocr: async () => noise });
    await interpretOnce(app);
    assert.equal(app.nodes["manual-form"].hidden, true, "the form is hidden after a validated proposal, as before");
    assert.equal(app.nodes["edit-fields"].hidden, false, "but there is a way to open it");
    const chip = app.nodes.route.textContent;
    assert.equal(chip, "Read on device (source: on_device)");
    await app.click("edit-fields");
    assert.equal(app.nodes["manual-form"].hidden, false);
    assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["", "", ""], "an all-unreadable proposal opens an empty form (nothing invented)");
    assert.equal(app.nodes.route.textContent, chip, "opening the editor does not relabel the reading");
    assert.notEqual(app.nodes.route.textContent, "Entered manually");
    assert.equal(app.nodes["edit-fields"].hidden, true, "no second button once the form is open");
    assert.equal(app.nodes.proposal.textContent, emptyProposal, "the model's original (empty) result stays visible");
    assert.equal(app.enqueued.length, 0, "nothing was saved by opening it");
  });

  test("an empty model proposal on a label OCR can read: the editor opens with the values on screen (from OCR), the reading label unchanged", async () => {
    const app = await mount({ generate: () => response(emptyProposal) });
    await interpretOnce(app);
    const chip = app.nodes.route.textContent;
    await app.click("edit-fields");
    assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["ACME", "PSU-0X4F-750", "B"], "the OCR values shown for the fields the model left empty");
    assert.equal(app.nodes.route.textContent, chip, "opening the editor does not relabel the reading");
    assert.equal(app.nodes.proposal.textContent, emptyProposal);
  });

  test("entering the fields after a validated-empty proposal follows the existing manual-entry rules, then Confirm saves them as manual", async () => {
    const app = await mount({ generate: () => response(emptyProposal), ocr: async () => noise });
    await interpretOnce(app);
    await app.click("edit-fields");
    app.type("manufacturer", "ACME");
    app.type("partNumber", "PSU-0X4F-750");
    app.type("revision", "C");
    assert.equal(app.nodes.route.textContent, "Entered manually", "an actual edit is what makes it manual");
    assert.equal(app.nodes.match.textContent, "Proposed match: ACME PSU-0X4F-750 Rev C", "the catalog matcher runs on the edited values");
    assert.equal(app.nodes.status.textContent, "Manual fields updated.");
    assert.equal(app.nodes.proposal.textContent, emptyProposal, "the model's original result is still shown after editing");
    assert.equal(app.nodes["confirm-observation"].disabled, true, "still needs an item and an explicit press");
    await chooseItemAndConfirm(app);
    assert.equal(app.enqueued.length, 1);
    const { observation } = app.enqueued[0];
    assert.equal(observation.engine, "manual");
    assert.deepEqual([observation.manufacturer, observation.partNumber, observation.revision], ["ACME", "PSU-0X4F-750", "C"]);
    assert.deepEqual(observation.tokenRefs, [], "no model token references for typed values");
  });

  test("editing an existing proposal: the editor opens filled with the model's values, which stay labeled as the model's until a real edit", async () => {
    const app = await mount();
    await interpretOnce(app);
    const before = { chip: app.nodes.route.textContent, match: app.nodes.match.textContent, raw: app.nodes.proposal.textContent };
    assert.equal(before.chip, "Read on device (source: on_device)");
    await app.click("edit-fields");
    assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["ACME", "PSU-0X4F-750", "B"]);
    assert.equal(app.nodes.route.textContent, before.chip, "still the model's reading");
    assert.equal(app.nodes.match.textContent, before.match, "the catalog verdict is unchanged by opening it");
    app.type("revision", "C");
    assert.equal(app.nodes.route.textContent, "Entered manually");
    assert.equal(app.nodes.match.textContent, "Proposed match: ACME PSU-0X4F-750 Rev C");
    assert.equal(app.inputs.manufacturer.value, "ACME", "the other fields keep the model's values");
    assert.equal(app.nodes.proposal.textContent, before.raw, "the model's original reply is kept");
  });

  test("a typed correction never carries the model's token references or its on_device engine into the saved observation", async () => {
    const app = await mount();
    await interpretOnce(app);
    await app.click("edit-fields");
    app.type("revision", "C");
    await chooseItemAndConfirm(app);
    const { observation } = app.enqueued[0];
    assert.equal(observation.engine, "manual");
    assert.equal(observation.revision, "C");
    assert.deepEqual(observation.tokenRefs, []);
  });

  test("opening the editor sends nothing to a model and changes no assessment; the cloud second opinion stays a separate, consented step", async () => {
    let cloudRequests = 0;
    const app = await mount({ generate: (_parts, _instance, options) => { if (options.inCloudParams) cloudRequests++; return response(valid); } });
    await interpretOnce(app);
    await app.click("edit-fields");
    assert.equal(cloudRequests, 0);
    await app.preview();
    assert.equal(cloudRequests, 0, "the dialog only previews; nothing is sent until Send");
    assert.equal(app.nodes["second-opinion"].disabled, false, "the second opinion is still available alongside the editor");
  });

  test("the button follows the label and the form: absent before a label, offered once one is read (even before any interpretation), absent while reading and when the form is already open", async () => {
    const app = await mount();
    assert.equal(app.nodes["edit-fields"].hidden, true, "no label yet");
    await app.load();
    assert.equal(app.nodes["edit-fields"].hidden, false, "label read, no interpretation yet");
    const unavailable = await mount({ available: () => "unavailable" });
    await unavailable.load();
    assert.equal(unavailable.nodes["manual-form"].hidden, false, "with no model the form is already open");
    assert.equal(unavailable.nodes["edit-fields"].hidden, true, "so no extra button");
  });

  test("a timed-out or failed reading still shows the form as before, with no extra button", async () => {
    const app = await timeOut();
    assert.equal(app.nodes["manual-form"].hidden, false);
    assert.equal(app.nodes["edit-fields"].hidden, true);
  });

  test("opening the editor before interpreting does not seed OCR text or invent a provenance", async () => {
    const app = await mount();
    await app.load();
    await app.click("edit-fields");
    assert.deepEqual(Object.values(app.inputs).map(input => input.value), ["", "", ""]);
    assert.equal(app.nodes.route.hidden, true, "no provenance chip: nothing has been read or typed");
    app.type("partNumber", "PSU-0X4F-750");
    assert.equal(app.nodes.route.textContent, "Entered manually");
  });
});

// ---- the cloud second opinion does not wait for the on-device model -------------------------------------------------------------------------
describe("cloud second opinion is independent of the Nano state", () => {
  const cloudReply = raw => ({ response: { text: () => raw, inferenceSource: "in_cloud" } });
  const secondOpinionNode = app => app.nodes["second-opinion"];

  for (const state of ["downloadable", "downloading", "unavailable"]) {
    test(`${state}: after OCR the second opinion is offered, previews the redacted words, sends nothing until Send, then makes exactly one cloud request`, async () => {
      let generated = 0;
      const app = await mount({ available: () => state, generate: () => { generated++; return cloudReply(valid); } });
      await app.load();
      assert.equal(secondOpinionNode(app).disabled, false, "enabled from the OCR assessment, without preparing Nano");
      assert.equal(app.nodes["second-opinion-reason"].textContent, "");
      assert.equal(app.nodes.route.textContent, OCR_ONLY_LABEL, "labeled as read from OCR text, not as a model result");
      assert.equal(generated, 0, "loading and reading send nothing");
      await app.preview();
      assert.equal(generated, 0, "opening the preview sends nothing");
      assert.equal(app.nodes["confirm-second-opinion"].disabled, false);
      await app.click("confirm-second-opinion");
      assert.equal(generated, 1, "one request, only after Send");
      assert.match(app.nodes["second-opinion-engine"].textContent, /in_cloud/);
    });
  }

  test("downloadable and downloading keep Prepare model; Interpret tokens waits for its own prerequisites; unavailable hides both", async () => {
    for (const state of ["downloadable", "downloading"]) {
      const app = await mount({ available: () => state });
      await app.load();
      assert.equal(app.nodes.prepare.hidden, false, state + ": Prepare stays");
      assert.equal(app.nodes.prepare.disabled, false, state + ": Prepare is usable");
      assert.equal(app.nodes.interpret.hidden, false);
      assert.equal(app.nodes.interpret.disabled, true, state + ": Interpret needs a prepared, available model");
      assert.equal(app.nodes["model-reason"].textContent, "Prepare the model first.");
      assert.equal(secondOpinionNode(app).disabled, false, state + ": the cloud action does not depend on Prepare");
    }
    const none = await mount({ available: () => "unavailable" });
    await none.load();
    assert.equal(none.nodes.prepare.hidden, true);
    assert.equal(none.nodes.interpret.hidden, true);
  });

  test("available: the model keeps its own flow (the assessment comes from Interpret tokens), and the cloud action then works", async () => {
    const app = await mount({ generate: () => cloudReply(valid) });
    await app.load();
    assert.equal(secondOpinionNode(app).disabled, true, "no assessment before Interpret");
    assert.equal(app.nodes["second-opinion-reason"].textContent, "Read a label first.");
    await app.click("interpret");
    await flush();
    assert.equal(secondOpinionNode(app).disabled, false);
    assert.notEqual(app.nodes.route.textContent, OCR_ONLY_LABEL, "a model read, not an OCR seed");
  });

  test("downloadable: the OCR assessment keeps manual correction, and a typed edit makes it 'Entered manually' and is what the preview uses", async () => {
    const app = await mount({ available: () => "downloadable", generate: () => cloudReply(valid) });
    await app.load();
    assert.equal(app.nodes["manual-form"].hidden, false, "the seeded fields can be corrected");
    app.type("revision", "C");
    await flush();
    assert.equal(app.nodes.route.textContent, "Entered manually");
    assert.equal(secondOpinionNode(app).disabled, false);
  });

  test("offline: the cloud action is off with the offline reason in every state, and nothing is sent", async () => {
    for (const state of ["downloadable", "unavailable"]) {
      let generated = 0;
      const app = await mount({ available: () => state, online: false, generate: () => { generated++; return cloudReply(valid); } });
      await app.load();
      assert.equal(secondOpinionNode(app).disabled, true);
      assert.match(app.nodes["second-opinion-reason"].textContent, /offline/i);
      assert.equal(generated, 0);
    }
  });
});
