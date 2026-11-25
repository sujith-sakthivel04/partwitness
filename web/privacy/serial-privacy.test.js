// What happens to a serial number when OCR gets its label wrong, or misses it altogether. Two promises:
//   1. no serial text is in the tokens that may leave the device (ShareablePayload), and
//   2. the serial's pixels are hidden in the shared crop (cropGeometry's blur rectangles, and once the crop keeps only
//      allowlisted words, everything that is not a kept word).
import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { cropGeometry } from "./crop.js";
import { makePrivatePayload, makeShareablePayload } from "./payloads.js";
import { normalizeTokens } from "./redact.js";

const image = new Blob(["x"], { type: "image/png" });
const W = 880;
const H = 400;
const bbox = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

// A label as OCR reports it: [text, line, box]. The serial prefix and value are the parts under test.
function label(prefixWords, serialValue) {
  const rows = [
    ["ACME", 0, bbox(47, 39, 195, 77)],
    ["P/N:", 1, bbox(51, 129, 144, 166)], ["PSU-0X4F-750", 1, bbox(195, 128, 533, 167)],
    ["REV:", 2, bbox(51, 217, 164, 254)], ["C", 2, bbox(213, 216, 245, 254)],
  ];
  let x = 49;
  for (const word of prefixWords) { rows.push([word, 3, bbox(x, 303, x + 22 * word.length, 342)]); x += 22 * word.length + 10; }
  const serialBox = bbox(193, 303, 490, 342);
  if (serialValue !== null) rows.push([serialValue, 3, serialBox]);
  return { tokens: normalizeTokens(rows.map(([text, lineIndex, box]) => ({ text, confidence: 90, lineIndex, bbox: box }))), serialBox };
}

// Is any part of this source-pixel rectangle still visible in the shared crop? A point is hidden when it is inside a blur
// rectangle, or, when the geometry says which areas to keep, when it is outside all of them.
function visibleParts(geometry, rect) {
  const { bounds, width, height, blurRects, keepRects } = geometry;
  const toX = x => ((x - bounds.x0) * width) / (bounds.x1 - bounds.x0);
  const toY = y => ((y - bounds.y0) * height) / (bounds.y1 - bounds.y0);
  const inside = (list, x, y) => list.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  const visible = [];
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 2; j++) {
      const sx = rect.x0 + ((rect.x1 - rect.x0) * i) / 6 - (i === 6 ? 0.5 : 0);
      const sy = rect.y0 + ((rect.y1 - rect.y0) * j) / 2 - (j === 2 ? 0.5 : 0);
      if (sx < bounds.x0 || sx >= bounds.x1 || sy < bounds.y0 || sy >= bounds.y1) continue; // not in the crop at all
      const x = toX(sx);
      const y = toY(sy);
      const hidden = inside(blurRects, x, y) || (keepRects && !inside(keepRects, x, y));
      if (!hidden) visible.push([Math.round(sx), Math.round(sy)]);
    }
  }
  return visible;
}

function shared(tokens) {
  const payload = makeShareablePayload(makePrivatePayload(image, tokens));
  return { payload, geometry: cropGeometry(W, H, tokens, payload.removed.map(({ index }) => tokens[index].bbox)) };
}

const PREFIXES = [["SIN:"], ["S1N:"], ["5/N:"], ["SN"], ["S.N."], ["SERIAL", "NO"], ["S/N:"], ["SERIAL"]];
const SERIALS = ["SYN4471920", "7X92-AB4410", "KT20260045", "00418-221", "QJ5W8-ZR21"];

describe("a serial the OCR read, whatever it did to the prefix and whatever the serial looks like", () => {
  for (const prefix of PREFIXES) {
    for (const serial of SERIALS) {
      test(`prefix ${JSON.stringify(prefix.join(" "))}, serial ${serial}`, () => {
        const { tokens, serialBox } = label(prefix, serial);
        const { payload, geometry } = shared(tokens);
        assert.ok(!JSON.stringify(payload.tokens).includes(serial), "no serial text in the shareable tokens");
        assert.deepEqual(visibleParts(geometry, serialBox), [], "the serial's pixels are hidden in the crop");
      });
    }
  }
});

describe("a serial the OCR did not detect at all", () => {
  // The prefix was read, the value was not (no token for it), and a later word makes the crop rectangle cover its place.
  const missed = () => {
    const { tokens, serialBox } = label(["S/N:"], null);
    tokens.push({ text: "MFG", confidence: 90, lineIndex: 4, bbox: bbox(49, 352, 160, 388) });
    return { tokens, serialBox };
  };

  test("its place is inside the crop rectangle", () => {
    const { tokens, serialBox } = missed();
    const { geometry } = shared(tokens);
    assert.ok(serialBox.x0 >= geometry.bounds.x0 && serialBox.x1 <= geometry.bounds.x1 && serialBox.y0 >= geometry.bounds.y0 && serialBox.y1 <= geometry.bounds.y1);
  });

  test("none of its pixels may be visible in the shared crop", { todo: "known failing: fixed by the allowlist crop (item 2)" }, () => {
    const { tokens, serialBox } = missed();
    const { geometry } = shared(tokens);
    assert.deepEqual(visibleParts(geometry, serialBox), [], "pixels OCR never found must not survive in the crop");
  });
});
