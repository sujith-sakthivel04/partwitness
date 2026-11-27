// Is this OCR word believable as a manufacturer? Shared by the model reconciliation (reconcile.js) and the no-model manual-entry
// prefill (manual-entry.js). A catalog manufacturer exactly, or within 1 edit (2 for a long name), or a clear maker shape: letters
// only (a hyphen, ampersand or apostrophe inside is fine), at least 3 letters, not a number or symbol fragment.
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

export function plausibleManufacturer(text) {
  const word = String(text ?? "").trim();
  const key = normalize(word);
  if (!key) return false;
  if (manufacturers.some(known => known === key || editDistance(known, key, key.length >= 6 ? 2 : 1) <= (key.length >= 6 ? 2 : 1))) return true;
  return /^[A-Za-z][A-Za-z'&-]*[A-Za-z]$/.test(word) && word.replace(/[^A-Za-z]/g, "").length >= 3;
}
