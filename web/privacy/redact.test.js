import assert from "node:assert/strict";
import test from "node:test";
import { buildShareableTokens, normalizeTokens } from "./redact.js";

const words = text => text.split(" ").map(text => ({ text }));
const kept = text => buildShareableTokens(words(text)).tokens.map(token => token.text);

test("merged prefixes split their boxes at the value and preserve OCR metadata", () => {
  for (const text of ["S/N:SYN4471920", "SERIAL=ABC123", "P/N#PART", "REV.B"]) {
    const [prefix, value] = normalizeTokens([{ text, lineIndex: 1, bbox: { x0: 0, y0: 3, x1: text.length * 10, y1: 13 } }]);
    assert.equal(prefix.text + value.text, text);
    assert.equal(prefix.bbox.x1, prefix.text.length * 10);
    assert.equal(value.bbox.x0, prefix.bbox.x1);
    assert.equal(value.lineIndex, 1);
  }
});

test("serial context overrides catalog similarity with merged and separate labels", () => {
  assert.deepEqual(kept("ACME S/N:SYN4471920"), ["ACME", "S/N:"]);
  assert.deepEqual(kept("ACME SERIAL PSU-0X4F-750"), ["ACME", "SERIAL"]);
  assert.deepEqual(kept("S/N : PSU-0X4F-750"), ["S/N"]);
  assert.deepEqual(buildShareableTokens(words("SERIAL=B")).removed, [{ index: 1, reason: "serial-like" }]);
  const nested = normalizeTokens(words("SERIAL:P/N:PSU-0X4F-750"));
  assert.deepEqual(normalizeTokens(nested), nested);
  assert.deepEqual(buildShareableTokens(nested).tokens, [{ text: "SERIAL:" }]);
});

test("an unrelated bare ten-character code is removed without including its text", () => {
  assert.deepEqual(buildShareableTokens(words("ACME X8Y7K3L2M9")).removed,
    [{ index: 1, reason: "not-catalog-like" }]);
});

test("catalog prefixes, worn B/8 revisions and two-edit catalog values are allowed", () => {
  for (const rev of ["B", "8"]) {
    assert.deepEqual(kept(`ACME P/N:PSU-OX4F-75O REV#${rev} S/N:SYN4471920`),
      ["ACME", "P/N:", "PSU-OX4F-75O", "REV#", rev, "S/N:"]);
  }
  assert.deepEqual(kept("ACXX PZA-0X4F-750"), ["ACXX", "PZA-0X4F-750"]);
});

test("20 generated serial-like strings never survive the shareable allowlist", () => {
  for (let index = 0; index < 20; index++) {
    const serial = `XQ${(267134 + index * 71).toString(36).toUpperCase()}9KM77`;
    for (const input of [`ACME SERIAL=${serial}`, `ACME S/N ${serial}`, `ACME ${serial}`]) {
      const result = buildShareableTokens(words(input));
      assert.ok(result.removed.length);
      assert.ok(!JSON.stringify(result).includes(serial));
    }
  }
});
