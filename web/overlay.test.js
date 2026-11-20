import { test } from "node:test";
import assert from "node:assert/strict";
import { stripBox } from "./overlay.js";

const size = { width: 800, height: 400 };

test("a box becomes percentages of the image, so it lines up at any display size", () => {
  assert.deepEqual(stripBox({ x0: 80, y0: 40, x1: 240, y1: 80 }, size), { left: 10, top: 10, width: 20, height: 10 });
  assert.deepEqual(stripBox({ x0: 0, y0: 0, x1: 800, y1: 400 }, size), { left: 0, top: 0, width: 100, height: 100 });
});

test("a box that spills outside the image is clamped to it", () => {
  assert.deepEqual(stripBox({ x0: -50, y0: -10, x1: 900, y1: 500 }, size), { left: 0, top: 0, width: 100, height: 100 });
});

test("a missing, empty, reversed, non-numeric or off-image box gives nothing, and never throws", () => {
  for (const bad of [undefined, null, {}, { x0: 5, y0: 5, x1: 5, y1: 9 }, { x0: 9, y0: 5, x1: 5, y1: 9 }, { x0: "a", y0: 0, x1: 4, y1: 4 }, { x0: NaN, y0: 0, x1: 4, y1: 4 },
    { x0: 900, y0: 0, x1: 950, y1: 10 }, { x0: 0, y0: 500, x1: 10, y1: 600 }]) {
    assert.equal(stripBox(bad, size), null, JSON.stringify(bad));
  }
  for (const badSize of [undefined, null, {}, { width: 0, height: 10 }, { width: 10, height: -1 }, { width: NaN, height: 5 }]) {
    assert.equal(stripBox({ x0: 0, y0: 0, x1: 5, y1: 5 }, badSize), null);
  }
});
