import clearUrl from "./fixtures/clear.png";
import wornUrl from "./fixtures/worn.png";
import { matchCatalog } from "./catalog.js";
import { fieldNames, fieldLabels } from "./label-fields.js";
import { configuredRoute, createModelRegistry, modalities, modelEntries } from "./model-registry.js";
import { readLabel } from "./ocr.js";
import { interpret, lateFailureOf, pendingModelCall } from "./interpret.js";
import { applyInterpretation, startInterpretation } from "./operation.js";
import { MANUAL_LIMITS, clampManual, manualFallback, manualFields, matchManualEntry } from "./manual-entry.js";
import { IMAGE_MESSAGES, ImageProblem, inspectImage } from "./image-limits.js";
import { modelReadiness } from "./readiness.js";
import { CLOUD_FALLBACK_MESSAGE, OCR_ONLY_LABEL, RESTORED_LABEL, cloudFailureMessage, readinessReason, routeNote, unavailableReason } from "./model-explain.js";
import { observeFetch } from "./cloud-diagnostics.js";
import { makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { normalizeTokens } from "./privacy/redact.js";
import { makeRedactedCrop } from "./privacy/crop.js";
import { appCheckRejectionStatus } from "./app-check.js";
import { route } from "./router.js";
import { catalogDisagrees, engineLabel } from "./second-opinion.js";
import { chipText, exportJson } from "./outbox/chips.js";
import { buildObservation, modelIdFor } from "./outbox/observation.js";
import { createAutoJoin } from "./auto-join.js";
import { itemLabel } from "./item-label.js";
import { reviewLink } from "./review-link.js";
import { mountNav } from "./nav.js";
import { startOutbox, workspaceId } from "./outbox/runtime.js";
import { describeStoreError } from "./outbox/store.js";
import { visibleText } from "./visible-text.js";
import { installRejectionBanner } from "./boot-errors.js";
import { MORE_SAMPLES } from "./more-samples.js";
import { labelImageSize, ocrImageSize, rescaleTokens } from "./image-prep.js";
import { isStorageFailure } from "./outbox/runtime-core.js";
import { readWithFallback } from "./ocr-fallback.js";
import { reconcileProposal } from "./reconcile.js";
import { stripBox } from "./overlay.js";
import { groupOf } from "./plate.js";
import { describeResolution, tokenResolution } from "./token-resolve.js";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(node => [node.id, node]));
const nav = mountNav(document, ui["app-nav"], "capture", {
  roleChip: document.getElementById?.("role-chip"),
  switchButton: document.getElementById?.("switch-role"),
  onSwitchRole: role => outboxHandle?.session.join(role),
});
const debug = new URLSearchParams(location.search).get("debug") === "1";
// Owner-visible diagnostics, only with ?debug=1: timings and state names so a failure can be explained. Never label text, tokens or
// images, and no token or header value. An error is shown by its name and code; the one exception is the cloud call's own failure
// (cloud-diagnostics.js): the HTTP status, the server's error status and reason names, and a short message with anything key-shaped removed.
const diagnostics = [];
function trace(event, detail = {}) {
  if (!debug) return;
  const extra = Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : "";
  diagnostics.push(`${String(Math.round(performance.now())).padStart(7)} ms  ${event}${extra}`);
  if (diagnostics.length > 300) diagnostics.shift();
  ui["diagnostics-log"].textContent = diagnostics.join("\n");
  ui.diagnostics.hidden = false;
}
const errorName = error => ({ name: String(error?.name ?? "Error").slice(0, 40), ...(error?.code != null && { code: String(error.code).slice(0, 40) }) });
ui["copy-output"].hidden = !debug;
if (debug) observeFetch(trace);
const registry = createModelRegistry();
let busy = false;
let staleOpId = null;
let staleModelKind;
// The cloud second opinion that is in flight right now (a request or its retry pause), so Reset can cancel it. Not a lock: it never
// disables anything; it only lets Reset act while a request runs.
let cloudRun;
// After the client request is aborted, how long to wait for the call to actually end before treating it as stuck. A call that ends
// within this time holds no "Model busy" lock; one that does not (for example the SDK's on-device fallback, which cannot be cancelled)
// keeps the lock until it ends or the owner presses Reset.
const CANCEL_GRACE_MS = 750;
let availability = "checking";
let availabilityReason = "";          // why the on-device model is unavailable: "no-api", "api-unavailable" or "error" (see model-explain.js)
let downloadProgress;
let model;
let prepared = false;
let preparing;                        // the in-flight prepare, if any (see prepareModel)
let waitingForPrepare = false;        // an Interpret press is waiting for it: it owns the status line
let localWarm = false;                // has the prepared on-device model given one good read yet?
const COLD_READ_TIMEOUT_MS = 15_000;  // the first on-device read after Prepare or Reset (later reads: 6 s, the default in resilience.js)
let tokens = [];
let image;
let previewUrl;
let shareCropUrl;
let sharePreviewJob;
let sharePreviewPayload;
let localAssessment;
let approval;
let lastAsk;     // what the last dialog asked about, so Try again can send the same approved payload
let soStep = "share";
let cloudFixture;
let rawModelOutput;
let manualSeeded = false;
// Where the manual form's values came from. Seeded from OCR text and never touched: not "entered manually". A real input event in the
// form sets manualTyped; a draft restored from storage is its own label.
let manualTyped = false;
let draftRestored = false;
const OCR_TIMEOUT_MS = 20_000;        // a read that takes longer is stopped
const RULES_CROP_LIMIT = 204_800;     // the Firestore rules refuse a bigger crop
// "Try the demo" on the landing page links here with #demo. The page now joins the demo on arrival anyway, so the hash is only tidied away.
if (location.hash === "#demo" && typeof history !== "undefined") history.replaceState(null, "", location.pathname + location.search);
let loadToken = 0;                    // which image the page is currently reading
let reading = false;
let ocrController;
let pastedCut = "";
let outboxHandle;
let confirmedVersion = -1;
let confirming = false;
const draft = { opId: 0, draftVersion: 0 };
const draftStorageKey = "partwitness-manual-draft";

function readiness() {
  return modelReadiness(availability, { online: navigator.onLine, progress: downloadProgress });
}

// The characters of a word, with the look-alike ones in their own element so the page can underline them.
function wordNodes(text) {
  const nodes = [];
  let run = "";
  for (const char of String(text)) {
    if (groupOf(char.toUpperCase())) {
      if (run) { nodes.push(document.createTextNode(run)); run = ""; }
      const mark = document.createElement("span");
      mark.className = "look";
      mark.textContent = char;
      nodes.push(mark);
    } else run += char;
  }
  if (run) nodes.push(document.createTextNode(run));
  return nodes;
}

const STAGE_NAMES = ["Read the label", "Check the characters", "Confirm and save"];
function setStage() {
  const typed = manualFields.some(name => ui["manual-form"].elements.namedItem(name)?.value?.trim());
  const stage = localAssessment ? 3 : (tokens.length || typed) ? 2 : 1;
  ui.stages.setAttribute("data-stage", String(stage));
  ui["stage-label"].textContent = `Step ${stage} of 3: ${STAGE_NAMES[stage - 1]}`;
}

// A local assessment from the OCR text (no model) exists whenever a model step cannot run right now: no model at all, offline, or a model
// that is not downloaded yet (downloadable, downloading). It is what the cloud second opinion compares with, so the cloud action does not
// wait for the on-device model. An available or still-checking model keeps its own flow (Interpret tokens makes the assessment).
function ocrAssessmentWanted() {
  const state = readiness();
  return Boolean(state.manual) || state.name === "downloadable" || state.name === "downloading";
}

