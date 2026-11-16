import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { validateProposal } from "./label-fields.js";

const directory = new URL("./test/fixtures/real-model/", import.meta.url);
const names = readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => entry.name);
const stems = [...new Set(names.filter(name => /\.(json|txt)$/.test(name))
  .map(name => name.replace(/(?:\.tokens\.json|\.json|\.txt)$/, "")))].sort();
const read = name => readFileSync(new URL(encodeURIComponent(name), directory), "utf8");

test("saved real-model replies pass the proposal validator", {
  skip: stems.length === 0 ? "No real model reply/token pairs saved in test/fixtures/real-model/" : false,
}, async t => {
  for (const stem of stems) {
    await t.test(stem, () => {
      const replies = [`${stem}.json`, `${stem}.txt`].filter(name => names.includes(name));
      const tokenFile = `${stem}.tokens.json`;
      assert.equal(replies.length, 1, "Save exactly one raw reply as .json or .txt.");
      assert.ok(names.includes(tokenFile), "Missing accompanying .tokens.json file.");
      let input;
      try {
        input = JSON.parse(read(tokenFile));
      } catch {
        assert.fail("Token file is not valid JSON.");
      }
      assert.ok(Array.isArray(input), "Token file must contain an array.");
      const tokens = input.map(token => typeof token === "string" ? { text: token } : token);
      assert.ok(tokens.every(token => typeof token?.text === "string"), "Each token must have text.");
      try {
        validateProposal(read(replies[0]), tokens);
      } catch (error) {
        assert.fail(error instanceof SyntaxError ? "Raw reply is not valid JSON." : "Proposal validation rejected the raw reply.");
      }
    });
  }
});
