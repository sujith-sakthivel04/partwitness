import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { LENS, ambiguityText, comparisonState, lensGeometry, pad3, readout, shortcutFor, stepStates } from "./inspect-math.js";

const box = { width: 440, height: 200 };
const natural = { width: 880, height: 400 };

describe("loupe geometry", () => {
  test("the lens is centred on the cursor and the magnified copy is shifted so the same point sits under it", () => {
    const g = lensGeometry({ x: 100, y: 60 }, box, natural);
    assert.equal(LENS.size, 170);
    assert.equal(LENS.zoom, 2.4);
    assert.deepEqual(g.lens, { x: 15, y: -25 });
    assert.equal(g.image.width, 440 * LENS.zoom);
    assert.equal(g.image.x, 82 - 100 * 2.4, "the copy is centred inside the 3px bezel");
    assert.equal(g.image.y, 82 - 60 * 2.4);
  });

  test("the coordinates are in the source image's own pixels, from the displayed position", () => {
    assert.deepEqual(lensGeometry({ x: 220, y: 100 }, box, natural).source, { x: 440, y: 200 });
    assert.deepEqual(lensGeometry({ x: 0, y: 0 }, box, natural).source, { x: 0, y: 0 });
  });

  test("a cursor past the edge samples the edge, while the lens itself keeps following the cursor; an empty box never divides by zero", () => {
    const past = lensGeometry({ x: 999, y: -5 }, box, natural);
    assert.deepEqual(past.source, { x: 880, y: 0 });
    assert.deepEqual(past.lens, { x: 999 - 85, y: -5 - 85 });
    assert.deepEqual(lensGeometry({ x: 5, y: 5 }, { width: 0, height: 0 }, natural).source, { x: 0, y: 0 });
  });

  test("the readout is zero-padded to three digits and capped", () => {
    assert.equal(pad3(7), "007");
    assert.equal(readout({ x: 142, y: 88 }), "X: 142px Y: 088px");
    assert.equal(pad3(5000), "999");
    assert.equal(pad3(-4), "000");
  });
});

describe("comparison feedback", () => {
  test("a choice that agrees with the OCR read is verified, a different one is a discrepancy; neither is an approval", () => {
    assert.equal(comparisonState("B", "B", 2).pill, "VERIFIED: REV B");
    assert.equal(comparisonState("8", "B", 2).pill, "DISCREPANCY: REV 8");
    assert.equal(comparisonState("8", "B", 2).kind, "discrepancy");
    assert.equal(comparisonState(null, "B", 2).kind, "none");
  });

  test("the bar share is real: one candidate in play out of those on screen, and the whole set before a choice", () => {
    assert.equal(comparisonState(null, "B", 2).share, 1);
    assert.equal(comparisonState("B", "B", 2).share, 0.5);
    assert.equal(comparisonState("B", "B", 0).share, 0);
    assert.match(ambiguityText(comparisonState("B", "B", 2), 2), /Candidates in play: 1 of 2\./);
    assert.match(ambiguityText(comparisonState(null, "B", 2), 2), /Candidates in play: 2 of 2\./);
  });
});

describe("stepper", () => {
  test("steps before the current beat are done, the current one is active, the rest are still to do", () => {
    assert.deepEqual(stepStates("original").map(s => s.state), ["active", "todo", "todo"]);
    assert.deepEqual(stepStates("inspect").map(s => s.state), ["done", "active", "todo"]);
    assert.deepEqual(stepStates("compare").map(s => s.state), ["done", "done", "active"]);
    assert.deepEqual(stepStates("nonsense").map(s => s.state), ["active", "todo", "todo"]);
  });
});

describe("keyboard shortcuts", () => {
  const key = (k, extra = {}) => ({ key: k, target: { tagName: "BODY" }, ...extra });
  test("b, B, 8 and Escape map to the right actions", () => {
    assert.equal(shortcutFor(key("b")), "B");
    assert.equal(shortcutFor(key("B")), "B");
    assert.equal(shortcutFor(key("8")), "8");
    assert.equal(shortcutFor(key("Escape")), "reset");
    assert.equal(shortcutFor(key("x")), null);
  });

  test("typing in a field, or with a modifier held, is left alone", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) assert.equal(shortcutFor(key("b", { target: { tagName: tag } })), null);
    assert.equal(shortcutFor(key("b", { target: { tagName: "DIV", isContentEditable: true } })), null);
    assert.equal(shortcutFor(key("b", { ctrlKey: true })), null);
    assert.equal(shortcutFor(key("8", { metaKey: true })), null);
    assert.equal(shortcutFor(key("8", { defaultPrevented: true })), null);
  });
});