function updateButtons() {
  setStage();
  const state = readiness();
  const modelBusy = staleOpId !== null;
  // Loading another image is always allowed while reading: it replaces the read in progress.
  for (const id of ["clear", "worn", "file", "more-samples"]) ui[id].disabled = busy && !reading;
  // While a label is being read, a visible "Reading label…" sits under the sample controls, and the buttons that act on a finished
  // read (the model steps, the second opinion, Confirm) stay off until it ends, whether it succeeds or fails.
  ui["reading-state"].hidden = !reading;
  ui.check.disabled = busy || reading;
  ui.availability.textContent = state.text;
  // With no on-device model at all (this browser has no such API, or it says unavailable), the model-only steps are not shown: there is
  // nothing they could do, and the note says what the page does instead. Where a model can exist (checking, downloadable, downloading,
  // available, or offline before a download) they stay, enabled or disabled with the reason below.
  const noModel = state.name === "unavailable";
  ui.prepare.hidden = noModel;
  ui.interpret.hidden = noModel;
  ui["route-note"].textContent = routeNote(state.name);
  // The raw model output block is only for a model that ran: with nothing to show it is not on the page.
  ui["proposal-details"].hidden = ui.proposal.textContent === "—";
  ui.prepare.disabled = busy || reading || modelBusy || prepared || Boolean(preparing) || !state.canPrepare;
  ui.interpret.disabled = busy || reading || modelBusy || (!prepared && !preparing) || !state.available || !tokens.length;
  // Why a step is off, in one line, so a dimmed button is never a mystery.
  let reason = "";
  if (ui.prepare.disabled && !prepared && !busy && !reading) reason = state.canPrepare ? "" : readinessReason(state.name, availabilityReason);
  else if (ui.interpret.disabled && !busy && !reading && !modelBusy) reason = !prepared ? "Prepare the model first." : !tokens.length ? "Load a label first." : "";
  ui["model-reason"].textContent = reason;
  ui["model-busy"].hidden = !modelBusy;
  ui["reset-model"].hidden = !modelBusy && !cloudRun;
  ui["reset-model"].disabled = (busy && !cloudRun) || reading;
  ui["copy-raw"].disabled = busy || !debug || rawModelOutput === undefined;
  // "Edit or enter the fields manually": offered whenever a label is loaded and the manual form is not already showing, so the fields can be
  // corrected after ANY outcome, including a validated proposal with every field unreadable.
  ui["edit-fields"].hidden = !image || reading || !ui["manual-form"].hidden;
  // "Ask for a second opinion" sits in the Catalog match card from the start. It is off, with the reason beside it, until a local
  // assessment exists, and while the page is offline or busy.
  const soReason = !localAssessment ? "Read a label first."
    : navigator.onLine === false ? "You are offline. A second opinion needs a connection."
      : (busy || modelBusy || reading) ? "Wait for the current step to finish." : "";
  ui["second-opinion"].hidden = false;
  ui["second-opinion"].disabled = soReason !== "";
  ui["second-opinion-reason"].textContent = soReason;
  ui["second-opinion-confirmation"].hidden = !approval;
  ui["confirm-second-opinion"].disabled = busy || modelBusy || reading || !approval;
  ui["so-cancel-run"].disabled = !cloudRun;
  ui["cloud-copy-tools"].hidden = !debug || !cloudFixture;
  ui["copy-cloud-raw"].disabled = busy;
  ui["copy-cloud-tokens"].disabled = busy;
  ui["confirm-observation"].disabled = busy || reading || confirming || !outboxHandle || !localAssessment ||
    !ui["item-picker"].value || confirmedVersion === draft.draftVersion;
}

async function perform(message, work) {
  if (busy) return;
  busy = true;
  updateButtons();
  ui.error.hidden = true;
  ui.status.textContent = message;
  try {
    await work();
  } catch (error) {
    const code = error.code == null ? "" : ` [${error.code}]`;
    ui.error.textContent = `${error.name}${code}: ${error.message}`;
    ui.error.hidden = false;
    ui.status.textContent = "Action failed.";
  } finally {
    busy = false;
    updateButtons();
  }
}

async function checkAvailability() {
  availability = "checking";
  downloadProgress = undefined;
  updateButtons();
  availabilityReason = "";
  try {
    const api = globalThis.LanguageModel;
    availability = await api?.availability(modalities) ?? "unavailable";
    availabilityReason = availability === "unavailable" ? unavailableReason(Boolean(api), availability) : "";
  } catch (error) {
    availability = "unavailable";
    availabilityReason = "error";
    throw error;
  } finally {
    if (availability !== "available") prepared = false;
    if (ocrAssessmentWanted()) showManualEntry("unavailable");
    updateButtons();
  }
}

// `warm`: on page load, a model that is already available is prepared right away (same prepareModel as the button), so the first read
// does not pay for starting it. If that fails the page says so and leaves "Prepare model" as the retry.
// The timeout line names Try again only while the Try again button is on the page (it is shown while the stuck call still holds the busy
// lock). Once the lock is gone the button is gone, and the line says what to press instead.
const TIMEOUT_WITH_BUTTON = "The on-device model is still starting up. Fields are pre-filled from the label text; check them, or press Try again.";
const TIMEOUT_NO_BUTTON = "The on-device model is still starting up. Fields are pre-filled from the label text; check them, or click Interpret tokens again.";

async function check({ warm = false } = {}) {
  await perform("Checking model…", async () => {
    await checkAvailability();
    trace("availability", { state: availability });
    ui.status.textContent = readiness().manual
      ? "Enter fields manually while the model is unavailable."
      : prepared ? "Model ready." : "Click Prepare model before interpreting tokens.";
  });
  if (warm && readiness().available && !prepared && !preparing) warmUp();
}

// On arrival an available model is prepared at once. It runs beside the page (not inside perform), so Interpret is not locked out
// while it starts: an early Interpret press waits for this same promise.
function warmUp() {
  ui.status.textContent = "Preparing on-device model…";
  prepareModel().then(() => { if (!busy && !waitingForPrepare) ui.status.textContent = "Model ready."; }, () => {
    if (!waitingForPrepare) {
      ui.status.textContent = readiness().canPrepare
        ? "The on-device model could not start. Press Prepare model to try again."
        : "The on-device model could not start. Enter the fields manually.";
    }
  });
}

function networkChanged() {
  updateButtons();
  if (!busy && ocrAssessmentWanted()) showManualEntry("unavailable");
}

function resetProposal() {
  localAssessment = undefined;
  resetSecondOpinion();
  rawModelOutput = undefined;
  ui["copy-status"].textContent = "";
  ui.proposal.textContent = "—";
  ui.fields.replaceChildren();
  ui.route.hidden = true;
  resetMatch();
}

function resetSecondOpinion() {
  approval = undefined;
  cloudFixture = undefined;
  ui["cloud-copy-status"].textContent = "";
  ui["second-opinion-result"].hidden = true;
}

function resetMatch() {
  ui["match-plate"].hidden = true;
  ui.match.textContent = "—";
  ui["near-match"].hidden = true;
  ui.choices.replaceChildren();
  ui.choices.hidden = true;
  ui.selection.textContent = "";
}

// The preview lives inside the second-opinion dialog. Clearing it also closes the dialog (a new label replaces what would be shared).
function clearSharePreview() {
  if (shareCropUrl) URL.revokeObjectURL(shareCropUrl);
  shareCropUrl = undefined;
  sharePreviewJob = undefined;
  sharePreviewPayload = undefined;
  ui["share-preview-status"].textContent = "";
  ui["share-preview-crop"].hidden = true;
  ui["reviewer-evidence"].hidden = true;
  ui["share-preview-crop"].removeAttribute("src");
  ui["share-preview-tokens"].replaceChildren();
  ui["share-preview-removed"].hidden = true;
  ui["share-preview-removed"].textContent = "";
}

