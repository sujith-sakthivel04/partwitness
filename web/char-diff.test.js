import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MAX_COMPARED, compareText, describeDiff } from "./char-diff.js";
import { GROUPS } from "./plate.js";

const kinds = (a, b) => compareText(a, b).map(cell => cell.kind);

describe("compareText", () => {
  test("identical text is all 'same', ignoring letter case", () => {
    assert.deepEqual(kinds("PSU-0X4F", "PSU-0X4F"), Array(8).fill("same"));
    assert.deepEqual(kinds("abc", "ABC"), ["same", "same", "same"]);
  });

  test("the brief's example: B against 8 is a look-alike, B against C is a plain difference", () => {
    assert.deepEqual(kinds("B", "8"), ["lookalike"]);
    assert.deepEqual(kinds("B", "C"), ["different"]);
  });

  test("every pair of characters in every confusable group is a look-alike, both ways", () => {
    for (const group of GROUPS) {
      for (const a of group) for (const b of group) {
        assert.equal(compareText(a, b)[0].kind, a === b ? "same" : "lookalike", `${a} against ${b}`);
      }
    }
  });

  test("characters from different groups, or outside every group, are plain differences", () => {
    assert.equal(compareText("B", "O")[0].kind, "different");
    assert.equal(compareText("S", "2")[0].kind, "different");
    assert.equal(compareText("P", "F")[0].kind, "different");
  });

  test("a length difference shows the extra characters as missing on the short side", () => {
    assert.deepEqual(compareText("AB", "A"), [
      { observed: "A", candidate: "A", kind: "same" },
      { observed: "B", candidate: null, kind: "missing" },
    ]);
    assert.deepEqual(kinds("", "XY"), ["missing", "missing"]);
  });

  test("a real read against its catalog neighbours points at the doubt", () => {
    assert.deepEqual(kinds("PSU-0X4F-750", "PSU-0X4F-750"), Array(12).fill("same"));
    const revision = compareText("B", "8");
    assert.equal(revision[0].kind, "lookalike");
    const part = compareText("P5U-OX4F-750", "PSU-0X4F-750");
    assert.deepEqual(part.map(cell => cell.kind).filter(kind => kind !== "same"), ["lookalike", "lookalike"]);
  });

  test("astral characters count as one character, and hostile input never throws", () => {
    assert.equal(compareText("😀", "😀")[0].kind, "same");
    assert.equal(compareText("😀A", "A").length, 2);
    for (const bad of [undefined, null, 5, {}, [], "‮", "\ud800"]) assert.doesNotThrow(() => compareText(bad, bad));
  });

  test("long strings are capped so a hostile 10,000-character field costs nothing", () => {
    assert.equal(compareText("A".repeat(10_000), "A".repeat(10_000)).length, MAX_COMPARED);
  });

  test("the input is not changed and the result is deterministic", () => {
    const first = compareText("B8", "8B");
    assert.deepEqual(compareText("B8", "8B"), first);
  });
});

describe("describeDiff", () => {
  test("says in words where the characters can be mistaken, and where they plainly differ", () => {
    const text = describeDiff([["Revision", "B", "8"], ["Part number", "PSU-1", "PSU-2"]]);
    assert.match(text, /Revision: B against 8 can be mistaken for each other/);
    assert.match(text, /Part number differs at 1 place/);
  });

  test("says so when everything matches", () => {
    assert.equal(describeDiff([["Revision", "B", "b"]]), "Every character matches");
  });
});
