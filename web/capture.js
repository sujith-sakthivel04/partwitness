import clearUrl from "./fixtures/clear.png";
import wornUrl from "./fixtures/worn.png";
import { matchCatalog } from "./catalog.js";
import {
  fieldNames, fieldLabels, indexSchema, interpretationPrompt, preparePromptTokens, validateProposal,
} from "./label-fields.js";
import { configuredRoute, createLocalModel, inlineImage } from "./local-model.js";
import { readLabel } from "./ocr.js";
import { interpret } from "./resilience.js";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(node => [node.id, node]));
const debug = new URLSearchParams(location.search).get("debug") === "1";
ui["copy-output"].hidden = !debug;
const modalities = {
  expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};
let busy = false;
let modelBusy = false;
let availability;
let model;
let prepared = false;
let tokens = [];
let image;
let previewUrl;
let rawModelOutput;

function updateButtons() {
  for (const id of ["clear", "worn", "file", "check"]) ui[id].disabled = busy;
  ui.prepare.disabled = busy || modelBusy || prepared ||
    !["available", "downloadable", "downloading"].includes(availability);
  ui.interpret.disabled = busy || modelBusy || !prepared || availability !== "available" || !tokens.length;
  ui["model-busy"].hidden = !modelBusy;
  ui["copy-raw"].disabled = busy || !debug || rawModelOutput === undefined;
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
  availability = undefined;
  ui.availability.textContent = "Checking…";
  try {
    availability = await globalThis.LanguageModel?.availability(modalities);
    if (availability === undefined) throw new Error("Chrome's LanguageModel API is unavailable.");
  } finally {
    ui.availability.textContent = availability ?? "API unavailable";
    if (availability !== "available") prepared = false;
  }
}

function check() {
  perform("Checking model…", async () => {
    await checkAvailability();
    ui.status.textContent = availability === "unavailable"
      ? "Chrome cannot run image-and-text inference on this profile."
      : prepared ? "Model ready." : "Click Prepare model before interpreting tokens.";
  });
}

function resetProposal() {
  rawModelOutput = undefined;
  ui["copy-status"].textContent = "";
  ui.proposal.textContent = "—";
  ui.fields.replaceChildren();
  ui.match.textContent = "—";
  ui.route.hidden = true;
  ui.choices.replaceChildren();
  ui.choices.hidden = true;
  ui.selection.textContent = "";
}

async function prepareLabelImage(blob) {
  if (!["image/png", "image/jpeg"].includes(blob.type)) throw new Error("Choose a PNG or JPEG label.");
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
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

function loadLabel(getBlob) {
  perform("Reading label with local OCR…", async () => {
    resetProposal();
    tokens = [];
    image = undefined;
    ui.tokens.replaceChildren();
    ui.preview.hidden = true;
    ui.preview.removeAttribute("src");
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = undefined;
    }

    image = await prepareLabelImage(await getBlob());
    previewUrl = URL.createObjectURL(image);
    ui.preview.src = previewUrl;
    ui.preview.hidden = false;
    const start = performance.now();
    tokens = await readLabel(image);
    ui.tokens.replaceChildren(...tokens.map(({ text, bbox }, index) => {
      const item = document.createElement("li");
      item.title = `OCR bounds (${bbox.x0}, ${bbox.y0})–(${bbox.x1}, ${bbox.y1})`;
      const number = document.createElement("code");
      number.textContent = `${index} `;
      item.append(number, document.createTextNode(text));
      return item;
    }));
    ui.status.textContent = tokens.length
      ? `OCR read ${tokens.length} tokens in ${Math.round(performance.now() - start)} ms.`
      : "OCR found no tokens. Try a clearer crop.";
  });
}

