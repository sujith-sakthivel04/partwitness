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
    bounds: box(0, 0, 400, 1024), scale: 0.5, width: 200, height: 512, blurRects: [],
  });
  assert.throws(() => cropGeometry(400, 1024, tokens, [undefined]), /serial.*bounds/);
  assert.throws(() => cropGeometry(400, 1024, [], []), /OCR bounds/);
});
