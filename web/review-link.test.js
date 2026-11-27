import assert from "node:assert/strict";
import test from "node:test";
import { parseReviewLink, reviewLink } from "./review-link.js";

test("the link carries the item and the observation, and reads back the same", () => {
  const link = reviewLink("item-3", "0123abcd-4567");
  assert.equal(link, "/review.html?item=item-3&op=0123abcd-4567");
  assert.deepEqual(parseReviewLink(link.slice(link.indexOf("?"))), { itemId: "item-3", opId: "0123abcd-4567" });
});

test("hostile or malformed values are ignored, never used", () => {
  assert.equal(reviewLink("item 1", "x"), "/review.html");
  assert.equal(reviewLink("<script>", "x"), "/review.html");
  assert.equal(reviewLink("item-1", "a/b"), "/review.html?item=item-1");
  for (const search of ["?item=" + "a".repeat(65), "?item=../x", "?item=a%20b", "?item=%3Cb%3E&op=%00", "?item=&op=", "", undefined, null, 5]) {
    assert.deepEqual(parseReviewLink(search), { itemId: null, opId: null }, String(search));
  }
  assert.deepEqual(parseReviewLink("?item=item-2&op=bad/op"), { itemId: "item-2", opId: null });
});
