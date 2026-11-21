import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createSampleDesk } from "./sample-desk.js";
import { catalog, createCatalogMatcher } from "./catalog.js";

describe("the landing page's sample desk", () => {
  test("every match kind comes from the real matcher, and every candidate is a real catalog part", () => {
    const matcher = createCatalogMatcher(catalog);
    for (const row of createSampleDesk().state().rows) {
      assert.equal(row.observation.matchResult, matcher(row.fields).kind);
      for (const part of row.candidates) assert.ok(catalog.some(entry => entry.partNumber === part.partNumber && entry.revision === part.revision));
    }
  });

  test("approving decides one row, moves the revision, and cannot be repeated", () => {
    const desk = createSampleDesk();
    const first = desk.state().rows.find(row => row.candidates.length);
    assert.ok(first, "at least one sample row has candidates to choose from");
    assert.equal(desk.approve(first.opId, first.candidates[0].id), true);
    const after = desk.state();
    const decided = after.rows.find(row => row.opId === first.opId);
    assert.equal(decided.status, "decided");
    assert.equal(decided.decision.toRevision, decided.decision.fromRevision + 1);
    assert.equal(after.item.revision, 8);
    assert.equal(desk.approve(first.opId, first.candidates[0]?.id ?? "part-1"), false, "a decided row stays decided");
    assert.equal(desk.state().item.revision, 8);
  });

  test("an unknown row or part is refused and changes nothing", () => {
    const desk = createSampleDesk();
    assert.equal(desk.approve("nope", "part-1"), false);
    assert.equal(desk.approve(desk.state().rows[0].opId, "nope"), false);
    assert.equal(desk.state().rows.every(row => row.status === "pending"), true);
  });
});
