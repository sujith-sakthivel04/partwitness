import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalJson, hashedFields, payloadHash } from "./hash.js";

const vectors = JSON.parse(readFileSync(new URL("../../contracts/canonical-vectors.json", import.meta.url), "utf8"));

for (const { name, inputJson, expected } of vectors.canonical) {
  test(`canonical vector: ${name}`, () => {
    assert.equal(canonicalJson(JSON.parse(inputJson)), expected);
  });
}

for (const { name, inputJson } of vectors.rejects) {
  test(`canonical vector rejects: ${name}`, () => {
    assert.throws(() => canonicalJson(JSON.parse(inputJson)), TypeError);
  });
}

test("canonical JSON rejects undefined, NaN, functions and class instances", () => {
  assert.throws(() => canonicalJson({ a: undefined }), TypeError);
  assert.throws(() => canonicalJson(NaN), TypeError);
  assert.throws(() => canonicalJson(() => 1), TypeError);
  assert.throws(() => canonicalJson(new Date()), TypeError);
});

const byName = new Map(vectors.observation.map(vector => [vector.name, vector]));
for (const { name, observation, canonical, payloadHash: expected, sameHashAs } of vectors.observation) {
  test(`payloadHash vector: ${name}`, async () => {
    assert.equal(canonicalJson(hashedFields(observation)), canonical);
    assert.equal(await payloadHash(observation), expected);
    if (sameHashAs) assert.equal(expected, byName.get(sameHashAs).payloadHash);
  });
}

test("payloadHash changes when a hashed field changes", async () => {
  const [{ observation, payloadHash: base }] = vectors.observation;
  assert.notEqual(await payloadHash({ ...observation, partNumber: "PSU-0X4F-751" }), base);
  assert.notEqual(await payloadHash({ ...observation, tokenRefs: [0, 1] }), base);
});