function resetSharePreview() {
  if (cloudRun) cancelCloudRun();
  if (ui["second-opinion-dialog"].open) ui["second-opinion-dialog"].close();
  lastAsk = undefined;
  clearSharePreview();
}

// What would be shared: the same redacted token list and removed-token note the page has always shown, built from the same shareable
// payload that a send would use. The token list is ready at once; the redacted crop (reviewer evidence, never sent) follows.
async function buildSharePreview() {
  const payload = makeShareablePayload(makePrivatePayload(image, tokens));
  const entries = modelEntries(payload);
  sharePreviewPayload = entries?.length ? payload : undefined;
  const job = makeRedactedCrop(image, tokens, payload.removed.map(({ index }) => tokens[index].bbox), payload.tokens);
  sharePreviewJob = job;
  ui["share-preview-tokens"].replaceChildren(...(entries ?? []).map(({ text, index }) => {
    const item = document.createElement("li");
    const number = document.createElement("code");
    number.textContent = `${index} `;
    item.append(number, document.createTextNode(text));
    return item;
  }));
  const removed = payload.removed.map(({ index, reason }) => `token ${index} (${reason})`);
  ui["share-preview-removed"].textContent = removed.length
    ? `Removed from normalized OCR: ${removed.join(", ")}.`
    : "No tokens removed.";
  ui["share-preview-removed"].hidden = false;
  ui["share-preview-status"].textContent = sharePreviewPayload ? "Preparing redacted preview…" : "Nothing on this label can be shared.";
  try {
    const crop = await job;
    if (job !== sharePreviewJob) return;
    shareCropUrl = URL.createObjectURL(crop);
    ui["share-preview-crop"].src = shareCropUrl;
    ui["share-preview-crop"].hidden = false;
    ui["reviewer-evidence"].hidden = false;
    if (sharePreviewPayload) ui["share-preview-status"].textContent = "";
  } catch {
    if (job !== sharePreviewJob) return;
    ui["share-preview-status"].textContent = "Could not create a redacted crop for this label. The token list can still be sent.";
  }
}

// ---- the second-opinion dialog: three steps (what would be shared, progress, result) in one native modal <dialog>
const SO_STEPS = ["share", "progress", "result"];
function setSoStep(step, focusId) {
  soStep = step;
  for (const name of SO_STEPS) ui[`so-step-${name}`].hidden = name !== step;
  const target = focusId ?? { share: "cancel-second-opinion", progress: "so-cancel-run", result: "so-close" }[step];
  ui[target]?.focus?.();
}
ui["second-opinion-dialog"].addEventListener("cancel", () => {
  // Escape while a request is running cancels it (the dialog then closes), exactly as the Cancel button does.
  if (soStep === "progress") cancelCloudRun();
});
ui["second-opinion-dialog"].addEventListener("close", () => {
  // Closed at the first step: nothing was sent, and nothing stays approved.
  if (soStep === "share") approval = undefined;
  clearSharePreview();
  updateButtons();
});
ui["cancel-second-opinion"].addEventListener("click", () => ui["second-opinion-dialog"].close());
ui["so-close"].addEventListener("click", () => ui["second-opinion-dialog"].close());
ui["so-cancel-run"].addEventListener("click", () => {
  if (!cancelCloudRun()) return;
  showSoResult({ heading: "Second opinion cancelled", message: "Cancelled. Your local assessment is still available.", retry: true });
});
ui["so-retry"].addEventListener("click", () => {
  if (!lastAsk || busy || staleOpId !== null || lastAsk.draftVersion !== draft.draftVersion) return;
  approval = { ...lastAsk };
  return sendSecondOpinion();
});

function showSoResult({ heading, message, retry = false, engine, local, cloud, localShown = false }) {
  ui["so-result-heading"].textContent = heading;
  ui["so-result-message"].textContent = message;
  ui["so-result-engine"].hidden = !engine;
  ui["so-result-engine"].textContent = engine ?? "";
  ui["so-result-reference"].hidden = !localShown;
  ui["so-result-local"].textContent = local ?? "";
  ui["so-result-candidates"].hidden = cloud === undefined;
  ui["so-result-cloud"].textContent = cloud ?? "";
  ui["so-retry"].hidden = !retry;
  if (ui["second-opinion-dialog"].open) setSoStep("result", retry ? "so-retry" : "so-close");
}

// One strip per OCR word, positioned from its bounding box. The picture and the boxes share the
// prepared image's pixel size, so percentages line up at any display size.
function drawStrips() {
  const size = { width: ui.preview.naturalWidth, height: ui.preview.naturalHeight };
  const strips = tokens.map((token, index) => {
    const box = stripBox(token.bbox, size);
    if (!box) return null;
    const strip = document.createElement("span");
    strip.className = "strip";
    strip.setAttribute("data-index", String(index));
    strip.style.left = `${box.left}%`;
    strip.style.top = `${box.top}%`;
    strip.style.width = `${box.width}%`;
    strip.style.height = `${box.height}%`;
    return strip;
  }).filter(Boolean);
  ui.strips.replaceChildren(...strips);
}
ui.preview.addEventListener("load", drawStrips);

function lightStrip(index, on) {
  for (const strip of ui.strips.children ?? []) if (strip.getAttribute("data-index") === String(index)) strip.className = on ? "strip on" : "strip";
}

async function prepareLabelImage(blob) {
  await inspectImage(blob); // type, size, header and pixel limits, before anything is decoded
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new ImageProblem(IMAGE_MESSAGES.undecodable);
  }
  try {
    const size = labelImageSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      result => result ? resolve(result) : reject(new Error("Could not encode the selected image.")),
      "image/png",
    ));
  } finally {
    bitmap.close();
  }
}

// What the OCR engine reads: the kept image, resized when that helps (see image-prep.js). The kept image is never replaced.
async function ocrImageFor(kept) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(kept);
  } catch {
    return { blob: kept, scale: 1 };
  }
  try {
    const size = ocrImageSize(bitmap.width, bitmap.height);
    if (size.scale === 1) return { blob: kept, scale: 1 };
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(result => resolve(result), "image/png"));
    return blob ? { blob, scale: size.scale } : { blob: kept, scale: 1 };
  } finally {
    bitmap.close();
  }
}

