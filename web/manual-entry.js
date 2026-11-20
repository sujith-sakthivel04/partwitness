import { PREFIX_TOKEN, onSameLine } from "./label-fields.js";
import { matchCatalog } from "./catalog.js";

export const manualFields = ["manufacturer", "partNumber", "revision"];

export function manualFallback(state, tokens) {
  if (state === "proposed") return null;

  function afterPrefix(initial) {
    const index = tokens.findIndex(({ text }) => PREFIX_TOKEN.test(text) && text[0].toUpperCase() === initial);
    if (index === -1) return "";
    const words = [];
    for (const token of tokens.slice(index + 1)) {
      if (PREFIX_TOKEN.test(token.text) || !onSameLine(tokens[index], token)) break;
      words.push(token.text);
    }
    return words.join(" ");
  }

  return {
    manufacturer: tokens[0]?.text ?? "",
    partNumber: afterPrefix("P"),
    revision: afterPrefix("R"),
  };
}

export function matchManualEntry(values) {
  return { engine: "Entered manually", match: matchCatalog(values) };
}

// The same limits the Firestore rules enforce on an observation. A longer value must never reach
// the outbox, where the rules would reject it later as a confusing "Not synced" row.
export const MANUAL_LIMITS = Object.freeze({ manufacturer: 60, partNumber: 40, revision: 12 });

const LABELS = { manufacturer: "Manufacturer", partNumber: "Part number", revision: "Revision" };

// Cuts each value to its limit. Returns the values and a sentence naming what was cut, or "".
export function clampManual(values) {
  const out = { ...values };
  const cut = [];
  for (const name of manualFields) {
    const value = typeof out[name] === "string" ? out[name] : "";
    if (value.length > MANUAL_LIMITS[name]) {
      // Do not split a surrogate pair in half.
      let end = MANUAL_LIMITS[name];
      const code = value.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end--;
      out[name] = value.slice(0, end);
      cut.push(`${LABELS[name]} to ${MANUAL_LIMITS[name]} characters`);
    } else {
      out[name] = value;
    }
  }
  return { values: out, message: cut.length ? `Text was too long and was cut: ${cut.join(", ")}.` : "" };
}
