import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { readFileSync } from "node:fs";
import { plausibleManufacturer, reconcileProposal } from "./reconcile.js";
import { normalizeTokens } from "./privacy/redact.js";

const CANARY = "MODEL-CANARY-SYN4471920 free text";
const word = (text, line, i) => ({ text, confidence: 90, lineIndex: line, bbox: { x0: i * 10, y0: line * 10, x1: i * 10 + 8, y1: line * 10 + 5 } });
// ACME / P/N: PSU-0X4F-750 / REV: C / S/N: SYN4471920
const TOKENS = [["ACME", 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2], ["S/N:", 3], ["SYN4471920", 3]].map(([t, l], i) => word(t, l, i));
const field = (...indices) => ({ indices, value: indices.map(i => TOKENS[i].text).join(" ") });
const GOOD = { manufacturer: field(0), partNumber: field(2), revision: field(4) };
const run = (proposal, tokens = TOKENS) => reconcileProposal(proposal, tokens);

describe("reconcileProposal: each field, each combination", () => {
  test("a model that agrees with the plain reading is kept as the model's", () => {
    const result = run(GOOD);
    assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
    assert.deepEqual(result.fromOcr, []);
    assert.deepEqual(Object.values(result.fields).map(f => f.source), ["model", "model", "model"]);
    assert.deepEqual(result.tokenRefs, [0, 2, 4]);
  });

  test("an empty manufacturer is shown from OCR, with the model's (empty) answer kept beside it", () => {
    const result = run({ ...GOOD, manufacturer: { indices: [], value: "" } });
    assert.equal(result.values.manufacturer, "ACME");
    assert.deepEqual(result.fromOcr, ["manufacturer"]);
    assert.equal(result.fields.manufacturer.source, "ocr");
    assert.equal(result.fields.manufacturer.modelValue, "");
    assert.deepEqual(result.tokenRefs, [2, 4], "the field from OCR adds no model token references");
  });

  test("a manufacturer that disagrees with the plain reading is replaced by it, and the model's value stays visible", () => {
    const result = run({ ...GOOD, manufacturer: field(4) }); // the model said "C"
    assert.equal(result.values.manufacturer, "ACME");
    assert.equal(result.fields.manufacturer.modelValue, "C");
    assert.deepEqual(result.fromOcr, ["manufacturer"]);
  });

  test("a manufacturer that extends the plain reading (a two-word maker) agrees and is kept", () => {
    const tokens = [word("ACME", 0, 0), word("LABS", 0, 1), ...TOKENS.slice(1).map((t, i) => word(t.text, t.lineIndex, i + 2))];
    const result = run({ manufacturer: { indices: [0, 1], value: "ACME LABS" }, partNumber: { indices: [4], value: tokens[4].text }, revision: { indices: [6], value: tokens[6].text } }, tokens);
    assert.equal(result.values.manufacturer, "ACME LABS");
    assert.deepEqual(result.fromOcr, []);
  });

  test("an empty part number or revision is filled from the plain reading; a different one is NOT replaced", () => {
    const empty = run({ ...GOOD, partNumber: { indices: [], value: "" }, revision: { indices: [], value: "" } });
    assert.deepEqual(empty.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
    assert.deepEqual(empty.fromOcr, ["partNumber", "revision"]);
    const different = run({ ...GOOD, revision: field(6) }); // the model picked another real token for the revision
    assert.equal(different.values.revision, "SYN4471920", "only manufacturer is overridden when the model disagrees");
    assert.deepEqual(different.fromOcr, []);
  });

  test("when both the model and the plain reading are empty the field stays empty", () => {
    const tokens = [word("ACME", 0, 0)];
    const result = run({ manufacturer: field(0), partNumber: { indices: [], value: "" }, revision: { indices: [], value: "" } }, tokens);
    assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "", revision: "" });
    assert.deepEqual(result.fromOcr, []);
    assert.equal(result.fields.partNumber.source, "model");
  });

  test("a lost maker line (the first token is a prefix) leaves a wrong model maker alone: there is nothing to show instead", () => {
    const tokens = TOKENS.slice(1).map((t, i) => word(t.text, t.lineIndex, i));
    const result = run({ manufacturer: { indices: [1], value: tokens[1].text }, partNumber: { indices: [1], value: tokens[1].text }, revision: { indices: [3], value: tokens[3].text } }, tokens);
    assert.equal(result.fields.manufacturer.source, "model");
    assert.ok(!result.fromOcr.includes("manufacturer"));
  });

  test("the model's own answer is never hidden: modelValue is kept for every field", () => {
    const result = run({ manufacturer: field(4), partNumber: field(2), revision: field(0) });
    assert.deepEqual(Object.fromEntries(Object.entries(result.fields).map(([k, v]) => [k, v.modelValue])), { manufacturer: "C", partNumber: "PSU-0X4F-750", revision: "ACME" });
  });
});

