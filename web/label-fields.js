import prompt from "../contracts/prompt-v1.json" with { type: "json" };
import { PREFIX_TOKEN, isSerialToken } from "./privacy/redact.js";
export { PREFIX_TOKEN };

export const fieldNames = ["manufacturer", "partNumber", "revision"];
export const OCR_CONFIDENCE_THRESHOLD = 60;
export const MAX_PROMPT_TOKENS = 80;
export const fieldLabels = {
  manufacturer: "Manufacturer", partNumber: "Part number", revision: "Revision",
};

export const indexSchema = {
  type: "object",
  properties: Object.fromEntries(fieldNames.map(name => [
    name, { type: "array", items: { type: "integer" } },
  ])),
  required: fieldNames,
};

export function preparePromptTokens(tokens, allowed = () => true) {
  const entries = tokens.flatMap(({ text, confidence }, index) =>
    confidence >= OCR_CONFIDENCE_THRESHOLD && allowed(index) ? [{ index, text }] : [],
  );
  return entries.length > MAX_PROMPT_TOKENS ? null : entries;
}

export function interpretationPrompt(entries, retry = false) {
  return [
    ...prompt.capture,
    retry ? prompt.retry : "",
    JSON.stringify(entries),
  ].filter(Boolean).join("\n");
}

export function onSameLine(anchor, token) {
  if (!anchor?.bbox || !token.bbox) return true;
  if (anchor.lineIndex != null && token.lineIndex != null) return anchor.lineIndex === token.lineIndex;
  return Math.max(anchor.bbox.y0, token.bbox.y0) < Math.min(anchor.bbox.y1, token.bbox.y1);
}

export function validateProposal(raw, tokens, allowedIndices, { redacted = false } = {}) {
  const proposal = JSON.parse(raw);
  if (!proposal || Array.isArray(proposal) || typeof proposal !== "object" ||
      Object.keys(proposal).length !== fieldNames.length ||
      !fieldNames.every(name => Object.hasOwn(proposal, name))) {
    throw new Error("Expected exactly three field keys with index arrays.");
  }
  const used = new Set();
  return Object.fromEntries(fieldNames.map(name => {
    const indices = proposal[name];
    if (!Array.isArray(indices)) throw new Error(`${name} must be an index array.`);
    let lineAnchor;
    const words = indices.map((index, position) => {
      if (!Number.isInteger(index) || Object.is(index, -0) || index < 0 || index >= tokens.length ||
          used.has(index) || (allowedIndices && !allowedIndices.has(index)) ||
          (position > 0 && index !== indices[position - 1] + 1)) {
        throw new Error(`Invalid token index for ${name} at position ${position}.`);
      }
      const token = tokens[index];
      if (PREFIX_TOKEN.test(token.text)) throw new Error(`Prefix token cannot be selected for ${name}.`);
      if (!redacted && isSerialToken(tokens, index)) {
        throw new Error(`Serial token cannot be selected for ${name}.`);
      }
      if (!onSameLine(lineAnchor, token)) throw new Error(`Tokens for ${name} must be on the same line.`);
      if (token.bbox) lineAnchor ??= token;
      used.add(index);
      return token.text;
    });
    return [name, { indices, value: words.join(" ") }];
  }));
}
