// The logic behind the landing page's label plate. Nothing here is a demo of a demo: groups come
// from contracts/confusable-map.json (the file catalog.js reads), the status is the real catalog
// matcher over the real catalog rows, and the "what leaves the device" view is the real redaction.
import groups from "../contracts/confusable-map.json" with { type: "json" };
import { catalog, createCatalogMatcher } from "./catalog.js";
import { buildShareableTokens } from "./privacy/redact.js";

// [["B", "8"], ["O", "0", "D", "Q"], ...] in the order the contract lists them.
export const GROUPS = Object.freeze(Object.keys(groups).map(chars => Object.freeze([...chars])));

const byChar = new Map(GROUPS.flatMap(group => group.map(char => [char, group])));

export const groupOf = char => byChar.get(char) ?? null;

// The next character in the same group, wrapping around. Characters outside every group stay as they are.
export function nextInGroup(char, step = 1) {
  const group = groupOf(char);
  if (!group) return char;
  return group[(group.indexOf(char) + step + group.length * 4) % group.length];
}

// Sample labels. The first is the fixture text. The serial is on the label but never leaves the device.
export const SAMPLES = Object.freeze([
  { name: "PSU label", lines: { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" }, serial: "SYN4471920" },
  { name: "Fan label", lines: { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" }, serial: "SYN1180442" },
  { name: "Unlisted label", lines: { manufacturer: "ACME", partNumber: "PSU-0X4F-751", revision: "B" }, serial: "SYN7035518" },
]);

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const matcher = createCatalogMatcher(catalog);

// The status sentence for what the plate currently reads. `fields` is { manufacturer, partNumber, revision }.
export function plateStatus(fields, match = matcher) {
  const result = match(fields);
  if (result.kind === "AMBIGUOUS") {
    const count = result.candidates.length;
    return { kind: result.kind, text: `${NUMBER_WORDS[count] ?? count} catalog parts look like this`, candidates: result.candidates };
  }
  if (result.kind === "UNIQUE") return { kind: result.kind, text: "One part matches exactly", candidates: result.candidates };
  if (result.kind === "NEEDS_REVIEW") return { kind: result.kind, text: "One catalog part reads almost like this, but not exactly", candidates: [result.catalogRow] };
  return { kind: "NONE", text: "No catalog part reads like this", candidates: [] };
}

// The tokens a reader would take off the plate, in reading order.
export function plateTokens(fields, serial) {
  return [fields.manufacturer, "P/N:", fields.partNumber, "REV:", fields.revision, "S/N:", serial]
    .map((text, index) => ({ text, confidence: 99, bbox: { x0: index * 10, y0: 0, x1: index * 10 + 8, y1: 5 }, lineIndex: index < 5 ? 0 : 1 }));
}

// What the existing redaction would let leave the device for these tokens: each token marked
// kept or removed (with the reason the redaction gave).
export function redactionView(tokens) {
  const { tokens: kept, removed } = buildShareableTokens(tokens);
  const keptTexts = new Set(kept.map(token => token.text));
  const reasonByText = new Map(removed.map(({ index, reason }) => [index, reason]));
  // buildShareableTokens works on normalized tokens; for these simple tokens the indexes line up.
  return tokens.map((token, index) => ({
    text: token.text,
    kept: keptTexts.has(token.text) && !reasonByText.has(index),
    reason: reasonByText.get(index) ?? null,
  }));
}
