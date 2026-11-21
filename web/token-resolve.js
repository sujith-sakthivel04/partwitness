// What a word on the label could be, from the product's own data: the look-alike characters in it
// (contracts/confusable-map.json, through plate.js) and the catalog part numbers that read like it
// (the catalog's skeleton key, the same one the matcher buckets by). Nothing here is invented text.
import { catalog, normalize, skeleton } from "./catalog.js";
import { groupOf } from "./plate.js";

const MAX_CHARS = 40;

export function tokenResolution(text) {
  const chars = [...String(text ?? "")].slice(0, MAX_CHARS);
  const pairs = [];
  for (const char of chars) {
    const group = groupOf(char.toUpperCase());
    if (group && !pairs.some(pair => pair.char === char.toUpperCase())) pairs.push({ char: char.toUpperCase(), others: group.filter(other => other !== char.toUpperCase()) });
  }
  const key = chars.length ? skeleton(normalize(chars.join(""))) : null;
  const parts = key === null ? [] : catalog.filter(row => skeleton(normalize(row.partNumber)) === key);
  return { pairs, parts };
}

export function describeResolution({ pairs, parts }) {
  const seen = pairs.length ? pairs.map(({ char, others }) => `${char} can look like ${others.join(", ")}`).join(". ") + "." : "No look-alike characters.";
  const catalogLine = parts.length
    ? `Catalog: ${parts.map(row => `${row.manufacturer} ${row.partNumber} Rev ${row.revision}`).join("; ")}.`
    : "No catalog part number reads like this.";
  return `${seen} ${catalogLine}`;
}
