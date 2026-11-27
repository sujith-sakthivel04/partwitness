// Reconciles the model's proposal with the deterministic (no-model) reading of the same OCR words, field by field.
// The model only ever supplies token indices; its "values" are OCR token texts built by validateProposal. The deterministic
// values are OCR token texts too (manual-entry.js). Nothing here reads or copies model free text: a model value that is not
// exactly the text of the tokens at its indices is treated as not usable.
//
// Rules (the matcher is not involved and is unchanged; a person still confirms the result):
//   - a field the model left empty, or whose value is not the text of its own tokens: use the deterministic value;
//   - manufacturer only: a model value that disagrees with the deterministic one (neither normalised value begins with the
//     other, so "ACME" and "ACME LABS" agree): use the deterministic value;
//   - otherwise keep the model's value.
// For the manufacturer, OCR may only fill or override when its first word is plausible as a maker (see plausibleManufacturer):
// a catalog manufacturer exactly or within a small edit distance, or a clear maker shape (letters only, at least 3 of them).
// Noise such as "a1" or "$5" never replaces a model value and never fills an empty field: the model's value stays, or the field
// stays empty for manual entry. Part number and revision are not affected by this.
// Every field keeps what the model said (`modelValue`), so the page can show both.
import { fieldNames } from "./label-fields.js";
import { catalog } from "./catalog.js";
import { manualFallback } from "./manual-entry.js";

const normalize = value => String(value ?? "").toUpperCase().replace(/\s+/g, "");

function modelField(field, tokens) {
  const indices = field?.indices;
  if (!Array.isArray(indices) || !indices.length) return { value: "", indices: [] };
  const words = indices.map(index => (Number.isInteger(index) ? tokens[index]?.text : undefined));
  if (words.some(word => typeof word !== "string")) return { value: "", indices: [] };
  const value = words.join(" ");
  return field.value === value ? { value, indices } : { value: "", indices: [] };
}

const manufacturers = [...new Set(catalog.map(row => normalize(row.manufacturer)))];

// Levenshtein distance, bailing out above `limit` (words here are short).
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
    previous = row;
  }
  return previous[b.length];
}

// Is this OCR word believable as a manufacturer? A catalog manufacturer exactly, or within 1 edit (2 for a long name), or a clear
// maker shape: letters only (a hyphen, ampersand or apostrophe inside is fine), at least 3 letters, not a number or symbol fragment.
export function plausibleManufacturer(text) {
  const word = String(text ?? "").trim();
  const key = normalize(word);
  if (!key) return false;
  if (manufacturers.some(known => known === key || editDistance(known, key, key.length >= 6 ? 2 : 1) <= (key.length >= 6 ? 2 : 1))) return true;
  return /^[A-Za-z][A-Za-z'&-]*[A-Za-z]$/.test(word) && word.replace(/[^A-Za-z]/g, "").length >= 3;
}

function agrees(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  return x === y || x.startsWith(y) || y.startsWith(x);
}

// `proposal` is validateProposal's result ({ name: { indices, value } }); `tokens` are the OCR tokens its indices refer to.
export function reconcileProposal(proposal, tokens) {
  const deterministic = manualFallback("unavailable", tokens);
  const fields = {};
  const fromOcr = [];
  for (const name of fieldNames) {
    const model = modelField(proposal?.[name], tokens);
    const ocr = deterministic[name] ?? "";
    let value = model.value;
    let source = "model";
    let indices = model.indices;
    const wanted = !model.value || (name === "manufacturer" && !agrees(model.value, ocr));
    const useOcr = ocr && wanted && (name !== "manufacturer" || plausibleManufacturer(ocr));
    if (useOcr) {
      value = ocr;
      source = "ocr";
      indices = [];
      fromOcr.push(name);
    }
    fields[name] = { value, source, modelValue: model.value, indices };
  }
  return {
    fields,
    fromOcr,
    values: Object.fromEntries(fieldNames.map(name => [name, fields[name].value])),
    tokenRefs: [...new Set(fieldNames.flatMap(name => fields[name].indices))].sort((a, b) => a - b),
  };
}
