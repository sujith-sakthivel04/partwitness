import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { validateProposal } from "./label-fields.js";
import { FAILURE_CATEGORIES, classifyReply, diagnosticSummary, formatDiagnostics, indicesOf, renderTable, retainSerialLabels } from "../scripts/measure-table.mjs";
import { readFileSync } from "node:fs";
import { buildShareableTokens } from "./privacy/redact.js";
import { OCR_CONFIDENCE_THRESHOLD, selectableIndices } from "./label-fields.js";

const CANARY = "MODEL-CANARY-SYN4471920 free text";
const word = (text, line, i) => ({ text, confidence: 90, lineIndex: line, bbox: { x0: i * 10, y0: line * 10, x1: i * 10 + 8, y1: line * 10 + 5 } });
// 0 ACME | 1 P/N: | 2 PSU-0X4F-750 | 3 REV: | 4 C | 5 S/N: | 6 SYN4471920   (index 3 on a line of its own with 4)
const TOKENS = [["ACME", 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2], ["S/N:", 3], ["SYN4471920", 3]].map(([t, l], i) => word(t, l, i));
const ALLOWED = new Set([0, 2, 4]);
const classify = (raw, allowed = ALLOWED) => classifyReply(raw, {
  validate: text => validateProposal(text, TOKENS, allowed, { redacted: false }),
  tokenCount: TOKENS.length, allowed,
});
const reply = (m, p, r) => JSON.stringify({ manufacturer: m, partNumber: p, revision: r });

describe("classifyReply: each category, using the app's own validateProposal", () => {
  test("a reply that passes is valid", () => assert.equal(classify(reply([0], [2], [4])).category, "valid"));
  test("not-json", () => assert.equal(classify("this is not json").category, "not-json"));
  test("keys: not an object with exactly the three keys", () => {
    assert.equal(classify('{"manufacturer":[0]}').category, "keys");
    assert.equal(classify("[1,2]").category, "keys");
    assert.equal(classify("null").category, "keys");
  });
  test("not-array", () => assert.equal(classify('{"manufacturer":0,"partNumber":[2],"revision":[4]}').category, "not-array"));
  test("bad-index: negative, fractional, out of range, minus zero", () => {
    for (const bad of ["[-1]", "[1.5]", "[99]", "[-0]", '["0"]']) assert.equal(classify(`{"manufacturer":${bad},"partNumber":[2],"revision":[4]}`).category, "bad-index", bad);
  });
  test("reused: the same token in two fields", () => assert.equal(classify(reply([0], [0], [4])).category, "reused"));
  test("not-allowed: an index the model may not use (a removed token)", () => assert.equal(classify(reply([0], [2], [6]), ALLOWED).category, "not-allowed"));
  test("non-consecutive: [0, 2]", () => assert.equal(classify(reply([0, 2], [], [4]), new Set([0, 1, 2, 3, 4, 5, 6])).category, "non-consecutive"));
  test("prefix: a P/N: token", () => assert.equal(classify(reply([0], [1], [4]), new Set([0, 1, 2, 3, 4, 5, 6])).category, "prefix"));
  test("serial: the value after S/N:", () => assert.equal(classify(reply([0], [2], [6]), new Set([0, 2, 4, 6])).category, "serial"));
  test("line: tokens on different lines in one field", () => {
    const two = [word("AAAA", 0, 0), word("BBBB", 1, 1)];
    const all = new Set([0, 1]);
    const result = classifyReply(reply([0, 1], [], []), { validate: text => validateProposal(text, two, all, { redacted: false }), tokenCount: 2, allowed: all });
    assert.equal(result.category, "line");
  });

  test("the order matches validateProposal: the first problem found is the one named", () => {
    assert.equal(classify(reply([99], [0], [0])).category, "bad-index");
    assert.equal(classify(reply([2], [2], [99])).category, "reused");
  });

  test("an error with an unfamiliar message is 'other', never its text", () => {
    const result = classifyReply("{}", { validate() { throw new Error(CANARY); }, tokenCount: 7, allowed: ALLOWED });
    assert.equal(result.category, "other");
    assert.ok(!JSON.stringify(result).includes("CANARY"));
  });
});

describe("indicesOf keeps whole numbers under the three field names and nothing else", () => {
  test("drops strings, nesting, extra keys and long lists", () => {
    const text = JSON.stringify({ manufacturer: [0, CANARY, [1], 2.5, null], partNumber: Array.from({ length: 40 }, (_, i) => i), revision: "no", extra: CANARY });
    const out = indicesOf(text);
    assert.deepEqual(out.manufacturer, [0]);
    assert.equal(out.partNumber.length, 12);
    assert.ok(!("revision" in out) && !("extra" in out));
    assert.ok(!JSON.stringify(out).includes("CANARY"));
  });
  test("null for anything that is not an object with arrays", () => {
    for (const bad of ["x", "[1]", "null", "7", '{"a":1}', ""]) assert.equal(indicesOf(bad), null, bad);
  });
});

