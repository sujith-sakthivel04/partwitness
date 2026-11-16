import assert from "node:assert/strict";
import test from "node:test";
import vectors from "../contracts/vectors.json" with { type: "json" };
import { createCatalogMatcher } from "./catalog.js";
import { validateProposal } from "./label-fields.js";

for (const { name, read, catalog, expect } of vectors.matcher) {
  test(`contract matcher: ${name}`, () => {
    assert.equal(createCatalogMatcher(catalog)(read).kind, expect);
  });
}

for (const { name, tokens, proposal, expect, reason } of vectors.validator) {
  test(`contract validator: ${name}`, () => {
    const run = () => validateProposal(proposal, tokens);
    if (expect === "ok") assert.doesNotThrow(run, reason);
    else {
      assert.equal(expect, "throw");
      assert.throws(run, reason ? new RegExp(reason) : undefined);
    }
  });
}
