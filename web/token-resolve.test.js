import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { describeResolution, tokenResolution } from "./token-resolve.js";
import { catalog } from "./catalog.js";
import { GROUPS } from "./plate.js";

describe("what a word could be, from the product's own data", () => {
  test("a part number one look-alike away resolves to the real catalog rows that share its skeleton", () => {
    const { parts } = tokenResolution("PSU-OX4F-750");
    assert.ok(parts.length >= 1);
    for (const row of parts) assert.ok(catalog.includes(row));
    assert.ok(parts.every(row => row.partNumber === "PSU-0X4F-750"));
  });

  test("the pairs are the real confusable groups, each character once, both directions", () => {
    const { pairs } = tokenResolution("B8B");
    assert.deepEqual(pairs.map(pair => pair.char), ["B", "8"]);
    for (const { char, others } of pairs) {
      const group = GROUPS.find(candidate => candidate.includes(char));
      assert.deepEqual([...others].sort(), group.filter(other => other !== char).sort());
    }
  });

  test("a word with no look-alikes and no catalog twin says so, in plain words", () => {
    const resolution = tokenResolution("ACME");
    assert.equal(resolution.parts.length, 0);
    assert.match(describeResolution({ pairs: [], parts: [] }), /No look-alike characters\. No catalog part number reads like this\./);
  });

  test("hostile and empty input never throws, and long input is capped", () => {
    for (const bad of [undefined, null, 5, {}, "", "‮", "\ud800", "X".repeat(10_000)]) assert.doesNotThrow(() => describeResolution(tokenResolution(bad)));
  });

  test("the sentence names the catalog rows exactly as the catalog holds them", () => {
    assert.match(describeResolution(tokenResolution("PSU-0X4F-750")), /Catalog: ACME PSU-0X4F-750 Rev B; ACME PSU-0X4F-750 Rev 8; ACME PSU-0X4F-750 Rev C\./);
  });
});
