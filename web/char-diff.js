// A character-by-character comparison of what a technician captured against a catalog part, so a
// reviewer sees exactly where the doubt is. Pure: strings in, cells out.
//   same       the characters match (letter case is ignored, as the matcher ignores it)
//   lookalike  they differ but can be mistaken for each other (same confusable group: B and 8)
//   different  they differ and are not look-alikes
//   missing    one side has a character where the other has none
import { skeleton } from "./catalog.js";

export const MAX_COMPARED = 40;

const upper = char => char.toUpperCase();

export function compareText(observed, candidate) {
  const left = [...String(observed ?? "")].slice(0, MAX_COMPARED);
  const right = [...String(candidate ?? "")].slice(0, MAX_COMPARED);
  const length = Math.max(left.length, right.length);
  return Array.from({ length }, (_, index) => {
    const a = left[index] ?? null;
    const b = right[index] ?? null;
    let kind;
    if (a === null || b === null) kind = "missing";
    else if (upper(a) === upper(b)) kind = "same";
    else if (skeleton(upper(a)) === skeleton(upper(b))) kind = "lookalike";
    else kind = "different";
    return { observed: a, candidate: b, kind };
  });
}

// One sentence for a screen reader, since the cells are decoration for the eye.
export function describeDiff(rows) {
  const parts = [];
  for (const [label, observed, candidate] of rows) {
    const cells = compareText(observed, candidate);
    const look = cells.filter(cell => cell.kind === "lookalike");
    const other = cells.filter(cell => cell.kind === "different" || cell.kind === "missing");
    if (look.length) parts.push(`${label}: ${look.map(cell => `${cell.observed} against ${cell.candidate}`).join(", ")} can be mistaken for each other`);
    if (other.length) parts.push(`${label} differs at ${other.length} ${other.length === 1 ? "place" : "places"}`);
  }
  return parts.length ? parts.join(". ") : "Every character matches";
}
