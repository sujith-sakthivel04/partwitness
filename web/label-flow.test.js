import assert from "node:assert/strict";
import test from "node:test";
import { createCatalogMatcher, matchCatalog } from "./catalog.js";
import { validateProposal } from "./label-fields.js";

const tokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "S/N:", "SYN4471920"]
  .map(text => ({ text }));
const proposal = { manufacturer: [0], partNumber: [2], revision: [4], serialNumber: [6] };
const validate = (patch = {}) => validateProposal(JSON.stringify({ ...proposal, ...patch }), tokens);

test("reconstructs literal OCR words and preserves citations", () => {
  assert.deepEqual(validate(), {
    manufacturer: { value: "ACME", indices: [0] },
    partNumber: { value: "PSU-0X4F-750", indices: [2] },
    revision: { value: "B", indices: [4] },
    serialNumber: { value: "SYN4471920", indices: [6] },
  });
  assert.deepEqual(validate({ revision: [] }).revision, { value: "", indices: [] });
});

test("rejects malformed JSON, missing and extra keys, literals, invalid or reused indices", () => {
  for (const raw of ["not JSON", "null", "[]", '{"revision":[4]}']) {
    assert.throws(() => validateProposal(raw, tokens));
  }
  for (const patch of [
    { extra: [1] }, { revision: "B" }, { revision: ["4"] }, { revision: [-1] },
    { revision: [7] }, { revision: [4.5] }, { revision: [4, 4] },
    { revision: [4, 3] }, { revision: [2] }, { revision: [null] },
  ]) {
    assert.throws(() => validate(patch));
  }
});

const part = { manufacturer: "ACME", partNumber: "PSU-0X4F-750" };
test("both B and 8 readings keep both catalog candidates, even with an exact hit", () => {
  for (const revision of ["B", "8"]) {
    const result = matchCatalog({ ...part, revision });
    assert.equal(result.kind, "AMBIGUOUS");
    assert.deepEqual(result.candidates.map(row => row.revision), ["B", "8"]);
  }
});

test("C is unique, while unknown or missing fields give no match", () => {
  assert.equal(matchCatalog({ ...part, revision: "C" }).kind, "UNIQUE");
  assert.equal(matchCatalog({ manufacturer: " acme ", partNumber: "psu -0x4f- 750", revision: "c" }).kind, "UNIQUE");
  assert.deepEqual(matchCatalog({ ...part, revision: "X" }), { kind: "NONE", candidates: [] });
  assert.deepEqual(matchCatalog({ ...part, revision: "" }), { kind: "NONE", candidates: [] });
});

test("a single confusable row requires review and preserves the read", () => {
  const read = { ...part, partNumber: "PSU-OX4F-75O", revision: "C" };
  assert.deepEqual(matchCatalog(read), {
    kind: "NEEDS_REVIEW", read, catalogRow: { ...part, revision: "C" },
  });
});

test("a runtime-added confusable twin makes an exact hit ambiguous", () => {
  const original = { ...part, revision: "C" };
  const rows = [original];
  assert.equal(createCatalogMatcher(rows)(original).kind, "UNIQUE");
  const twin = { ...original, partNumber: "PSU-OX4F-75O" };
  rows.push(twin);
  assert.deepEqual(createCatalogMatcher(rows)(original), { kind: "AMBIGUOUS", candidates: [original, twin] });
});

test("a read of B with only revision 8 requires review", () => {
  const catalogRow = { ...part, revision: "8" };
  const read = { ...part, revision: "B" };
  assert.deepEqual(createCatalogMatcher([catalogRow])(read), { kind: "NEEDS_REVIEW", read, catalogRow });
});

test("Cyrillic and fullwidth lookalikes have no catalog bucket", () => {
  for (const read of [
    { ...part, manufacturer: "ACMЕ", revision: "C" },
    { ...part, revision: "В" }, { ...part, revision: "Ｂ" },
    { ...part, partNumber: "ＰＳＵ-0X4F-750", revision: "C" },
  ]) {
    assert.deepEqual(matchCatalog(read), { kind: "NONE", candidates: [] });
  }
});
