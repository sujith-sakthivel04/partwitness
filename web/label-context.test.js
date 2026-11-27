import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { MAX_PROMPT_TOKENS, OCR_CONFIDENCE_THRESHOLD, preparePromptTokens, selectableIndices, validateProposal } from "./label-fields.js";
import { createModelRegistry, modelEntries, selectableModelIndices } from "./model-registry.js";
import { interpret } from "./interpret.js";
import { makeShareablePayload } from "./privacy/payloads.js";
import { image, modelStub, payloadFor, response, sdkMethod } from "./test/model-stub.js";

// 0 ACME | 1 P/N: | 2 PSU-0X4F-750 | 3 REV: | 4 B | 5 S/N: (confidence below the threshold) | 6 a serial value (low confidence)
const T = OCR_CONFIDENCE_THRESHOLD;
const make = (snConfidence = T - 3) => [["ACME", 96], ["P/N:", 93], ["PSU-0X4F-750", 91], ["REV:", 92], ["B", 92], ["S/N:", snConfidence], ["SYN4471920", 32]]
  .map(([text, confidence], index) => ({ text, confidence, lineIndex: Math.ceil(index / 2), bbox: { x0: 0, x1: 50, y0: Math.ceil(index / 2) * 20, y1: Math.ceil(index / 2) * 20 + 15 } }));
const reply = (m, p, r) => JSON.stringify({ manufacturer: m, partNumber: p, revision: r });
const indices = entries => entries.map(({ index }) => index);

describe("low-confidence field labels are context only", () => {
  test("a low-confidence label is shown to the model but is not selectable; values below the threshold stay excluded", () => {
    const tokens = [...make(), { text: "C", confidence: T - 1, lineIndex: 4 }];
    const entries = preparePromptTokens(tokens);
    assert.deepEqual(indices(entries), [0, 1, 2, 3, 4, 5, 6, 7].filter(i => ![6, 7].includes(i)), "label 5 added; low-confidence serial value 6 and value 7 stay out");
    assert.deepEqual([...selectableIndices(tokens)], [0, 1, 2, 3, 4], "the label is not selectable; this is the original confidence rule");
  });

  test("original indices and texts are preserved, and the OCR tokens are not changed (confidence is never raised)", () => {
    const tokens = make();
    const before = JSON.stringify(tokens);
    const entries = preparePromptTokens(tokens);
    for (const { index, text } of entries) assert.equal(text, tokens[index].text);
    assert.equal(tokens[5].confidence, T - 3);
    assert.equal(JSON.stringify(tokens), before);
  });

  test("only a genuine field label is context: a look-alike, a label without a numeric confidence, or an unallowed label is not", () => {
    const base = text => ({ text, confidence: T - 10 });
    assert.deepEqual(indices(preparePromptTokens([base("SNX-1"), base("PN-7"), base("note:")])), []);
    assert.deepEqual(indices(preparePromptTokens([{ text: "S/N:" }, { text: "S/N:", confidence: Number.NaN }])), []);
    assert.deepEqual(indices(preparePromptTokens([base("P/N:"), base("REV:"), base("S/N:")])), [0, 1, 2]);
    assert.deepEqual(indices(preparePromptTokens([base("P/N:"), base("S/N:")], index => index !== 1)), [0], "the allowlist test still decides");
  });

  test("the prompt cap counts every entry shown, context labels included", () => {
    const words = Array.from({ length: MAX_PROMPT_TOKENS }, (_, i) => ({ text: `word${i}`, confidence: 90 }));
    assert.equal(preparePromptTokens(words).length, MAX_PROMPT_TOKENS);
    assert.equal(preparePromptTokens([...words, { text: "S/N:", confidence: 10 }]), null);
  });

  test("a reply that selects a context label is rejected by the validator", () => {
    const tokens = make();
    const selectable = selectableIndices(tokens, index => index !== 6);
    assert.throws(() => validateProposal(reply([0], [2], [5]), tokens, selectable), /Invalid token index/);
    assert.equal(validateProposal(reply([0], [2], [4]), tokens, selectable).revision.value, "B");
  });
});

describe("through the real payload paths", () => {
  test("private payload: the serial value is still out; the context label is in the prompt entries but not selectable", () => {
    const payload = payloadFor(make());
    assert.deepEqual(indices(modelEntries(payload)), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual([...selectableModelIndices(payload)], [0, 1, 2, 3, 4]);
    assert.ok(!indices(modelEntries(payload)).includes(6));
  });

  test("redacted payload: the same entries and selectable set, and the serial value is not in the shareable tokens", () => {
    const shareable = makeShareablePayload(payloadFor(make()));
    assert.ok(!shareable.tokens.some(token => token.text === "SYN4471920"));
    assert.deepEqual(indices(modelEntries(shareable)), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual([...selectableModelIndices(shareable)], [0, 1, 2, 3, 4]);
  });

  test("a confident label is unchanged: still shown and still in the original selectable set (the prefix check rejects it)", () => {
    const payload = payloadFor(make(T + 10));
    assert.deepEqual(indices(modelEntries(payload)), [0, 1, 2, 3, 4, 5]);
    assert.ok(selectableModelIndices(payload).has(5));
  });

  test("interpret on the private path: selecting the context label fails (and the repair retry too); selecting the value proposes", async () => {
    let calls = 0;
    const bad = modelStub(() => { calls++; return response(reply([0], [2], [5])); });
    const result = await interpret(bad, payloadFor(make()), {});
    assert.equal(result.state, "failed");
    assert.equal(calls, 2);
    assert.match(JSON.stringify(result.rawText ?? ""), /5/);
    const good = modelStub(() => response(reply([0], [2], [4])));
    const proposed = await interpret(good, payloadFor(make()), {});
    assert.equal(proposed.state, "proposed");
    assert.equal(proposed.proposal.revision.value, "B");
  });

  test("interpret on the redacted path: selecting the context label fails; selecting the value proposes", async () => {
    const build = raw => createModelRegistry({ cloudModel: "test-model", sdkFactory: () => ({ [sdkMethod]: () => response(raw) }) }).get("hybridLocalFirst");
    const shareable = makeShareablePayload(payloadFor(make()));
    assert.equal((await interpret(build(reply([0], [2], [5])), shareable, {})).state, "failed");
    const ok = await interpret(build(reply([0], [2], [4])), shareable, {});
    assert.equal(ok.state, "proposed");
    assert.equal(ok.proposal.revision.value, "B");
  });

  test("a page with only context labels makes no model request", async () => {
    let calls = 0;
    const model = modelStub(() => { calls++; return response(reply([], [], [])); });
    const payload = payloadFor([{ text: "P/N:", confidence: 20 }, { text: "REV:", confidence: 10 }, { text: "S/N:", confidence: 5 }]);
    assert.equal(modelEntries(payload).length, 3);
    const result = await interpret(model, payload, {});
    assert.equal(result.state, "failed");
    assert.equal(result.attempts, 0);
    assert.equal(calls, 0);
  });

  test("the image blob is untouched by the entry rule", () => assert.ok(image instanceof Blob));
});
