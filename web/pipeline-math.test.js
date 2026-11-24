import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { layerOpacities, phaseFor, phaseProgress, progressThrough, stageTilt } from "./pipeline-math.js";

describe("pipeline scroll maths", () => {
  test("progress runs from 0 at the top of the section to 1 when the pinned travel is used up", () => {
    const vh = 800;
    assert.equal(progressThrough({ top: 100, height: 1760 }, vh), 0);
    assert.equal(progressThrough({ top: 0, height: 1760 }, vh), 0);
    assert.equal(progressThrough({ top: -480, height: 1760 }, vh), 0.5);
    assert.equal(progressThrough({ top: -960, height: 1760 }, vh), 1);
    assert.equal(progressThrough({ top: -5000, height: 1760 }, vh), 1);
    assert.equal(progressThrough({ top: 0, height: 500 }, vh), 0, "a section shorter than the viewport never scrubs");
  });

  test("the phases are 0 to 33%, 33% to 66% and 66% to 100%", () => {
    assert.equal(phaseFor(0), 1);
    assert.equal(phaseFor(0.329), 1);
    assert.equal(phaseFor(0.34), 2);
    assert.equal(phaseFor(0.66), 2);
    assert.equal(phaseFor(0.67), 3);
    assert.equal(phaseFor(1), 3);
  });

  test("inside a phase only its layer shows; across a boundary the two cross-fade and always sum to one", () => {
    assert.deepEqual(layerOpacities(0.1), [1, 0, 0]);
    assert.deepEqual(layerOpacities(0.5), [0, 1, 0]);
    assert.deepEqual(layerOpacities(0.9), [0, 0, 1]);
    const mid = layerOpacities(1 / 3);
    assert.ok(mid[0] > 0 && mid[1] > 0 && Math.abs(mid[0] + mid[1] + mid[2] - 1) < 0.01);
    for (let p = 0; p <= 1; p += 0.01) {
      const o = layerOpacities(p);
      assert.ok(Math.abs(o[0] + o[1] + o[2] - 1) < 0.01, `at ${p}`);
    }
  });

  test("progress within a phase restarts at each boundary", () => {
    assert.equal(phaseProgress(0), 0);
    assert.ok(phaseProgress(0.1) > 0 && phaseProgress(0.1) < 1);
    assert.equal(phaseProgress(1 / 3), 0);
    assert.equal(phaseProgress(1), 1);
  });

  test("the stage tilt stays small and moves with scroll and pointer", () => {
    const a = stageTilt(0);
    const b = stageTilt(1);
    assert.notDeepEqual(a, b);
    for (const t of [a, b, stageTilt(0.5, { x: 5, y: -5 })]) assert.ok(Math.abs(t.rx) <= 12 && Math.abs(t.ry) <= 12);
  });
});
