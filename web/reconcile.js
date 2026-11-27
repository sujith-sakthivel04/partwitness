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
import { manualFallback } from "./manual-entry.js";
import { plausibleManufacturer } from "./plausible-manufacturer.js";

// kept as an export of this module: existing importers and tests use it from here
export { plausibleManufacturer };

const normalize = value => String(value ?? "").toUpperCase().replace(/\s+/g, "");

function modelField(field, tokens) {
  const indices = field?.indices;
  if (!Array.isArray(indices) || !indices.length) return { value: "", indices: [] };
  const words = indices.map(index => (Number.isInteger(index) ? tokens[index]?.text : undefined));
  if (words.some(word => typeof word !== "string")) return { value: "", indices: [] };
  const value = words.join(" ");
  return field.value === value ? { value, indices } : { value: "", indices: [] };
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
