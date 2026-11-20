// Text from a document is data a stranger wrote. Before it is shown to a person who must decide
// something from it, every character that can hide, reorder or fake text becomes a visible marker
// such as ⟨U+202E⟩: controls (Cc), format characters (Cf: zero-width, bidi overrides, BOM), line and
// paragraph separators (Zl, Zp) and unpaired surrogates. Nothing else is touched, so combining marks
// and emoji stay. Display length is capped.
export const DEFAULT_MAX = 200;

const HIDDEN = /^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]$/u;

const marker = codePoint => `⟨U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}⟩`;

export function visibleText(value, { max = DEFAULT_MAX } = {}) {
  let text;
  if (typeof value === "string") text = value;
  else if (value === null || value === undefined) text = "";
  else if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") text = String(value);
  else text = `⟨${typeof value}⟩`;

  let out = "";
  let shown = 0;
  let cut = 0;
  for (const char of text) {
    if (shown >= max) { cut++; continue; }
    const code = char.codePointAt(0);
    // for...of yields a lone surrogate as a single code unit in the surrogate range.
    out += code >= 0xd800 && code <= 0xdfff ? marker(code) : HIDDEN.test(char) ? marker(code) : char;
    shown++;
  }
  return cut ? `${out}… (${cut} more characters)` : out;
}
