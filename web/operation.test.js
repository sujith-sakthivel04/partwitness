import assert from "node:assert/strict";
import test from "node:test";
import { applyInterpretation, startInterpretation } from "./operation.js";

const shouldNotRender = () => assert.fail("Stale result rendered");

test("drops a late result after a draft edit", () => {
  const draft = { opId: 0, draftVersion: 0 };
  const started = startInterpretation(draft);
  draft.draftVersion++;
  const logs = [];
  assert.equal(applyInterpretation(draft, started, { opId: started.opId }, shouldNotRender, line => logs.push(line)), false);
  assert.deepEqual(logs, ["PartWitness dropped interpretation: draft edited."]);
});

test("drops a late result after a newer operation starts", () => {
  const draft = { opId: 0, draftVersion: 0 };
  const previous = startInterpretation(draft);
  startInterpretation(draft);
  const logs = [];
  assert.equal(applyInterpretation(draft, previous, { opId: previous.opId }, shouldNotRender, line => logs.push(line)), false);
  assert.deepEqual(logs, ["PartWitness dropped interpretation: operation superseded."]);
});

test("applies a result whose operation and draft version still match", () => {
  const draft = { opId: 0, draftVersion: 0 };
  const started = startInterpretation(draft);
  const result = { state: "proposed", opId: started.opId };
  let applied;
  assert.equal(applyInterpretation(draft, started, result, value => { applied = value; }), true);
  assert.equal(applied, result);
});
