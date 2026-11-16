import { PREFIX_TOKEN } from "../label-fields.js";

export const DEFAULT_SERIAL_PATTERN = /^SYN\d+$/i;

/**
 * @param {Array<{text: string}>} tokens
 * @param {RegExp} [serialPattern]
 */
export function redactTokens(tokens, serialPattern = DEFAULT_SERIAL_PATTERN) {
  const pattern = new RegExp(serialPattern.source, serialPattern.flags.replace(/[gy]/g, ""));
  const kept = [];
  const removed = [];
  for (const [index, token] of tokens.entries()) {
    const previous = tokens[index - 1]?.text.trim();
    if (previous && PREFIX_TOKEN.test(previous) && previous[0].toUpperCase() === "S") {
      removed.push({ index, reason: "serial-prefix" });
    } else if (pattern.test(token.text.trim())) {
      removed.push({ index, reason: "serial-pattern" });
    } else {
      kept.push(token);
    }
  }
  return { tokens: kept, removed };
}
