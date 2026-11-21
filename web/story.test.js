import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { stepAt } from "./story.js";

describe("the scroll story", () => {
  test("the step is the last one whose top has passed the middle of the viewport", () => {
    const rects = tops => tops.map(top => ({ top }));
    assert.equal(stepAt(rects([900, 1400, 1900, 2400]), 800), 1, "nothing has reached the middle: step 1");
    assert.equal(stepAt(rects([-300, 300, 1000, 1500]), 800), 2);
    assert.equal(stepAt(rects([-900, -400, -100, 390]), 800), 4);
    assert.equal(stepAt(rects([-900, -400, -100, 401]), 800), 3);
    assert.equal(stepAt([], 800), 1);
  });
});
