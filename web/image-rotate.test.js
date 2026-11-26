import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { mapBackBox, rotatedSize } from "./image-rotate.js";

// the forward map the canvas applies: a clockwise turn about the centre, onto a larger canvas
function turnPoint([x, y], degrees, original, turned) {
  const r = (degrees * Math.PI) / 180;
  const dx = x - original.width / 2;
  const dy = y - original.height / 2;
  return [turned.width / 2 + dx * Math.cos(r) - dy * Math.sin(r), turned.height / 2 + dx * Math.sin(r) + dy * Math.cos(r)];
}
const turnBox = (box, degrees, original, turned) => {
  const pts = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]].map(p => turnPoint(p, degrees, original, turned));
  return { x0: Math.min(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), x1: Math.max(...pts.map(p => p[0])), y1: Math.max(...pts.map(p => p[1])) };
};

describe("rotatedSize", () => {
  test("holds the whole picture at any angle", () => {
    assert.deepEqual(rotatedSize(880, 400, 0), { width: 880, height: 400 });
    assert.deepEqual(rotatedSize(880, 400, 90), { width: 400, height: 880 });
    const turned = rotatedSize(880, 400, 15);
    assert.ok(turned.width > 880 && turned.height > 400);
    assert.deepEqual(rotatedSize(880, 400, -15), turned, "the sign does not change the size");
    assert.deepEqual(rotatedSize(1, 1, 45), { width: 2, height: 2 });
  });
});

describe("mapBackBox", () => {
  const original = { width: 880, height: 400 };
  test("a box turned onto the copy and mapped back encloses the original, with only a few pixels of slack", () => {
    const box = { x0: 193, y0: 128, x1: 533, y1: 167 };
    for (const degrees of [5, -5, 10, -10, 15, -15]) {
      const turned = rotatedSize(original.width, original.height, degrees);
      const back = mapBackBox(turnBox(box, degrees, original, turned), degrees, original, turned);
      assert.ok(back.x0 <= box.x0 && back.y0 <= box.y0 && back.x1 >= box.x1 && back.y1 >= box.y1, `${degrees}: never smaller than the original`);
      // a wide box that is not itself tilted gains the height of its own tilt when enclosed again: width * sin(angle)
      const slack = (box.x1 - box.x0) * Math.sin((Math.abs(degrees) * Math.PI) / 180) + 10;
      assert.ok(box.x0 - back.x0 <= slack && box.y0 - back.y0 <= slack && back.x1 - box.x1 <= slack && back.y1 - box.y1 <= slack, `${degrees}: slack stays within ${slack}`);
    }
  });

  test("a zero angle is the identity", () => {
    assert.deepEqual(mapBackBox({ x0: 10, y0: 20, x1: 30, y1: 40 }, 0, original, original), { x0: 10, y0: 20, x1: 30, y1: 40 });
  });

  test("a box outside the original, or that cannot be mapped, comes back as null; one that sticks out is clipped", () => {
    const turned = rotatedSize(original.width, original.height, 10);
    assert.equal(mapBackBox({ x0: 0, y0: 0, x1: 2, y1: 2 }, 10, original, turned), null, "a white corner of the copy is not in the original");
    assert.equal(mapBackBox(null, 10, original, turned), null);
    assert.equal(mapBackBox({ x0: 1, y0: 1, x1: NaN, y1: 3 }, 10, original, turned), null);
    assert.equal(mapBackBox({ x0: 1, y0: 1, x1: 2, y1: 3 }, NaN, original, turned), null);
    assert.equal(mapBackBox({ x0: 1, y0: 1, x1: 2, y1: 3 }, 10, undefined, turned), null);
    const big = mapBackBox({ x0: -500, y0: -500, x1: 5000, y1: 5000 }, 10, original, turned);
    assert.deepEqual(big, { x0: 0, y0: 0, x1: 880, y1: 400 });
  });
});