describe("reconcileProposal: model text is never copied into a field", () => {
  test("a value that is not the text of its own tokens is treated as not usable (and the plain reading is shown instead)", () => {
    const result = run({ manufacturer: { indices: [0], value: CANARY }, partNumber: { indices: [2], value: CANARY }, revision: { indices: [4], value: CANARY } });
    assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
    assert.ok(!JSON.stringify(result).includes("CANARY"));
  });

  test("indices that are out of range, non-integers or the wrong type are treated as empty", () => {
    for (const bad of [{ indices: [99], value: CANARY }, { indices: [1.5], value: CANARY }, { indices: "0", value: CANARY }, { indices: [null], value: CANARY }, null, undefined, 7, {}]) {
      const result = run({ manufacturer: bad, partNumber: bad, revision: bad });
      assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
      assert.ok(!JSON.stringify(result).includes("CANARY"));
    }
  });

  test("a hostile proposal object (extra keys, getters, prototype tricks) never puts its text in the result", () => {
    const hostile = { manufacturer: field(0), partNumber: field(2), revision: field(4), extra: CANARY, __proto__: { injected: CANARY } };
    const result = run(hostile);
    assert.ok(!JSON.stringify(result).includes("CANARY"));
    assert.deepEqual(Object.keys(result.values), ["manufacturer", "partNumber", "revision"]);
  });

  test("with no proposal at all the plain reading is shown for every field it has", () => {
    const result = run(undefined);
    assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
    assert.deepEqual(result.fromOcr, ["manufacturer", "partNumber", "revision"]);
  });

  test("the input proposal and tokens are not changed", () => {
    const proposal = { manufacturer: { indices: [], value: "" }, partNumber: field(2), revision: field(4) };
    const before = JSON.stringify([proposal, TOKENS]);
    run(proposal);
    assert.equal(JSON.stringify([proposal, TOKENS]), before);
  });
});

