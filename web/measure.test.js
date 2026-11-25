import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { percentile, recalled, report, summarize } from "../scripts/measure.mjs";

const manifest = JSON.parse(readFileSync(new URL("./test/fixtures/measure/manifest.json", import.meta.url), "utf8"));
const tok = (text, lineIndex = 0) => ({ text, confidence: 90, lineIndex });
const row = (manufacturer, partNumber, revision) => ({ manufacturer, partNumber, revision });

describe("measure helpers", () => {
  test("nearest-rank percentiles", () => {
    assert.equal(percentile([], 50), null);
    assert.equal(percentile([5], 95), 5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
    assert.equal(percentile([10, 1, 7], 100), 10);
  });

  test("recall finds a value as one token or as a same-line join, never across lines", () => {
    assert.equal(recalled("PSU-0X4F-750", [tok("PSU-0X4F-750")]), true);
    assert.equal(recalled("psu-0x4f-750", [tok("PSU-0X4F"), tok("-750")]), true);
    assert.equal(recalled("PSU-0X4F-750", [tok("PSU-0X4F", 0), tok("-750", 1)]), false);
    assert.equal(recalled("B", [tok("8")]), false);
    assert.equal(recalled("", [tok("")]), false);
  });
});

describe("summarize", () => {
  const entries = [
    { file: "a.png", category: "clear", manufacturer: "ACME", partNumber: "P1", revision: "A", expectedKind: "UNIQUE" },
    { file: "b.png", category: "unknown", manufacturer: "ACME", partNumber: "P2", revision: "A", expectedKind: "NONE" },
    { file: "c.png", category: "unreadable", manufacturer: null, partNumber: null, revision: null, expectedKind: "NONE" },
  ];
  const result = (kind, candidates, values, tokens = []) => ({ kind, candidates, values, tokens, ocrMs: 10, matchMs: 0.01 });
  const none = result("NONE", [], { manufacturer: "", partNumber: "", revision: "" });

  test("a correct UNIQUE is not a false unique", () => {
    const first = [result("UNIQUE", [row("ACME", "P1", "A")], row("ACME", "P1", "A")), none, none];
    assert.deepEqual(summarize(entries, first, [first]).falseUnique, []);
  });

  test("UNIQUE for a label that is not in the catalog is a false unique", () => {
    const first = [result("UNIQUE", [row("ACME", "P1", "A")], row("ACME", "P1", "A")), result("UNIQUE", [row("ACME", "P1", "A")], row("ACME", "P1", "A")), none];
    assert.deepEqual(summarize(entries, first, [first]).falseUnique, ["b.png"]);
  });

  test("UNIQUE for the wrong catalog row is a false unique even when UNIQUE was expected", () => {
    const first = [result("UNIQUE", [row("ACME", "P9", "A")], row("ACME", "P9", "A")), none, none];
    assert.deepEqual(summarize(entries, first, [first]).falseUnique, ["a.png"]);
  });

  test("UNIQUE for an unreadable label is a false unique", () => {
    const first = [result("UNIQUE", [row("ACME", "P1", "A")], row("ACME", "P1", "A")), none, result("UNIQUE", [row("ACME", "P1", "A")], row("ACME", "P1", "A"))];
    assert.deepEqual(summarize(entries, first, [first]).falseUnique, ["c.png"]);
  });
});

describe("the committed measurement", () => {
  const saved = JSON.parse(readFileSync(new URL("./test/fixtures/measure/measure-results.json", import.meta.url), "utf8"));
  const tokens = JSON.parse(readFileSync(new URL("./test/fixtures/measure/ocr-tokens.json", import.meta.url), "utf8"));

  test("covers every fixture, with no false unique match", () => {
    assert.equal(saved.verdicts.length, manifest.length);
    assert.deepEqual(saved.verdicts.map(v => v.file), manifest.map(entry => entry.file));
    assert.deepEqual(saved.falseUnique, []);
    assert.deepEqual(Object.keys(tokens), manifest.map(entry => entry.file));
  });

  test("the saved numbers still print as a report", () => {
    assert.match(report(saved, manifest), /FALSE UNIQUE MATCHES: 0/);
  });
});

import { renderTable } from "../scripts/measure-table.mjs";

describe("the owner-run table (scripts/measure-table.mjs)", () => {
  const entries = [
    { file: "a.png", manufacturer: "ACME", partNumber: "P1", revision: "A", expectedKind: "UNIQUE" },
    { file: "b.png", manufacturer: "ACME", partNumber: "P2", revision: "A", expectedKind: "NONE" },
    { file: "c.png", manufacturer: null, partNumber: null, revision: null, expectedKind: "NONE" },
  ];
  const proposed = (ms, values) => ({ result: { state: "proposed", ms }, values });
  const rows = [
    { entry: entries[0], ...proposed(900, row("ACME", "P1", "A")), match: { kind: "UNIQUE", candidates: [row("ACME", "P1", "A")] } },
    { entry: entries[1], ...proposed(1100, row("ACME", "P2", "A")), match: { kind: "NONE", candidates: [] } },
    { entry: entries[2], result: { state: "timeout" }, values: null, match: { kind: "NONE", candidates: [] } },
  ];

  test("prints a markdown table, the counts, the latency and the false-unique line", () => {
    const text = renderTable(entries, rows, { availability: "available", userAgent: "Mozilla/5.0 Chrome/140.0.0.0 Safari" });
    assert.match(text, /availability available\. Browser: Chrome\/140\.0\.0\.0/);
    assert.match(text, /\| a\.png \| UNIQUE \| proposed \| yes \| yes \| yes \| UNIQUE \| yes \| 900 \| - \|/);
    assert.match(text, /\| c\.png \| NONE \| timeout \| n\/a \| n\/a \| n\/a \| NONE \| yes \| n\/a \| timeout \|/);
    assert.match(text, /Exact fields \(of 2 labels with true fields\): manufacturer 2, part number 2, revision 2\./);
    assert.match(text, /FALSE UNIQUE MATCHES: 0\./);
    assert.match(text, /p50 900 ms, p95 1100 ms/);
    assert.match(text, /did not produce a proposal .*: 1\./);
  });

  test("a UNIQUE the label does not deserve is counted and named", () => {
    const bad = [{ ...rows[1], match: { kind: "UNIQUE", candidates: [row("ACME", "P1", "A")] } }];
    assert.match(renderTable(entries, bad), /FALSE UNIQUE MATCHES: 1 \(b\.png\)\./);
  });

  test("an empty run does not divide by zero", () => {
    assert.match(renderTable(entries, []), /p50 n\/a ms|p50 n\/a, p95 n\/a/);
  });
});
