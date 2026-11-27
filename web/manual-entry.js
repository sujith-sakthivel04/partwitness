import { PREFIX_TOKEN, onSameLine } from "./label-fields.js";
import { matchCatalog } from "./catalog.js";
import { plausibleManufacturer } from "./plausible-manufacturer.js";

// The prefixes the no-model reading looks for: the shared ones, plus PIN and SIN, which is how OCR often reads a slash in P/N and
// S/N on a small or tilted photo. Used only to find the fields; what leaves the device is still decided by PREFIX_TOKEN.
const READING_PREFIX = /^(P\/?N|PIN|REV|S\/?N|SIN|SERIAL)\s*[:=#.]?$/i;

export const manualFields = ["manufacturer", "partNumber", "revision"];

export function manualFallback(state, tokens) {
  if (state === "proposed") return null;

  function afterPrefix(initial) {
    const index = tokens.findIndex(({ text }) => READING_PREFIX.test(text) && text[0].toUpperCase() === initial);
    if (index === -1) return "";
    const words = [];
    for (const token of tokens.slice(index + 1)) {
      if (READING_PREFIX.test(token.text) || !onSameLine(tokens[index], token)) break;
      words.push(token.text);
    }
    return words.join(" ");
  }

  return {
    // A first token that is a field prefix (P/N, PN, REV, S/N) is the start of a field, never the maker: when the maker line was
    // lost (blur, glare, a crop), the maker stays empty for the person to fill in, instead of showing "P/N:" as the maker. The same
    // holds for a first word that is not plausible as a maker ("$5", "Be", a number fragment): nothing is pre-filled.
    manufacturer: tokens[0] && !READING_PREFIX.test(tokens[0].text.trim()) && plausibleManufacturer(tokens[0].text) ? tokens[0].text : "",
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
