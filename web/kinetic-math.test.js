import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { SCRAMBLE_POOL, clamp, deflect, drift, follow, lerp, magnet, parallaxOffset, scramble, splitFromKey, splitFromPointer, spotlight, tilt, travel } from "./kinetic-math.js";

describe("ambient grid", () => {
  test("nodes outside the 220px field do not move, and nodes inside are pushed away from the cursor", () => {
    const far = deflect({ x: 500, y: 0 }, { x: 0, y: 0 });
    assert.deepEqual(far, { x: 500, y: 0, proximity: 0 });
    const near = deflect({ x: 100, y: 0 }, { x: 0, y: 0 });
    assert.ok(near.x > 100 && near.y === 0, "pushed along +x, away from the cursor");
    assert.ok(near.proximity > 0 && near.proximity < 1);
    const above = deflect({ x: 0, y: -50 }, { x: 0, y: 0 });
    assert.ok(above.y < -50, "pushed up when the node is above the cursor");
  });

  test("the push is largest at the cursor, never beyond the maximum, and falls to nothing at the edge", () => {
    const strong = deflect({ x: 1, y: 0 }, { x: 0, y: 0 }, { push: 22 });
    assert.ok(strong.x - 1 <= 22 + 1e-9);
    assert.equal(deflect({ x: 220, y: 0 }, { x: 0, y: 0 }).x, 220);
    assert.ok(deflect({ x: 0, y: 0 }, { x: 0, y: 0 }).proximity === 1, "a node under the cursor does not divide by zero");
  });

  test("without a cursor nothing moves", () => {
    assert.deepEqual(deflect({ x: 3, y: 4 }, null), { x: 3, y: 4, proximity: 0 });
  });

  test("the glow follows with a lag that never overshoots", () => {
    let x = 0;
    for (let i = 0; i < 60; i++) { x = follow(x, 100, 0.12); assert.ok(x <= 100); }
    assert.ok(x > 99, "after a second it has nearly arrived");
    assert.equal(follow(10, 10), 10);
    assert.equal(lerp(0, 10, 0.5), 5);
  });

  test("parallax wraps to one cell for any scroll, including negative values", () => {
    assert.equal(parallaxOffset(0, 0.15, 24), 0);
    assert.equal(parallaxOffset(160, 0.15, 24), 0);
    assert.ok(parallaxOffset(-50, 0.15, 24) >= 0 && parallaxOffset(-50, 0.15, 24) < 24);
    assert.equal(parallaxOffset(100, 1, 0), 0);
  });
});

describe("magnetic buttons and card tilt", () => {
  const rect = { left: 100, top: 100, width: 200, height: 50 };
  test("the pull is at most 5px, toward the cursor, and zero at the centre", () => {
    assert.deepEqual(magnet(rect, { x: 200, y: 125 }), { x: 0, y: 0 });
    assert.deepEqual(magnet(rect, { x: 300, y: 125 }), { x: 5, y: 0 });
    const far = magnet(rect, { x: 9999, y: -9999 });
    assert.deepEqual(far, { x: 5, y: -5 });
    assert.deepEqual(magnet({ left: 0, top: 0, width: 0, height: 0 }, { x: 5, y: 5 }), { x: 0, y: 0 });
  });

  test("the tilt is capped at 1.5 degrees and mirrors the cursor", () => {
    const middle = tilt(rect, { x: 200, y: 125 });
    assert.equal(Math.abs(middle.rx), 0);
    assert.equal(middle.ry, 0);
    const corner = tilt(rect, { x: 300, y: 150 });
    assert.equal(corner.ry, 1.5);
    assert.equal(corner.rx, -1.5);
    const outside = tilt(rect, { x: 5000, y: -5000 });
    assert.ok(Math.abs(outside.rx) <= 1.5 && Math.abs(outside.ry) <= 1.5);
  });

  test("the spotlight position is the cursor inside the card, held within its edges", () => {
    assert.deepEqual(spotlight(rect, { x: 150, y: 110 }), { x: "50px", y: "10px" });
    assert.deepEqual(spotlight(rect, { x: 0, y: 9999 }), { x: "0px", y: "50px" });
  });
});

describe("glyph scramble", () => {
  const rng = () => 0.5;
  test("it ends on exactly the final text and starts fully scrambled apart from separators", () => {
    assert.equal(scramble("PSU-0X4F-750", 1, rng), "PSU-0X4F-750");
    const start = scramble("PSU-0X4F-750", 0, rng);
    assert.equal(start.length, 12);
    assert.equal(start[3], "-");
    assert.equal(start[8], "-");
    assert.notEqual(start, "PSU-0X4F-750");
  });

  test("characters lock from the left as progress grows, and the pool is only letters and digits", () => {
    const half = scramble("SYN4471920", 0.5, rng);
    assert.equal(half.slice(0, 5), "SYN44");
    assert.ok([...half.slice(5)].every(char => SCRAMBLE_POOL.includes(char)));
    assert.equal(scramble("", 0.3, rng), "");
    assert.equal(scramble(undefined, 0.3, rng), "");
  });

  test("progress outside 0 to 1 is clamped", () => {
    assert.equal(scramble("B", 5, rng), "B");
    assert.equal(scramble("B", -5, rng).length, 1);
  });
});

describe("specimen slider and scroll drift", () => {
  test("the pointer maps to a percentage inside the slider and keys move it in steps", () => {
    const box = { left: 100, width: 400 };
    assert.equal(splitFromPointer(300, box), 50);
    assert.equal(splitFromPointer(0, box), 0);
    assert.equal(splitFromPointer(9999, box), 100);
    assert.equal(splitFromPointer(5, { left: 0, width: 0 }), 50);
    assert.equal(splitFromKey(50, "ArrowRight"), 55);
    assert.equal(splitFromKey(2, "ArrowLeft"), 0);
    assert.equal(splitFromKey(98, "ArrowUp"), 100);
    assert.equal(splitFromKey(40, "Home"), 0);
    assert.equal(splitFromKey(40, "End"), 100);
    assert.equal(splitFromKey(40, "x"), 40);
  });

  test("a block's travel runs from 0 (entering) to 1 (leaving), and its drift is symmetric and small", () => {
    assert.equal(travel({ top: 800, height: 400 }, 800), 0);
    assert.equal(travel({ top: -400, height: 400 }, 800), 1);
    assert.ok(travel({ top: 200, height: 400 }, 800) > 0 && travel({ top: 200, height: 400 }, 800) < 1);
    assert.equal(drift(0.5), 0);
    assert.equal(drift(0), 14);
    assert.equal(drift(1), -14);
    assert.equal(clamp(5, 0, 3), 3);
  });
});
