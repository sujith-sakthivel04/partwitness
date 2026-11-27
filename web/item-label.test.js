import assert from "node:assert/strict";
import test from "node:test";
import { itemLabel } from "./item-label.js";

const clean = (value, max) => String(value).slice(0, max);

test("item-N reads as Demo item N, with no version counter in the name", () => {
  assert.equal(itemLabel("item-1", clean), "Demo item 1");
  assert.equal(itemLabel("item-12", clean), "Demo item 12");
});

test("any other id is shown as it is (through the caller's sanitiser), never guessed at", () => {
  assert.equal(itemLabel("press-4", clean), "press-4");
  assert.equal(itemLabel("item-3-extra", clean), "item-3-extra");
  assert.equal(itemLabel("x".repeat(100), clean).length, 64);
  assert.equal(itemLabel(undefined, clean), "undefined");
});
