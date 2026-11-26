import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { REASON_CODES, reasonOf, reasonSummary, renderTable } from "../scripts/measure-table.mjs";

const CANARY = "SERIAL-CANARY-SYN4471920 model said this";
const result = fields => ({ attempts: 2, ...fields });

describe("why a read had no proposal (the Reason column)", () => {
  test("each interpret() outcome maps to one fixed code", () => {
    assert.equal(reasonOf(result({ state: "proposed", proposal: {} })), "-");
    assert.equal(reasonOf(result({ state: "timeout" })), "timeout");
    assert.equal(reasonOf(result({ state: "capped", attempts: 0 })), "capped");
    assert.equal(reasonOf(result({ state: "failed", reason: "app-check" })), "app-check");
    assert.equal(reasonOf(result({ state: "failed", attempts: 0 })), "no-usable-tokens");
    assert.equal(reasonOf(result({ state: "failed", rawText: "not json" })), "invalid-output");
    assert.equal(reasonOf(result({ state: "failed", rawText: "" })), "invalid-output", "an empty reply is still a reply");
    assert.equal(reasonOf(result({ state: "failed" })), "model-error");
  });

  test("anything outside the known outcomes is 'other', and odd input never throws", () => {
    for (const odd of [undefined, null, {}, { state: "weird" }, { state: 7 }, "failed", { state: "FAILED" }]) assert.equal(reasonOf(odd), "other");
  });

  test("the code is always one of the fixed set (or the dash for a proposal), whatever the result holds", () => {
    const hostile = [
      { state: "failed", reason: CANARY, rawText: CANARY, error: new Error(CANARY) },
      { state: CANARY },
      { state: "timeout", reason: CANARY },
      { state: "failed", reason: { toString() { return CANARY; } }, attempts: CANARY },
    ];
    for (const item of hostile) assert.ok([...REASON_CODES, "-"].includes(reasonOf(item)), JSON.stringify(reasonOf(item)));
  });

  test("a canary in the model's text, error or reason never reaches the table", () => {
    const entries = [1, 2, 3, 4, 5].map(n => ({ file: `f${n}.png`, manufacturer: "ACME", partNumber: "P", revision: "A", expectedKind: "UNIQUE" }));
    const rows = [
      { result: { state: "failed", attempts: 2, rawText: CANARY, error: new Error(CANARY), reason: CANARY } },
      { result: { state: "failed", attempts: 1, error: Object.assign(new Error(CANARY), { name: CANARY }) } },
      { result: { state: CANARY } },
      { result: { state: "timeout", settled: CANARY } },
      { result: { state: "proposed", ms: 10, proposal: { manufacturer: { value: CANARY } } }, values: { manufacturer: "ACME", partNumber: "P", revision: "A" } },
    ].map((r, i) => ({ entry: entries[i], values: null, match: { kind: "NONE", candidates: [] }, ...r }));
    const text = renderTable(entries, rows, { availability: "available", userAgent: "Chrome/1.0", warmedUp: true });
    assert.ok(!text.includes("CANARY") && !text.includes("model said this"), "no model text in the table");
    assert.match(text, /\| f1\.png .*\| invalid-output \|\n/);
    assert.match(text, /\| f2\.png .*\| model-error \|\n/);
    assert.match(text, /\| f3\.png .*\| other \|\n/);
    assert.match(text, /\| f4\.png .*\| timeout \|\n/);
    assert.match(text, /\| f5\.png .*\| 10 \| - \|\n/);
  });

  test("the summary counts reads by reason, in a fixed order, and says none when every read proposed", () => {
    const rows = ["timeout", "timeout", "failed", "capped"].map(state => ({ result: { state, attempts: 1, rawText: state === "failed" ? "x" : undefined } }));
    assert.equal(reasonSummary(rows), "timeout 2, capped 1, invalid-output 1");
    assert.equal(reasonSummary([{ result: { state: "proposed" } }]), "none");
    assert.equal(reasonSummary([]), "none");
  });

  test("the summary line is in the table, and the header says the timings are after 1 warm-up read", () => {
    const entries = [{ file: "a.png", manufacturer: "ACME", partNumber: "P", revision: "A", expectedKind: "UNIQUE" }];
    const rows = [{ entry: entries[0], result: { state: "timeout" }, values: null, match: { kind: "NONE", candidates: [] } }];
    const withWarmUp = renderTable(entries, rows, { warmedUp: true });
    assert.match(withWarmUp, /Reasons for reads without a proposal: timeout 1\./);
    assert.match(withWarmUp, /Timings are after 1 warm-up read/);
    assert.match(withWarmUp, /\| Model ms \(after 1 warm-up read\) \| Reason \|/);
    assert.ok(!/warm-up/.test(renderTable(entries, rows)), "no claim of a warm-up when there was none");
  });
});

describe("the warm-up read on the owner-run page", () => {
  const page = readFileSync(new URL("../scripts/measure-nano.html", import.meta.url), "utf8");
  const script = page.slice(page.indexOf('<script type="module">'));

  test("one read of the first fixture happens before the timed reads, and its result is dropped", () => {
    const warmUp = script.indexOf("Warming up the model");
    const rows = script.indexOf("const rows = [];");
    const timed = script.indexOf("rows.push(");
    assert.ok(warmUp > 0 && warmUp < rows && rows < timed, "the warm-up comes first");
    const block = script.slice(warmUp, rows);
    assert.equal((block.match(/interpret\(/g) ?? []).length, 1, "exactly one warm-up read");
    assert.ok(!/rows\.push|const result|values/.test(block), "nothing from it is stored or shown");
    assert.match(script, /warmedUp: true/);
  });
});

describe("fields taken from OCR on the owner-run page", () => {
  const entries = [{ file: "a.png", manufacturer: "ACME", partNumber: "P", revision: "A", expectedKind: "UNIQUE" }];
  const row = sources => ({ entry: entries[0], result: { state: "proposed", ms: 5 }, values: { manufacturer: "ACME", partNumber: "P", revision: "A" }, match: { kind: "UNIQUE", candidates: [{ manufacturer: "ACME", partNumber: "P", revision: "A" }] }, sources });

  test("a field from OCR is marked in its cell and counted, and the header says how fields are reconciled", () => {
    const text = renderTable(entries, [row({ manufacturer: "ocr", partNumber: "model", revision: "model" })], { reconciled: true });
    assert.match(text, /\| a\.png \| UNIQUE \| proposed \| yes \(from OCR\) \| yes \| yes \|/);
    assert.match(text, /Fields shown from OCR instead of the model: 1\./);
    assert.match(text, /\(from OCR\) marks a field taken from it/);
  });

  test("without reconciliation nothing is marked", () => {
    const text = renderTable(entries, [row({ manufacturer: "ocr" })]);
    assert.ok(!/from OCR/.test(text));
  });

  test("the page reconciles with the app's own module, imported the one way (root-relative)", () => {
    const page = readFileSync(new URL("../scripts/measure-nano.html", import.meta.url), "utf8");
    assert.match(page, /import \{ reconcileProposal \} from "\/reconcile\.js";/);
    assert.match(page, /reconcileProposal\(result\.proposal, payload\.tokens\)/);
  });
});