async function loadLabel(getBlob) {
  const token = ++loadToken;
  ocrController?.abort(); // an earlier read is abandoned: its result must never reach the page
  const controller = new AbortController();
  ocrController = controller;
  const current = () => token === loadToken;
  reading = true;
  draft.draftVersion++;
  resetProposal();
  resetSharePreview();
  manualSeeded = false;
  manualTyped = false;
  draftRestored = false;
  ui["manual-form"].reset();
  ui["manual-form"].hidden = true;
  tokens = [];
  image = undefined;
  ui.tokens.replaceChildren();
  ui.strips.replaceChildren();
  ui.preview.hidden = true;
  ui.preview.removeAttribute("src");
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  ui.error.hidden = true;
  ui.status.textContent = "Reading label with local OCR…";
  updateButtons();

  let timer;
  let timedOut = false;
  const start = performance.now();
  try {
    const blob = await getBlob();
    if (!current()) return;
    const prepared = await prepareLabelImage(blob);
    if (!current()) return;
    image = prepared;
    previewUrl = URL.createObjectURL(image);
    ui.preview.src = previewUrl;
    ui.preview.hidden = false;
    // The watchdog: a read that never finishes is stopped, and the manual form takes over.
    timer = setTimeout(() => { timedOut = true; controller.abort(); }, OCR_TIMEOUT_MS);
    const stopped = new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(Object.assign(new Error("Reading was stopped."), { name: "AbortError" })), { once: true }));
    stopped.catch(() => {});
    // Raced against the abort, so even a reader that ignores the signal cannot hold the page.
    const ocrInput = await Promise.race([ocrImageFor(image), stopped]);
    // The first pass, then fallback passes when it finds no catalog match; all inside this one watchdog deadline (ocr-fallback.js).
    const { tokens: read } = await Promise.race([readWithFallback(ocrInput.blob, { read: readLabel, signal: controller.signal, deadlineAt: start + OCR_TIMEOUT_MS, now: () => performance.now() }), stopped]);
    if (!current()) return;
    tokens = normalizeTokens(rescaleTokens(read, ocrInput.scale));
  } catch (error) {
    if (!current()) return; // superseded by a newer image, which owns the page now
    tokens = [];
    showManualEntry("failed");
    if (timedOut || error?.name === "AbortError") {
      ui.status.textContent = "Reading took too long. Enter the fields manually.";
    } else if (error instanceof ImageProblem) {
      ui.error.textContent = error.message;
      ui.error.hidden = false;
      ui.status.textContent = "Choose another image, or enter the fields manually.";
    } else {
      const code = error?.code == null ? "" : ` [${error.code}]`;
      ui.error.textContent = `${error?.name ?? "Error"}${code}: ${error?.message ?? "unknown error"}`;
      ui.error.hidden = false;
      ui.status.textContent = "Could not read the label. Enter the fields manually.";
    }
    return;
  } finally {
    clearTimeout(timer);
    if (current()) {
      reading = false;
      if (ocrController === controller) ocrController = undefined;
      updateButtons();
    }
  }
  drawStrips();
  ui.tokens.replaceChildren(...tokens.map(({ text, bbox }, index) => {
    const item = document.createElement("li");
    if (bbox) item.title = `OCR bounds (${bbox.x0}, ${bbox.y0})–(${bbox.x1}, ${bbox.y1})`;
    // Hovering or focusing a word lights its strip on the picture.
    item.setAttribute("tabindex", "0");
    // The real resolution of this word: its look-alike characters and the catalog part numbers that read like it.
    const resolve = on => { if (ui["token-resolve"]) ui["token-resolve"].textContent = on ? `[${index}] ${describeResolution(tokenResolution(text))}` : ""; };
    item.addEventListener("mouseenter", () => { lightStrip(index, true); resolve(true); });
    item.addEventListener("mouseleave", () => { lightStrip(index, false); resolve(false); });
    item.addEventListener("focus", () => { lightStrip(index, true); resolve(true); });
    item.addEventListener("blur", () => { lightStrip(index, false); resolve(false); });
    const number = document.createElement("code");
    number.textContent = `${index} `;
    item.append(number, ...wordNodes(text));
    return item;
  }));
  ui.status.textContent = tokens.length
    ? `OCR read ${tokens.length} tokens in ${Math.round(performance.now() - start)} ms.`
    : "OCR found no tokens. Try a clearer crop.";
  if (ocrAssessmentWanted()) showManualEntry("unavailable");
  // Words were read but no part number came out of them: say so plainly, and show no guess (the field stays empty).
  if (tokens.length && readiness().manual && !manualValues().partNumber.trim()) {
    ui.status.textContent = `${ui.status.textContent} No part number was found. The label may be too small or blurry. Enter the fields manually.`;
  }
  updateButtons();
}

