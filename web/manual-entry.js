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
