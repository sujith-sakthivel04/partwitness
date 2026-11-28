// Is this OCR word SUPPORTED as a manufacturer? Shared by the model reconciliation (reconcile.js) and the no-model manual-entry prefill
// (manual-entry.js). The evidence is the catalog: the word is a catalog manufacturer exactly, or (for a word of 4 or more letters) within
// 1 edit of one (2 for a long name), so "ACMF" still reads as ACME. A word that only LOOKS like a name ("ucp", "Fre", "Open") is not
// supported: it was background noise in the recorded phone photos, and the page must leave the field for the person instead of guessing.
// An exact catalog match is accepted at any length. Nothing here reads or invents text; it only says yes or no to a word the OCR read.
import { catalog } from "./catalog.js";

const normalize = value => String(value ?? "").toUpperCase().replace(/\s+/g, "");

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

export function supportedManufacturer(text) {
  const key = normalize(String(text ?? "").trim());
  if (!key) return false;
  if (manufacturers.includes(key)) return true;
  if (key.length < 4) return false;
  const limit = key.length >= 6 ? 2 : 1;
  return manufacturers.some(known => known.length >= 4 && editDistance(known, key, limit) <= limit);
}
