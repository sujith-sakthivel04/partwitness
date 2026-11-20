import { catalog as seededCatalog, normalize, skeleton } from "../catalog.js";

export const PREFIX_TOKEN = /^(P\/?N|REV|S\/?N|SERIAL)\s*[:=#.]?$/i;
const SERIAL_PREFIX = /^(S\/?N|SERIAL)\s*[:=#.]?$/i;
const MERGED = /^(P\/?N|REV|S\/?N|SERIAL)\s*[:=#.]\s*(\S.+|\S)$/i;
const SERIAL_PATTERN = /^SYN\d+$/i;

// For each token: does the nearest earlier token that is not bare punctuation read S/N or SERIAL?
// Computed once per token list, because walking back from every token made a page of 10,000
// colons quadratic (7 s). A cache entry is reused only while the list has the same length.
const serialPrefixCache = new WeakMap();

function serialPrefixFlags(tokens) {
  const cached = serialPrefixCache.get(tokens);
  if (cached?.length === tokens.length) return cached.flags;
  const flags = new Array(tokens.length);
  let nearest = "";
  for (let i = 0; i < tokens.length; i++) {
    flags[i] = SERIAL_PREFIX.test(nearest);
    const text = tokens[i]?.text.trim() ?? "";
    if (!/^[:=#.]$/.test(text)) nearest = text;
  }
  serialPrefixCache.set(tokens, { length: tokens.length, flags });
  return flags;
}

function followsSerialPrefix(tokens, index) {
  return index > 0 && serialPrefixFlags(tokens)[index] === true;
}

export function normalizeTokens(tokens) {
  return tokens.flatMap((token, index) => {
    const text = token.text.trim();
    if (followsSerialPrefix(tokens, index)) return [{ ...token, text }];
    const match = MERGED.exec(text);
    if (!match) return [{ ...token, text }];
    const value = match[2];
    const offset = text.length - value.length;
    const prefix = { ...token, text: text.slice(0, offset).trimEnd() };
    const suffix = { ...token, text: value };
    if (token.bbox) {
      const { x0, x1 } = token.bbox;
      const split = x0 + (x1 - x0) * offset / text.length;
      prefix.bbox = { ...token.bbox, x1: split };
      suffix.bbox = { ...token.bbox, x0: split };
    }
    return [prefix, suffix];
  });
}

export function isSerialToken(tokens, index) {
  const { text } = tokens[index];
  return followsSerialPrefix(tokens, index) ||
    SERIAL_PREFIX.test(MERGED.exec(text)?.[1] ?? "") || SERIAL_PATTERN.test(text);
}

function withinTwo(left, right) {
  if (Math.abs(left.length - right.length) > 2) return false;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const row = [i];
    for (let j = 1; j <= right.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1,
        previous[j - 1] + Number(left[i - 1] !== right[j - 1]));
    }
    previous = row;
  }
  return previous[right.length] <= 2;
}

export function buildShareableTokens(input, catalog = seededCatalog) {
  const values = [...new Set(catalog.flatMap(row =>
    [row.manufacturer, row.partNumber, row.revision].map(normalize),
  ))].filter(Boolean);
  const tokenList = normalizeTokens(input);
  const tokens = [];
  const removed = [];
  for (const [index, token] of tokenList.entries()) {
    const value = normalize(token.text);
    if (isSerialToken(tokenList, index)) {
      removed.push({ index, reason: "serial-like" });
    } else if (PREFIX_TOKEN.test(token.text) || (value && values.some(candidate =>
      skeleton(value) === skeleton(candidate) || withinTwo(value, candidate)))) {
      tokens.push(token);
    } else {
      removed.push({ index, reason: "not-catalog-like" });
    }
  }
  return { tokens, removed };
}
