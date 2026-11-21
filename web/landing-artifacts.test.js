import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { WORN_READ, nearMiss, queueCase, staleCase, storyFacts } from "./landing-artifacts.js";
import { catalog, createCatalogMatcher } from "./catalog.js";
import { GROUPS } from "./plate.js";

const matcher = createCatalogMatcher(catalog);

describe("landing artifacts come from the product's own code", () => {
  test("the worn label's read is ambiguous in the real matcher, and its look-alike pair is a real group", () => {
    const { status, pair } = storyFacts();
    assert.equal(status.kind, matcher(WORN_READ).kind);
    assert.equal(status.kind, "AMBIGUOUS");
    assert.deepEqual(status.candidates.map(row => row.revision).sort(), ["8", "B"]);
    assert.ok(GROUPS.some(group => group.join() === pair.join()));
    assert.ok(pair.includes("B") && pair.includes("8"));
  });

  test("the decision sentence is the review view's own wording, with the revision change", () => {
    assert.match(storyFacts().ledger, /^Decided by you: ACME PSU-0X4F-750 Rev 8, revision 7 to 8$/);
  });

  test("a read one letter off is not a match: the matcher says needs review, not unique", () => {
    const miss = nearMiss();
    assert.equal(miss.kind, matcher(miss.fields).kind);
    assert.equal(miss.kind, "NEEDS_REVIEW");
    assert.equal(miss.candidates.length, 1);
  });

  test("the stale sentence is approve.js's wording", () => {
    assert.equal(staleCase().text, "Based on revision 5, current is 7. Confirm against the current revision.");
  });

  test("the queue counts come from the table's counting after a real approval", () => {
    const { counts, pills } = queueCase();
    assert.equal(counts.decided, 1);
    assert.equal(counts.pending + counts.decided, pills.length);
    assert.equal(pills.filter(pill => pill.status === "Decided").length, 1);
  });
});
