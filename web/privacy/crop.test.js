import assert from "node:assert/strict";
import test from "node:test";
import { cropGeometry } from "./crop.js";

const box = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

test("crop bounds enclose OCR words and clip padding at image edges", () => {
  const result = cropGeometry(150, 120, [{ bbox: box(1, 20, 55, 40) }, { bbox: box(90, 70, 149, 100) }], []);
  assert.deepEqual(result.bounds, box(0, 12, 150, 108));
  assert.equal(result.scale, 1);
  assert.deepEqual([result.width, result.height], [150, 96]);
});

test("serial blur rectangle is padded and mapped to scaled crop coordinates", () => {
  const result = cropGeometry(1000, 800, [{ bbox: box(0, 0, 1000, 800) }], [box(108, 108, 192, 192)]);
  assert.equal(result.scale, 0.512);
  assert.deepEqual([result.width, result.height], [512, 410]);
  assert.deepEqual(result.blurRects, [{ x: 51, y: 51, width: 52, height: 52 }]);
});

test("portrait geometry caps the long edge and rejects missing redaction coordinates", () => {
  const tokens = [{ bbox: box(0, 0, 400, 1024) }];
  assert.deepEqual(cropGeometry(400, 1024, tokens, []), {
    bounds: box(0, 0, 400, 1024), scale: 0.5, width: 200, height: 512, blurRects: [], keepRects: [],
  });
  assert.throws(() => cropGeometry(400, 1024, tokens, [undefined]), /serial.*bounds/);
  assert.throws(() => cropGeometry(400, 1024, [], []), /OCR bounds/);
});

test("only the padded boxes of the kept words keep their pixels, in scaled crop coordinates", () => {
  const all = [{ bbox: box(0, 0, 1000, 800) }];
  const result = cropGeometry(1000, 800, all, [], [{ text: "ACME", bbox: box(108, 108, 192, 192) }]);
  assert.deepEqual(result.keepRects, [{ x: 51, y: 51, width: 52, height: 52 }], "same padding and mapping as a serial blur rectangle");
});

test("kept words are clipped to the crop, and words with no usable box keep nothing", () => {
  const tokens = [{ bbox: box(10, 10, 90, 50) }];
  const result = cropGeometry(100, 60, tokens, [], [{ text: "A", bbox: box(0, 0, 20, 20) }, { text: "B" }, { text: "C", bbox: box(50, 50, 40, 40) }, { text: "D", bbox: box(95, 40, 200, 90) }]);
  for (const rect of result.keepRects) {
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= result.width && rect.y + rect.height <= result.height);
  }
  assert.equal(result.keepRects.length, 2, "the two words with real boxes");
});

test("with no kept words (the default) the whole crop is masked", () => {
  assert.deepEqual(cropGeometry(100, 60, [{ bbox: box(10, 10, 90, 50) }], []).keepRects, []);
});

test("the crop rectangle is still the union of every OCR word, whatever is kept", () => {
  const tokens = [{ bbox: box(10, 10, 40, 20) }, { bbox: box(60, 30, 90, 50) }];
  const withKept = cropGeometry(100, 60, tokens, [], [tokens[0]]);
  const without = cropGeometry(100, 60, tokens, []);
  assert.deepEqual(withKept.bounds, without.bounds);
  assert.deepEqual([withKept.width, withKept.height], [without.width, without.height]);
});