function loadFixture(url) {
  loadLabel(async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Fixture request failed (HTTP ${response.status}).`);
    return response.blob();
  });
}

function entryText(row) {
  return `${row.manufacturer} ${row.partNumber} Rev ${row.revision}`;
}

// The characters of the read value that belong to a confusable group get an orange ring,
// so the doubt is shown where it is.
function renderRings(fields, kind) {
  const plate = ui["match-plate"];
  if (kind !== "AMBIGUOUS" && kind !== "NEEDS_REVIEW") { plate.hidden = true; plate.replaceChildren(); return; }
  const parts = [fields.partNumber, fields.revision].filter(Boolean);
  plate.replaceChildren(...parts.flatMap((part, index) => [
    ...[...part].map(char => {
      const glyph = document.createElement("span");
      glyph.className = groupOf(char) ? "ring" : "plain";
      glyph.textContent = char;
      return glyph;
    }),
    ...(index < parts.length - 1 ? [document.createTextNode("  ")] : []),
  ]));
  plate.hidden = false;
}

function renderMatch({ kind, candidates, read, catalogRow }) {
  resetMatch();
  if (kind === "NONE") {
    ui.match.textContent = "No catalog match for these fields.";
    return;
  }
  if (kind === "UNIQUE") {
    ui.match.textContent = `Proposed match: ${entryText(candidates[0])}`;
    return;
  }
  if (kind === "NEEDS_REVIEW") {
    ui["near-match"].hidden = false;
    ui.match.textContent = `Read value ${entryText(read)}. Catalog entry ${entryText(catalogRow)}.`;
    return;
  }
  ui.match.textContent = `Needs review: ${candidates.length} candidates`;
  const legend = document.createElement("legend");
  legend.textContent = "Choose the revision from the label";
  ui.choices.append(legend);
  for (const row of candidates) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "candidate";
    input.addEventListener("change", () => {
      draft.draftVersion++;
      approval = undefined;
      updateButtons();
      ui.selection.textContent = `Selected for this session: ${entryText(row)}`;
    });
    label.append(input, document.createTextNode(` ${entryText(row)}`));
    ui.choices.append(label);
  }
  ui.choices.hidden = false;
}

function renderFields(fields, reconciled) {
  for (const name of fieldNames) {
    const group = document.createElement("div");
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = fieldLabels[name];
    const field = fields[name];
    value.textContent = field.indices.length ? `${field.value} (tokens ${field.indices.join(", ")})` : "Unreadable";
    // A field the model left empty or got wrong is shown from the plain OCR reading instead, with what the model said beside it.
    if (reconciled?.fields[name].source === "ocr") value.textContent = `${reconciled.fields[name].value} (from OCR; the model gave ${reconciled.fields[name].modelValue || "nothing"})`;
    group.append(label, value);
    ui.fields.append(group);
  }
}

function showManualEntry(state) {
  const suggestions = manualFallback(state, tokens);
  if (!suggestions) return;
  const form = ui["manual-form"];
  if (!manualSeeded) {
    for (const name of manualFields) form.elements.namedItem(name).value = suggestions[name];
    manualSeeded = true;
    // The form now holds values, so the match panel and Confirm must reflect them without an edit.
    applyManualValues();
  }
  form.hidden = false;
}

// The one place that turns the manual form's values into an assessment. Every call counts as a
// draft change, so a late model result is dropped. All-empty values leave no assessment, so
// Confirm cannot save a blank observation. `message` is shown only for a real edit; seeding
// must not overwrite a status such as "Model timed out".
function applyManualValues(message) {
  draft.draftVersion++;
  const { values, message: cutMessage } = clampManual(manualValues());
  // Programmatic values (OCR suggestions, a restored draft) are not cut by maxlength, so cut them here.
  if (cutMessage) for (const name of manualFields) ui["manual-form"].elements.namedItem(name).value = values[name];
  message = pastedCut || cutMessage || message;
  pastedCut = "";
  resetSecondOpinion();
  if (manualFields.every(name => !values[name].trim())) {
    localAssessment = undefined;
    resetMatch();
    ui.route.hidden = true;
    if (message) ui.status.textContent = message;
    updateButtons();
    return;
  }
  const { engine, match } = matchManualEntry(values);
  // The stored engine stays "manual" (the only value the observation schema has for a person-confirmed entry). What the page SAYS the
  // values are is more exact: typed by the person, restored from a saved draft, or read from the OCR text with no model.
  localAssessment = { values, match, tokenRefs: [], engine: "manual", provenance: manualTyped ? "typed" : draftRestored ? "restored" : "ocr" };
  ui.route.textContent = manualTyped ? engine : draftRestored ? RESTORED_LABEL : OCR_ONLY_LABEL;
  ui.route.hidden = false;
  if (message) ui.status.textContent = message;
  renderMatch(match);
  renderRings(values, match.kind);
  updateButtons();
}

function manualValues() {
  const form = ui["manual-form"];
  return Object.fromEntries(manualFields.map(name => [name, form.elements.namedItem(name).value]));
}

function restoreManualDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(draftStorageKey));
    if (!saved || !manualFields.every(name => typeof saved[name] === "string")) return;
    showManualEntry("failed");
    for (const name of manualFields) ui["manual-form"].elements.namedItem(name).value = saved[name];
    draftRestored = !manualTyped;
    applyManualValues();
  } catch {
    // Manual entry remains available when browser storage is blocked.
  }
}

function showAppCheckFailure() {
  showManualEntry("failed");
  try {
    localStorage.setItem(draftStorageKey, JSON.stringify(manualValues()));
    ui.status.textContent = appCheckRejectionStatus;
  } catch {
    ui.status.textContent = "This device couldn't verify. Draft remains open on this device.";
  }
}

ui["manual-form"].addEventListener("submit", event => event.preventDefault());
// Opening the editor changes nothing about the reading. It shows the form (the same one a failed reading shows) filled with the values now on
// screen (the model's proposal; empty for an all-unreadable one), leaves the assessment and its "Read on device" label as they are, and does NOT
// call anything "Entered manually". Only a real edit does that, through the input handler below, under the existing manual-entry rules. The
// model's original result stays visible in the reading card above. manualSeeded stops a later failed read from overwriting what is typed.
ui["edit-fields"].addEventListener("click", () => {
  if (reading || !image) return;
  const form = ui["manual-form"];
  const current = localAssessment?.values;
  for (const name of manualFields) form.elements.namedItem(name).value = current?.[name] ?? "";
  manualSeeded = true;
  form.hidden = false;
  form.elements.namedItem(manualFields[0])?.focus?.();
  updateButtons();
});
// A paste into a field is cut by maxlength without a word. Say so.
ui["manual-form"].addEventListener("paste", event => {
  const field = event.target;
  const limit = MANUAL_LIMITS[field?.name];
  if (!limit) return;
  const pasted = event.clipboardData?.getData?.("text") ?? "";
  const kept = field.value.length - Math.max(0, (field.selectionEnd ?? 0) - (field.selectionStart ?? 0));
  if (kept + pasted.length > limit) pastedCut = `Pasted text was too long and was cut to ${limit} characters.`;
});
ui["manual-form"].addEventListener("input", event => {
  if (!manualFields.includes(event.target.name)) return;
  manualTyped = true; // the first real input is the first manual provenance
  applyManualValues("Manual fields updated.");
});

ui.clear.addEventListener("click", () => loadFixture(clearUrl));
ui.worn.addEventListener("click", () => loadFixture(wornUrl));
// One extra select beside the presets. It loads through the same loadFixture path, then returns to its placeholder so the
// same sample can be picked twice.
for (const sample of MORE_SAMPLES) ui["more-samples"].append(new Option(sample.label, sample.id));
ui["more-samples"].addEventListener("change", () => {
  const sample = MORE_SAMPLES.find(entry => entry.id === ui["more-samples"].value);
  ui["more-samples"].value = "";
  if (sample) loadFixture(sample.url);
});
ui.file.addEventListener("change", () => {
  const file = ui.file.files[0];
  ui.file.value = "";
  if (file) loadLabel(() => file);
});
ui.check.addEventListener("click", check);
window.addEventListener("online", networkChanged);
window.addEventListener("offline", networkChanged);
ui["copy-diagnostics"].addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(diagnostics.join("\n"));
    ui["diagnostics-status"].textContent = "Copied.";
  } catch {
    ui["diagnostics-status"].textContent = "Clipboard unavailable. Select and copy the log.";
  }
});
ui["copy-raw"].addEventListener("click", async () => {
  if (!debug || rawModelOutput === undefined) return;
  try {
    await navigator.clipboard.writeText(rawModelOutput);
    ui["copy-status"].textContent = "Copied.";
  } catch {
    ui["copy-status"].textContent = "Clipboard unavailable. Select and copy the raw output.";
  }
});
// One prepare at a time: the automatic warm-up, the Prepare button and an Interpret press that arrives meanwhile all share the same
// promise, so the model session is created once and nobody starts a second prepare on top of the first.
function prepareModel() {
  if (preparing) { trace("prepare joined"); return preparing; }
  trace("prepare start", { availability });
  const started = performance.now();
  preparing = doPrepare().then(() => trace("prepare ok", { ms: Math.round(performance.now() - started) }), error => {
    trace("prepare failed", { ms: Math.round(performance.now() - started), ...errorName(error) });
    throw error;
  }).finally(() => { preparing = undefined; updateButtons(); });
  updateButtons();
  return preparing;
}

async function doPrepare() {
  localWarm = false; // a new session is cold until its first good read
  try {
    model ??= registry.get("localOnly");
    await model.initializeDeviceModel(progress => {
      availability = "downloading";
      downloadProgress = progress;
      updateButtons();
    });
    await checkAvailability();
    if (availability !== "available") throw new Error(`Chrome model status is "${availability}".`);
  } catch (error) {
    try {
      await checkAvailability();
    } catch {
      // Keep the preparation error for the UI.
    }
    showManualEntry("unavailable");
    throw error;
  }
  prepared = true;
  if (!waitingForPrepare) ui.status.textContent = "Model ready.";
}

ui.prepare.addEventListener("click", () => {
  if (staleOpId !== null) return;
  return perform("Preparing model…", prepareModel);
});
function cancelCloudRun() {
  if (cloudRun) {
    // A cloud request (or its retry pause) is in flight. Cancel the client request and any retry, drop its result (the operation id
    // moves on, so the read that is still unwinding cannot render or touch the manual fields), and reset the route. This does not
    // go through perform(): that is blocked while the request runs. The server's own work is not claimed to stop.
    const { controller, kind } = cloudRun;
    cloudRun = undefined;
    startInterpretation(draft);
    controller.abort();
    staleOpId = null;
    staleModelKind = undefined;
    registry.reset(kind);
    ui.status.textContent = "Second-opinion model reset. Confirm again to retry.";
    updateButtons();
    return true;
  }
  return false;
}
ui["reset-model"].addEventListener("click", () => {
  if (cancelCloudRun()) return;
  if (staleOpId === null) return;
  trace("reset model", { kind: staleModelKind });
  return perform("Resetting model session…", async () => {
    startInterpretation(draft);
    staleOpId = null;
    const kind = staleModelKind;
    staleModelKind = undefined;
    registry.reset(kind);
    if (kind !== "localOnly") {
      ui.status.textContent = "Second-opinion model reset. Confirm again to retry.";
      return;
    }
    prepared = false;
    model = undefined;
    await prepareModel();
  });
});
function engineFrom(source, mode) {
  if (source === "on_device" || source === "in_cloud") return source;
  return mode === "ONLY_ON_DEVICE" ? "on_device" : null;
}

function renderInterpretation({ state, proposal, rawText, source, ms, reason }, mode) {
  rawModelOutput = debug ? rawText : undefined;
  ui["copy-status"].textContent = "";
  ui.proposal.textContent = rawText ?? "—";
  ui.fields.replaceChildren();
  if (reason === "app-check") {
    showAppCheckFailure();
    return;
  }
  if (state !== "proposed") {
    ui.status.textContent = {
      // Not a model result: the fields below come from the label text.
      timeout: staleOpId !== null ? TIMEOUT_WITH_BUTTON : TIMEOUT_NO_BUTTON,
      capped: "Too many OCR tokens. Enter fields manually.",
      failed: "Interpretation failed. Enter fields manually.",
    }[state];
    showManualEntry(state);
    return;
  }
  ui["manual-form"].hidden = true;
  ui.route.textContent = source ? `Read on device (source: ${source})` : `Configured route: ${configuredRoute}`;
  ui.route.hidden = false;
  const reconciled = reconcileProposal(proposal, tokens);
  renderFields(proposal, reconciled);
  const { values, tokenRefs } = reconciled;
  localAssessment = { values, match: matchCatalog(values), tokenRefs, engine: engineFrom(source, mode) };
  renderMatch(localAssessment.match);
  renderRings(values, localAssessment.match.kind);
  ui.status.textContent = `Proposal validated in ${ms} ms.${reconciled.fromOcr.length ? ` ${reconciled.fromOcr.map(name => fieldLabels[name]).join(", ")} from OCR.` : ""}`;
}

async function runInterpretation(kind, payload, render, { noRetry = false } = {}) {
  const started = startInterpretation(draft);
  const active = registry.get(kind);
  if (kind === "hybridLocalFirst" && readiness().available) await active.initializeDeviceModel();
  if (draft.draftVersion !== started.draftVersion) return;
  // The cloud second opinion: 8 s per attempt (not one budget for both attempts), the client request is aborted at the deadline, a timeout
  // or a Reset is final (no further attempt), and Reset can cancel it while it runs. Nano keeps the original behavior.
  let mine;
  if (kind === "cloudFirst") {
    mine = { opId: started.opId, kind, controller: new AbortController() };
    cloudRun = mine;
    updateButtons();
  }
  let result;
  const cold = kind === "localOnly" && !localWarm;
  const runStart = performance.now();
  let probeMs = 0;
  trace("read start", { kind, tokens: tokens.length, cold, prepared });
  // Debug only (?debug=1): how long getting the App Check token takes and whether it works (never the token), measured BEFORE the request,
  // so the time spent on attestation is separate from the time spent waiting for the answer. The SDK then finds the token cached.
  // TIME BUDGET in debug mode: up to 10 s for this check, THEN up to 30 s for the one generation attempt, then the 0.75 s cleanup wait after
  // an abort: up to about 40.8 s in all, not 30 s. Outside ?debug=1 there is no check at all.
  // Cancel and Reset win over it: the wait is raced against the run's abort signal, so neither is held up, and a run cancelled during the
  // check never starts a generation attempt (the attempt loop refuses an already-aborted signal). A check that finishes after a cancel is
  // only logged, tagged with its operation and as stale; it changes nothing on the page.
  if (mine && debug && active.probeAppCheck) {
    const signal = mine.controller.signal;
    const probeStart = performance.now();
    let onAbort;
    const cancelled = new Promise(resolve => {
      if (signal.aborted) resolve("cancelled");
      else { onAbort = () => resolve("cancelled"); signal.addEventListener("abort", onAbort, { once: true }); }
    });
    // A diagnostic must never be able to break the real call: anything it throws is recorded and the call goes on.
    const probing = (async () => {
      try { return await active.probeAppCheck(); } catch (error) { return { ok: false, ...errorName(error) }; }
    })();
    const outcome = await Promise.race([probing, cancelled]);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    probeMs = Math.round(performance.now() - probeStart);
    if (outcome === "cancelled") {
      trace("cloud: attestation check abandoned (cancelled)", { op: started.opId, ms: probeMs });
      probing.then(late => trace("cloud: attestation finished late (stale, ignored)", { op: started.opId, stale: true, ...late }));
    } else {
      trace("cloud: attestation", { op: started.opId, ...outcome });
    }
  }
  try {
    result = await interpret(active, payload, {
      ...started,
      // The cloud budget for this release: ONE generation attempt of up to 30 s and no app retry (the hosted runs showed answers can be slow
      // or never arrive; a second attempt would only repeat the wait). A timeout, a cancel or a Reset is final. The earlier policy (8 s per
      // attempt, two attempts) still exists in resilience.js, unused by the page, and is covered by its own tests.
      ...(mine && { timeoutMs: 30000, perAttempt: true, singleAttempt: true, signal: mine.controller.signal }),
      // The first on-device read after the model was prepared or reset is the cold one and gets more time. Reads after a good one keep
      // the usual 6 s, and the cloud budget above is untouched.
      ...(kind === "localOnly" && !localWarm && { timeoutMs: COLD_READ_TIMEOUT_MS }),
    });
    if (kind === "localOnly" && result.state === "proposed") localWarm = true;
    trace("read end", {
      kind, state: result.state, ms: result.ms, attempts: result.attempts, source: result.source ?? null, cold,
      ...(result.attemptMs && { attemptMs: result.attemptMs }), ...(result.reason && { reason: result.reason }),
      ...(kind === "cloudFirst" && result.errorInfo && { error: result.errorInfo }),
      // Separate phases of a cloud run, in whole milliseconds: the attestation check (debug only), the generation attempt, the whole run.
      ...(mine && { op: started.opId, phaseMs: { probe: probeMs, generation: result.ms, total: Math.round(performance.now() - runStart) } }),
    });
  } finally {
    if (mine) {
      if (cloudRun === mine) cloudRun = undefined;
      updateButtons();
    }
  }
  let pending = pendingModelCall(active);
  const showLateFailure = error => {
    const code = error?.code == null ? "" : ` [${error.code}]`;
    ui.error.textContent = `${error?.name ?? "Error"}${code}: ${error?.message ?? "unknown error"}`;
    ui.error.hidden = false;
  };
  // For the cloud route, only the current operation may take the lock or show a late error: a Reset (or a newer read) moves the id on.
  const current = () => kind !== "cloudFirst" || draft.opId === started.opId;
  if (pending && result.aborted) {
    // The client request was aborted. Give it a moment to end: one that ends holds no "Model busy" lock; one that does not (it is
    // uncancellable, such as the SDK's on-device fallback) keeps the lock below.
    await Promise.race([pending, new Promise(resolve => setTimeout(resolve, CANCEL_GRACE_MS))]);
    pending = pendingModelCall(active);
    if (!pending && current()) {
      // It ended inside the grace period. Our own abort is not an error (failure is null); any other failure is still shown once.
      const error = await lateFailureOf(active);
      if (error && current()) showLateFailure(error);
    }
  }
  let retryWanted = null; // set after the timeout line is drawn: the draft version the retry must still find
  if (pending && current()) {
    staleOpId = started.opId;
    staleModelKind = kind;
    trace("model busy: a call is still running", { kind });
    // Releases the lock if it is still this call's (a reset or a newer call may have taken it); says whether it did.
    const settle = () => {
      if (staleOpId !== started.opId) return false;
      staleOpId = null;
      staleModelKind = undefined;
      trace("model busy: released", { kind });
      // The Try again button is gone now, so a line that names it must not stay.
      if (ui.status.textContent === TIMEOUT_WITH_BUTTON) ui.status.textContent = TIMEOUT_NO_BUTTON;
      updateButtons();
      return true;
    };
    // A model call that fails after its timeout lands in the same error line a failed action uses, once, and only if the page is
    // still waiting for that call (not after a reset).
    pending.then(async () => {
      const waiting = settle();
      const error = await lateFailureOf(active);
      if (waiting && error) showLateFailure(error);
      // The call that timed out has now finished on its own, so the model is up. If this was a cold on-device read that timed out, nobody
      // has touched the draft since, and nothing else is running, ask once more (one retry, never a loop). The retry's answer is shown
      // as what it is: a real result if it validates, the same timeout line if it does not.
      if (waiting && !error && kind === "localOnly") localWarm = true;
      if (waiting && !error && retryWanted && !noRetry && !busy && draft.draftVersion === retryWanted.version && image && tokens.length) {
        trace("cold retry", { afterMs: Math.round(performance.now() - retryWanted.at) });
        const again = makePrivatePayload(image, tokens);
        perform("Model is warming up, retrying once…", async () => {
          resetSecondOpinion();
          await runInterpretation("localOnly", again, renderInterpretation, { noRetry: true });
        });
      }
    }, error => {
      settle();
      showLateFailure(error);
    });
  }
  applyInterpretation(draft, started, result, response => render(response, active.configuredRoute));
  if (cold && result.state === "timeout" && pending) retryWanted = { version: draft.draftVersion, at: performance.now() };
}

function assessmentText({ values, match }) {
  const rows = match.candidates ?? (match.catalogRow ? [match.catalogRow] : []);
  return [entryText(values), match.kind, ...rows.map(entryText)].join("\n");
}

function renderSecondOpinion(reference, payload, result, mode) {
  if (debug && result.source === "in_cloud" && result.rawText !== undefined) {
    cloudFixture = { raw: result.rawText, tokens: JSON.stringify(payload.tokens, null, 2) };
  }
  if (result.reason === "app-check") {
    // Only a second opinion that could not verify this device: the local assessment stays exactly as it was and the manual form stays
    // closed (every other second-opinion failure does the same). The draft is still saved. The save and sync path is unaffected.
    try { localStorage.setItem(draftStorageKey, JSON.stringify(reference.values)); } catch { /* storage blocked: the assessment is still on screen */ }
    ui.status.textContent = "Second opinion could not verify this device. Your local assessment is still available.";
    showSoResult({ heading: "Second opinion unavailable", message: ui.status.textContent, retry: true });
    return;
  }
  // The SDK can answer a cloud request from the on-device model when the cloud call fails (and a device has that model). That answer is
  // the local model again, not a second opinion: it is never shown as one, and the page says the cloud request did not work.
  if (result.state === "proposed" && result.source === "on_device") {
    ui.status.textContent = "The cloud request did not work, so there is no second opinion. Your local assessment is unchanged.";
    showSoResult({ heading: "The cloud model could not be reached", message: CLOUD_FALLBACK_MESSAGE, retry: false });
    return;
  }
  if (result.state !== "proposed") {
    // What kind of failure it was, in words: a usage limit or service error (with its HTTP status), a timeout, an unusable answer. Never
    // the raw error, never an invented reset time, and no Try again after a limit or service error (waiting helps, repeating does not).
    const failure = result.state === "timeout" ? undefined : cloudFailureMessage(result.errorInfo?.httpStatus);
    if (failure) {
      ui.status.textContent = failure.message;
      showSoResult({ heading: failure.heading, message: failure.message, retry: failure.retry });
      return;
    }
    ui.status.textContent = result.state === "timeout"
      ? (result.after === "invalid-output"
        ? "Second opinion timed out after an unusable answer. The local assessment is still available."
        : "Second opinion timed out. The local assessment is still available.")
      : "Second opinion failed. The local assessment is still available.";
    showSoResult({
      heading: result.state === "timeout" ? "The second opinion did not arrive in time" : "The second opinion could not be read",
      message: `${ui.status.textContent} Press Try again, or close this window.`, // so-retry is shown with this message
      retry: true,
    });
    return;
  }
  const values = Object.fromEntries(fieldNames.map(name => [name, result.proposal[name].value]));
  const second = { values, match: matchCatalog(values) };
  const disagrees = catalogDisagrees(reference.match, second.match);
  const heading = disagrees ? "Engine disagreement: needs review" : "Second opinion";
  ui["second-opinion-heading"].textContent = heading;
  ui["second-opinion-engine"].textContent = engineLabel(result.source, mode);
  ui["second-opinion-local"].textContent = assessmentText(reference);
  ui["second-opinion-reference"].hidden = !disagrees;
  ui["second-opinion-cloud"].textContent = assessmentText(second);
  ui["second-opinion-result"].hidden = false;
  ui.status.textContent = disagrees ? "Review both proposals." : "Second opinion received.";
  // The same result, in the dialog while it is open (and in the Catalog match card above once it closes).
  showSoResult({
    heading,
    engine: engineLabel(result.source, mode),
    message: disagrees
      ? "The cloud model read this label differently from the local assessment. Review both before you save."
      : "The cloud model agrees with the local assessment.",
    local: assessmentText(reference), localShown: disagrees,
    cloud: assessmentText(second),
  });
}

ui.interpret.addEventListener("click", () => {
  if (staleOpId !== null || !image || !tokens.length) return;
  return perform("Interpreting on device…", async () => {
    if (preparing) {
      ui.status.textContent = "Preparing on-device model…";
      trace("interpret waits for prepare");
      waitingForPrepare = true;
      try {
        await preparing;
      } catch {
        // prepareModel has already shown the manual form; the route below sees the model as not ready and says so.
      } finally {
        waitingForPrepare = false;
      }
      ui.status.textContent = "Interpreting on device…";
    }
    resetSecondOpinion();
    const payload = makePrivatePayload(image, tokens);
    const kind = route(payload, { nanoReady: prepared && readiness().available });
    if (kind === "MANUAL") {
      ui.status.textContent = "Enter fields manually while the model is unavailable.";
      showManualEntry("unavailable");
      return;
    }
    await runInterpretation(kind, payload, renderInterpretation);
  });
});

// Opens the dialog at its first step. Nothing is sent by opening it: the token list below is only what a send would contain.
ui["second-opinion"].addEventListener("click", async () => {
  if (busy || reading || staleOpId !== null || !localAssessment || !image || !tokens.length) return;
  resetSecondOpinion();
  // Already open (the first step, after the draft changed underneath it): the same press asks again for this draft.
  if (!ui["second-opinion-dialog"].open) ui["second-opinion-dialog"].showModal();
  setSoStep("share");
  const preview = buildSharePreview(); // the token list is built at once; the crop follows
  if (sharePreviewPayload) {
    approval = { payload: sharePreviewPayload, draftVersion: draft.draftVersion, reference: localAssessment };
    lastAsk = approval;
  }
  updateButtons();
  await preview;
});

// The explicit "Send for second opinion": the only place a cloud call starts. It needs an approval made by opening the dialog for this
// very draft, and it clears that approval first, so a second press cannot send twice.
function sendSecondOpinion() {
  if (busy || staleOpId !== null || !approval || !ui["second-opinion-dialog"].open || approval.draftVersion !== draft.draftVersion) return;
  const { payload, reference } = approval;
  lastAsk = { payload, reference, draftVersion: approval.draftVersion };
  resetSecondOpinion();
  const kind = route(payload, { nanoReady: prepared && readiness().available, online: navigator.onLine,
    reviewerAskedSecondOpinion: true });
  // Offline with no on-device model there is nothing to ask: say so, instead of a vague failure after a network error.
  if (kind === "hybridLocalFirst" && !navigator.onLine && !(prepared && readiness().available)) {
    ui.status.textContent = "You are offline. The cloud second opinion needs a connection. The local assessment is still available.";
    showSoResult({ heading: "You are offline", message: "A second opinion needs a connection. Your local assessment is still available.", retry: true });
    return;
  }
  setSoStep("progress");
  return perform("Getting second opinion…", () => runInterpretation(kind, payload,
    (result, mode) => renderSecondOpinion(reference, payload, result, mode)));
}
ui["confirm-second-opinion"].addEventListener("click", sendSecondOpinion);

async function copyCloudFixture(field) {
  if (!debug || busy || !cloudFixture) return;
  try {
    await navigator.clipboard.writeText(cloudFixture[field]);
    ui["cloud-copy-status"].textContent = "Copied.";
  } catch {
    ui["cloud-copy-status"].textContent = "Clipboard unavailable.";
  }
}

ui["copy-cloud-raw"].addEventListener("click", () => copyCloudFixture("raw"));
ui["copy-cloud-tokens"].addEventListener("click", () => copyCloudFixture("tokens"));

function setConfirmStatus(text) {
  ui["confirm-status"].textContent = text;
}

async function redactedCropBytes() {
  if (!image || !tokens.length) throw new Error("A crop needs the OCR bounds of a loaded label.");
  const payload = makeShareablePayload(makePrivatePayload(image, tokens));
  const crop = await makeRedactedCrop(image, tokens, payload.removed.map(({ index }) => tokens[index].bbox), payload.tokens);
  return new Uint8Array(await crop.arrayBuffer());
}

ui["confirm-observation"].addEventListener("click", async () => {
  const assessment = localAssessment;
  const version = draft.draftVersion;
  const itemId = ui["item-picker"].value;
  if (!outboxHandle || !assessment || confirming || confirmedVersion === version) return;
  if (!itemId) {
    setConfirmStatus("Choose an item before saving.");
    return;
  }
  const uid = outboxHandle.uid();
  if (!uid) {
    const described = outboxHandle.session.describe();
    setConfirmStatus(`${(autoJoin ? autoJoin.view(described) : described).text} Nothing was saved.`);
    return;
  }
  if (!assessment.engine) {
    setConfirmStatus("The reading engine is unknown. Enter the fields manually to save.");
    return;
  }
  confirming = true;
  updateButtons();
  try {
    const item = await outboxHandle.outbox.getItem(itemId);
    // A crop that cannot be made or is too big must never turn a good observation into a failure.
    let cropBytes = null;
    let cropNote = "";
    if (ui["share-crop"].checked) {
      try {
        cropBytes = await redactedCropBytes();
        if (cropBytes.length >= RULES_CROP_LIMIT) throw Object.assign(new Error("crop too large"), { code: "crop-too-large" });
      } catch (error) {
        cropBytes = null;
        cropNote = error?.code === "crop-too-large"
          ? "Saved without the crop: too large."
          : "Saved without the crop: it could not be prepared.";
      }
    }
    const row = await buildObservation({
      item, actorUid: uid, wid: workspaceId, fields: assessment.values, tokenRefs: assessment.tokenRefs,
      matchResult: assessment.match.kind, engine: assessment.engine, modelId: modelIdFor(assessment.engine),
    });
    if (draft.draftVersion !== version) {
      setConfirmStatus("The fields changed while saving. Confirm again.");
      return;
    }
    await outboxHandle.outbox.enqueue({ ...row, cropBytes });
    confirmedVersion = version;
    // "Open in Review" now goes straight to what was just saved.
    ui["open-review"].setAttribute("href", reviewLink(itemId, row.opId));
    setConfirmStatus(cropNote ? `${cropNote} The observation is saved on this device.` : "Saved on this device.");
    outboxHandle.trigger();
  } catch (error) {
    setConfirmStatus(`Nothing was saved: ${describeStoreError(error)}`);
  } finally {
    confirming = false;
    updateButtons();
  }
});
ui["item-picker"].addEventListener("change", updateButtons);
// The "Item" text is not a <label> (see capture.html), so clicking it focuses the dropdown's trigger here instead.
ui["item-name"]?.addEventListener("click", () => ui["item-picker"].closest?.(".dd")?.querySelector?.(".dd-trigger")?.focus?.());

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

let renderedSession = "";

// Sign in and join as a technician on arrival. The manual buttons come back only if that fails.
let autoJoin;

function renderSession() {
  const { session } = outboxHandle;
  autoJoin ??= createAutoJoin({ session, wanted: "technician", canAct: () => !confirming, onChange: () => renderSession() });
  autoJoin.step();
  const { text, buttons } = autoJoin.view(session.describe());
  const itemsError = outboxHandle.itemsError?.() ?? null;
  const json = JSON.stringify([text, buttons, session.state.kind, itemsError]);
  if (json === renderedSession) return; // keep the buttons still, so a click is never lost to a re-render
  renderedSession = json;
  nav.setRole(session.state);
  ui["items-error"].textContent = itemsError ?? "";
  ui["items-error"].hidden = !itemsError;
  ui["session-status"].textContent = text;
  ui["session-buttons"].replaceChildren(...buttons.map(({ label, action, disabled }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", () => (action === "signIn" ? session.signIn() : session.join(action)));
    return button;
  }));
  ui["session-note"].hidden = session.state.kind === "unconfigured";
}

let renderedPicker = "";

async function refreshOutbox() {
  if (!outboxHandle) return;
  const { outbox } = outboxHandle;
  const items = await outbox.listItems();
  // The picker's options are only touched when the list of items really changed (a sync or session update fires this often), so an open
  // list and the person's choice are never disturbed by a refresh. The choice is read after the await, not before it.
  const pickerKey = JSON.stringify(items.map(({ itemId }) => itemId));
  if (pickerKey !== renderedPicker) {
    const selected = ui["item-picker"].value;
    renderedPicker = pickerKey;
    ui["item-picker"].replaceChildren(
      new Option("Choose an item…", ""),
      ...items.map(({ itemId }) => new Option(itemLabel(itemId, (value, max) => visibleText(value, { max })), itemId)),
    );
    ui["item-picker"].value = items.some(({ itemId }) => itemId === selected) ? selected : "";
  }
  const all = await outbox.list();
  const rows = all.slice().reverse().slice(0, 10);
  ui["outbox-list"].replaceChildren(...rows.map(row => {
    const item = document.createElement("li");
    const label = document.createElement("code");
    label.textContent = `${visibleText(row.itemId, { max: 64 })} (${visibleText(String(row.opId).slice(0, 8), { max: 16 })})`;
    const chip = document.createElement("span");
    chip.className = row.state === "REJECTED" ? "chip rejected" : "chip";
    chip.textContent = chipText(row);
    item.append(label, chip);
    if (row.state === "REJECTED") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.addEventListener("click", async () => {
        await outbox.retryNow(row.opId);
        outboxHandle.trigger();
      });
      const exporter = document.createElement("button");
      exporter.type = "button";
      exporter.textContent = "Export JSON";
      exporter.addEventListener("click", () => download(`observation-${row.opId}.json`, exportJson(row)));
      item.append(retry, exporter);
    }
    return item;
  }));
  nav.setTape?.(all);
  renderSession();
  updateButtons();
}

installRejectionBanner(window, text => { ui.error.textContent = text; ui.error.hidden = false; });
// Leaving the page: stop the listeners and timers and give the connections back. A page restored from the back/forward cache is a
// stopped one, so it starts again from scratch (auth and the last known role are remembered, so that is quick).
window.addEventListener("pagehide", () => { autoJoin?.dispose(); outboxHandle?.dispose?.(); });
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

startOutbox({ onChange: refreshOutbox }).then(handle => {
  outboxHandle = handle;
  return refreshOutbox();
}).catch(error => {
  // No outbox: reading labels still works, saving does not. Confirm stays off. Only a real storage failure says the browser
  // cannot store anything; any other start-up failure gets an honest, different sentence (the same split review-page.js makes).
  setConfirmStatus(isStorageFailure(error)
    ? "This browser cannot save on the device. You can still read labels, but observations cannot be saved."
    : "Saving on this device could not start. You can still read labels, but observations cannot be saved. Reload the page to try again.");
  updateButtons();
});

restoreManualDraft();
check({ warm: true });