describe("the Reason column and the summary lines", () => {
  const entries = [1, 2, 3].map(n => ({ file: `f${n}.png`, manufacturer: "ACME", partNumber: "P", revision: "A", expectedKind: "UNIQUE" }));
  const failed = (diagnostics, extra = {}) => ({ result: { state: "failed", attempts: 2, rawText: "x", ...extra }, values: null, match: { kind: "NONE", candidates: [] }, diagnostics });
  const rows = [
    { entry: entries[0], ...failed([{ category: "bad-index", indices: { manufacturer: [99], partNumber: [2], revision: [4] } }, { category: "reused", indices: { manufacturer: [0], partNumber: [0], revision: [4] } }]) },
    { entry: entries[1], ...failed([{ category: "not-allowed", indices: { manufacturer: [0], partNumber: [], revision: [6] } }]) },
    { entry: entries[2], result: { state: "proposed", ms: 5 }, values: { manufacturer: "ACME", partNumber: "P", revision: "A" }, match: { kind: "UNIQUE", candidates: [{ manufacturer: "ACME", partNumber: "P", revision: "A" }] } },
  ];

  test("an invalid-output read shows both attempts, with category and index JSON", () => {
    const text = renderTable(entries, rows, { reconciled: true });
    assert.match(text, /\| invalid-output \[attempt 1: bad-index \{"manufacturer":\[99\],"partNumber":\[2\],"revision":\[4\]\}; attempt 2 \(repair retry\): reused \{"manufacturer":\[0\],"partNumber":\[0\],"revision":\[4\]\}\] \|\n/);
  });

  test("a read with only the first reply says there was no repair retry reply", () => {
    assert.match(renderTable(entries, rows), /\| invalid-output \[attempt 1: not-allowed \{"manufacturer":\[0\],"partNumber":\[\],"revision":\[6\]\}; no repair retry reply\] \|\n/);
  });

  test("summary: category of the last reply of each failed read, and first-only versus after the retry", () => {
    const lines = diagnosticSummary(rows);
    assert.equal(lines[0], "Invalid replies by category (the last reply of each read): reused 1, not-allowed 1.".replace("reused 1, not-allowed 1", "not-allowed 1, reused 1").replace("not-allowed 1, reused 1", "reused 1, not-allowed 1"));
    assert.match(lines[1], /^Invalid on the first attempt and again after the repair retry: 1 of 2; only the first attempt was seen: 1\.$/);
    assert.deepEqual(diagnosticSummary([{ result: { state: "proposed" } }]), []);
    assert.match(renderTable(entries, rows), /Invalid replies by category/);
  });

  test("hostile diagnostics never put text in the table: unknown categories print 'other', index lists keep whole numbers only", () => {
    const hostile = [{ category: CANARY, indices: { manufacturer: [CANARY, 3], partNumber: CANARY, revision: [{ toString: () => CANARY }], extra: [CANARY] } }];
    const text = renderTable(entries, [{ entry: entries[0], ...failed(hostile) }], {});
    assert.ok(!text.includes("CANARY") && !text.includes("free text"));
    assert.match(text, /\[attempt 1: other \{"manufacturer":\[3\],"revision":\[\]\}; no repair retry reply\]/);
    for (const odd of [undefined, null, "x", 7, {}, [null], [{}]]) assert.ok(!formatDiagnostics(odd).includes("CANARY"));
    assert.ok(FAILURE_CATEGORIES.includes("other"));
  });

  test("rows without diagnostics print exactly what they printed before", () => {
    const text = renderTable(entries, [{ entry: entries[0], result: { state: "timeout" }, values: null, match: { kind: "NONE", candidates: [] } }], {});
    assert.match(text, /\| timeout \|\n/);
    assert.ok(!/Invalid replies/.test(text));
  });
});

describe("retainSerialLabels (measurement-only experiment)", () => {
  const list = (snConfidence, serialConfidence = 32) => [["ORBITAL", 96], ["P/N:", 93], ["ENC-77K-300", 91], ["REV:", 92], ["D", 92], ["S/N:", snConfidence], ["SYN6612408", serialConfidence]]
    .map(([text, confidence]) => ({ text, confidence }));
  const run = tokens => retainSerialLabels(tokens, { removed: buildShareableTokens(tokens).removed.map(item => item.index), threshold: OCR_CONFIDENCE_THRESHOLD });

  test("raises only a low-confidence S/N label; indices, texts and length never change; the serial value stays out of the prompt", () => {
    const tokens = list(57);
    const { tokens: out, changed } = run(tokens);
    assert.deepEqual(changed, [{ index: 5, text: "S/N:", from: 57, to: OCR_CONFIDENCE_THRESHOLD }]);
    assert.deepEqual(out.map(token => token.text), tokens.map(token => token.text));
    assert.deepEqual([...selectableIndices(tokens, i => !buildShareableTokens(tokens).removed.some(r => r.index === i))], [0, 1, 2, 3, 4]);
    assert.deepEqual([...selectableIndices(out, i => !buildShareableTokens(out).removed.some(r => r.index === i))], [0, 1, 2, 3, 4, 5]);
  });
  test("a confident S/N label is left alone", () => assert.deepEqual(run(list(79)).changed, []));
  test("a token the allowlist removed is never retained", () => {
    const tokens = list(57);
    assert.deepEqual(retainSerialLabels(tokens, { removed: [5], threshold: OCR_CONFIDENCE_THRESHOLD }).changed, []);
  });
  test("a serial value is never touched, even with low confidence", () => assert.equal(run(list(57, 10)).tokens[6].confidence, 10));
  test("the page's experiment checkbox is off by default", () => {
    const html = readFileSync(new URL("../scripts/measure-nano.html", import.meta.url), "utf8");
    assert.match(html, /<input id="sn" type="checkbox">/);
    assert.doesNotMatch(html, /id="sn"[^>]*checked/);
  });
});