describe("OCR only fills or overrides the manufacturer when its word is plausible as a maker", () => {
  // the first OCR word is noise; a real "ACME" is the second word
  const noisy = first => [[first, 0], ["ACME", 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]].map(([t, l], i) => word(t, l, i));
  const proposal = (tokens, maker) => ({
    manufacturer: maker === null ? { indices: [], value: "" } : { indices: [maker], value: tokens[maker].text },
    partNumber: { indices: [3], value: tokens[3].text },
    revision: { indices: [5], value: tokens[5].text },
  });

  test("model ACME, OCR first word 'a1': the model's ACME is kept and nothing is marked from OCR", () => {
    const tokens = noisy("a1");
    const result = run(proposal(tokens, 1), tokens);
    assert.equal(result.values.manufacturer, "ACME");
    assert.equal(result.fields.manufacturer.source, "model");
    assert.deepEqual(result.fromOcr, []);
    assert.equal(result.fields.manufacturer.modelValue, "ACME");
  });

  test("model empty, OCR first word '$5': the manufacturer stays empty for manual entry, with no 'from OCR' mark", () => {
    const tokens = noisy("$5");
    const result = run(proposal(tokens, null), tokens);
    assert.equal(result.values.manufacturer, "");
    assert.equal(result.fields.manufacturer.source, "model");
    assert.ok(!result.fromOcr.includes("manufacturer"));
  });

  test("model empty, OCR first word 'ACME': still prefilled, marked from OCR", () => {
    const tokens = TOKENS;
    const result = run({ ...GOOD, manufacturer: { indices: [], value: "" } }, tokens);
    assert.equal(result.values.manufacturer, "ACME");
    assert.equal(result.fields.manufacturer.source, "ocr");
    assert.deepEqual(result.fromOcr, ["manufacturer"]);
  });

  test("model ACME, OCR ACME: unchanged", () => {
    const result = run(GOOD);
    assert.equal(result.fields.manufacturer.source, "model");
    assert.deepEqual(result.fromOcr, []);
    assert.deepEqual(result.tokenRefs, [0, 2, 4]);
  });

  test("model picks a wrong word and OCR's first word is a real maker: OCR still corrects it", () => {
    const result = run({ ...GOOD, manufacturer: field(4) });
    assert.equal(result.values.manufacturer, "ACME");
    assert.deepEqual(result.fromOcr, ["manufacturer"]);
  });

  test("part number and revision behave exactly as before, whatever the OCR word looks like", () => {
    const tokens = [word("a1", 0, 0), word("P/N:", 1, 1), word("$5", 1, 2), word("REV:", 2, 3), word("7", 2, 4)];
    const result = run({ manufacturer: { indices: [], value: "" }, partNumber: { indices: [], value: "" }, revision: { indices: [], value: "" } }, tokens);
    assert.equal(result.values.partNumber, "$5", "filled from OCR even though it looks like noise: not changed by this rule");
    assert.equal(result.values.revision, "7");
    assert.equal(result.values.manufacturer, "");
    assert.deepEqual(result.fromOcr, ["partNumber", "revision"]);
  });
});

describe("plausibleManufacturer", () => {
  test("accepts catalog makers (exactly or within a small edit distance) and clear maker shapes", () => {
    for (const ok of ["ACME", "acme", " Acme ", "ACMEE", "ACNE", "KINETIX", "NOVATEK", "ORBITAL", "ORBITEL", "ZENITH", "Foo-Bar", "O'Neil", "ABC"]) assert.equal(plausibleManufacturer(ok), true, ok);
  });
  test("rejects symbols, number fragments, single characters and empty input", () => {
    for (const bad of ["a1", "$5", "5", "A", "AB", "12345", "$", "a1b", "--", "-ab", "ab-", "!!!", "", "   ", null, undefined, 7, {}]) assert.equal(plausibleManufacturer(bad), false, String(bad));
  });
});

describe("the Worn and Clear fixtures behave as before (the five-run tally cases)", () => {
  const tokenSets = JSON.parse(readFileSync(new URL("./test/fixtures/measure/ocr-tokens.json", import.meta.url), "utf8"));
  const cases = [["clear-01-psu-c.png", "C"], ["pair-01-b8-worn.png", "B"]];
  for (const [file, revision] of cases) {
    const tokens = normalizeTokens(tokenSets[file]);
    const at = text => tokens.findIndex(token => token.text === text);
    const full = { manufacturer: { indices: [at("ACME")], value: "ACME" }, partNumber: { indices: [at("PSU-0X4F-750")], value: "PSU-0X4F-750" }, revision: { indices: [at(revision)], value: revision } };
    test(`${file}: a model that read all three fields is kept untouched (5 repeats)`, () => {
      for (let run5 = 0; run5 < 5; run5++) {
        const result = reconcileProposal(full, tokens);
        assert.deepEqual(result.values, { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision });
        assert.deepEqual(result.fromOcr, []);
      }
    });
    test(`${file}: a model that left the manufacturer empty still gets ACME from OCR (5 repeats)`, () => {
      for (let run5 = 0; run5 < 5; run5++) {
        const result = reconcileProposal({ ...full, manufacturer: { indices: [], value: "" } }, tokens);
        assert.equal(result.values.manufacturer, "ACME");
        assert.deepEqual(result.fromOcr, ["manufacturer"]);
      }
    });
  }
});