function loadFixture(url) {
  loadLabel(async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Fixture request failed (HTTP ${response.status}).`);
    return response.blob();
  });
}

function entryText(row) {
  return `${row.manufacturer} ${row.partNumber} · Rev ${row.revision}`;
}

function renderMatch({ kind, candidates, read, catalogRow }) {
  if (kind === "NONE") {
    ui.match.textContent = "No catalog match for these fields.";
    return;
  }
  if (kind === "UNIQUE") {
    ui.match.textContent = `Proposed match: ${entryText(candidates[0])}`;
    return;
  }
  if (kind === "NEEDS_REVIEW") {
    ui.match.textContent = `Near match: confirm the characters. OCR read ${entryText(read)}. Catalog entry ${entryText(catalogRow)}.`;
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
      ui.selection.textContent = `Selected for this session: ${entryText(row)}`;
    });
    label.append(input, document.createTextNode(` ${entryText(row)}`));
    ui.choices.append(label);
  }
  ui.choices.hidden = false;
}

function renderFields(fields) {
  for (const name of fieldNames) {
    const group = document.createElement("div");
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = fieldLabels[name];
    const field = fields[name];
    value.textContent = field.indices.length ? `${field.value} · [${field.indices.join(", ")}]` : "Unreadable";
    group.append(label, value);
    ui.fields.append(group);
  }
}

ui.clear.addEventListener("click", () => loadFixture(clearUrl));
ui.worn.addEventListener("click", () => loadFixture(wornUrl));
ui.file.addEventListener("change", () => {
  const file = ui.file.files[0];
  ui.file.value = "";
  if (file) loadLabel(() => file);
});
ui.check.addEventListener("click", check);
ui["copy-raw"].addEventListener("click", async () => {
  if (!debug || rawModelOutput === undefined) return;
  try {
    await navigator.clipboard.writeText(rawModelOutput);
    ui["copy-status"].textContent = "Copied.";
  } catch {
    ui["copy-status"].textContent = "Clipboard unavailable. Select and copy the raw output.";
  }
});
ui.prepare.addEventListener("click", () => perform("Preparing model…", async () => {
  model ??= createLocalModel({ createOptions: modalities, promptOptions: { responseConstraint: indexSchema } });
  await model.initializeDeviceModel(progress => {
    ui.status.textContent = `Downloading model… ${Math.round(progress * 100)}%`;
  });
  await checkAvailability();
  if (availability !== "available") throw new Error(`Chrome model status is "${availability}".`);
  prepared = true;
  ui.status.textContent = "Model ready.";
}));
ui.interpret.addEventListener("click", () => perform("Interpreting on device…", async () => {
  resetProposal();
  const entries = preparePromptTokens(tokens);
  if (entries === null) {
    ui.status.textContent = "Too many OCR tokens. Enter fields manually.";
    return;
  }
  if (!entries.length) {
    ui.status.textContent = "No confident OCR tokens. Enter fields manually.";
    return;
  }
  const allowedIndices = new Set(entries.map(({ index }) => index));
  const part = await inlineImage(image);
  const start = performance.now();
  const { kind, fields, raw, source, error, settled } = await interpret(model, {
    request: repair => [interpretationPrompt(entries, repair), part],
    validate: raw => validateProposal(raw, tokens, allowedIndices),
    onRetry: () => { ui.status.textContent = "Retrying on device…"; },
  });
  if (raw !== undefined) {
    if (debug) rawModelOutput = raw;
    ui.route.textContent = source ? `Inference source (SDK) · ${source}` : `Configured route · ${configuredRoute}`;
    ui.route.hidden = false;
    ui.proposal.textContent = raw;
  }
  if (kind === "timeout") {
    ui.status.textContent = "Model timed out. Enter fields manually.";
    if (settled) {
      modelBusy = true;
      settled.then(() => {
        modelBusy = false;
        updateButtons();
      });
    }
    return;
  }
  if (kind === "failed") throw error;
  renderFields(fields);
  const values = Object.fromEntries(fieldNames.map(name => [name, fields[name].value]));
  renderMatch(matchCatalog(values));
  ui.status.textContent = `Proposal validated in ${Math.round(performance.now() - start)} ms.`;
}));

check();
