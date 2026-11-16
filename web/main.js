import labelUrl from "./synthetic_part_label.png";
import prompt from "../contracts/prompt-v1.json" with { type: "json" };
import { createModelRegistry, modalities } from "./model-registry.js";
import { makePrivatePayload } from "./privacy/payloads.js";

const PROMPT = prompt.runtimeProof;
const registry = createModelRegistry({ runtimeProof: true });

const ui = Object.fromEntries(
  ["label", "prompt", "availability", "check", "prepare", "run", "status", "elapsed",
    "source-row", "source", "route-row", "result", "error-row", "error"].map(id => [id, document.getElementById(id)]),
);
ui.label.src = labelUrl;
ui.prompt.textContent = PROMPT;

let availability;
let model;
let prepared = false;
let busy = false;

function updateActions() {
  ui.check.disabled = busy;
  ui.prepare.disabled = busy || prepared ||
    !["available", "downloadable", "downloading"].includes(availability);
  ui.run.disabled = busy || !prepared || availability !== "available";
}

function formatError(error) {
  if (typeof error !== "object" || error === null) return String(error);
  const code = error.code == null ? "" : ` [${error.code}]`;
  const detail = `${error.name ?? "Error"}${code}: ${error.message ?? String(error)}`;
  return error.cause == null ? detail : `${detail}\nCaused by: ${formatError(error.cause)}`;
}

async function perform(action, work) {
  if (busy) return;
  busy = true;
  updateActions();
  ui["error-row"].hidden = true;
  ui.error.textContent = "";
  try {
    await work();
  } catch (error) {
    ui.status.textContent = `${action} failed.`;
    ui.error.textContent = formatError(error);
    ui["error-row"].hidden = false;
  } finally {
    busy = false;
    updateActions();
  }
}

async function checkAvailability() {
  availability = undefined;
  ui.availability.textContent = "Checking…";
  if (typeof globalThis.LanguageModel?.availability !== "function") {
    ui.availability.textContent = "API unavailable";
    throw new Error("Chrome did not expose LanguageModel.availability() on this page.");
  }
  try {
    availability = await globalThis.LanguageModel.availability(modalities);
  } finally {
    ui.availability.textContent = availability ?? "Check failed";
    if (availability !== "available") prepared = false;
  }
}

function check() {
  return perform("Readiness check", async () => {
    await checkAvailability();
    ui.status.textContent = {
      available: prepared ? "Ready to run." : "Click Prepare model to initialize Firebase AI Logic.",
      downloadable: "Click Prepare model while online to download the model.",
      downloading: "Click Prepare model to wait for the download.",
      unavailable: "Chrome reported that image-and-text inference is unavailable.",
    }[availability] ?? "Chrome returned an unrecognized readiness status.";
  });
}

ui.check.addEventListener("click", check);
ui.prepare.addEventListener("click", () => perform("Model preparation", async () => {
  ui.status.textContent = "Preparing model…";
  model ??= registry.get("localOnly");
  // Start within this click so Chrome can authorize the first download.
  await model.initializeDeviceModel(progress => {
    ui.status.textContent = `Downloading model… ${(progress * 100).toFixed(1)}%`;
  });
  await checkAvailability();
  if (availability !== "available") {
    throw new Error(`Chrome multimodal availability after Firebase initialization was "${availability}".`);
  }
  prepared = true;
  ui.status.textContent = "Ready to run.";
}));

async function labelImage() {
  const file = await fetch(labelUrl);
  if (!file.ok) throw new Error(`Synthetic label request failed (HTTP ${file.status}).`);
  return file.blob();
}

ui.run.addEventListener("click", () => perform("Inference", async () => {
  ui.status.textContent = "Reading the label on device…";
  ui.result.textContent = "—";
  ui.elapsed.textContent = "—";
  ui.source.textContent = "";
  ui["source-row"].hidden = true;
  ui["route-row"].hidden = true;

  const payload = makePrivatePayload(await labelImage(), []);
  const start = performance.now();
  try {
    const { response } = await model.generate(payload);
    if (typeof response.inferenceSource === "string" && response.inferenceSource) {
      ui.source.textContent = response.inferenceSource;
      ui["source-row"].hidden = false;
      console.info("PartWitness inferenceSource", response.inferenceSource);
    } else {
      ui["route-row"].hidden = false;
    }
    const text = response.text();
    ui.result.textContent = text;
    ui.status.textContent = text.trim() ? "Response received." : "The model returned no text.";
  } finally {
    ui.elapsed.textContent = `${Math.round(performance.now() - start)} ms`;
  }
}));

check();
