import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { readFileSync } from "node:fs";
import { reconcileProposal } from "./reconcile.js";
import { manualFallback } from "./manual-entry.js";
import { supportedManufacturer } from "./plausible-manufacturer.js";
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

describe("OCR only fills or overrides the manufacturer when the catalog supports its word", () => {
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

  test("model picks a wrong word and OCR finds a catalog maker where one is printed: OCR still corrects it", () => {
    const result = run({ ...GOOD, manufacturer: field(4) });
    assert.equal(result.values.manufacturer, "ACME");
    assert.deepEqual(result.fromOcr, ["manufacturer"]);
  });

  test("a manufacturer the model chose that the catalog supports is NEVER replaced, even by a different supported word", () => {
    const tokens = [word("KINETIX", 0, 0), word("ACME", 0, 1), word("P/N:", 1, 2), word("PSU-0X4F-750", 1, 3), word("REV:", 2, 4), word("C", 2, 5)];
    const result = run({ manufacturer: { indices: [1], value: "ACME" }, partNumber: { indices: [3], value: "PSU-0X4F-750" }, revision: { indices: [5], value: "C" } }, tokens);
    assert.equal(result.values.manufacturer, "ACME");
    assert.equal(result.fields.manufacturer.source, "model");
    assert.deepEqual(result.fromOcr, []);
  });

  test("a model manufacturer the catalog does not support is kept (shown for review) when OCR has nothing supported to offer", () => {
    const tokens = [word("ucp", 0, 0), word("Initech", 0, 1), word("P/N:", 1, 2), word("X-1", 1, 3), word("REV:", 2, 4), word("A", 2, 5)];
    const result = run({ manufacturer: { indices: [1], value: "Initech" }, partNumber: { indices: [3], value: "X-1" }, revision: { indices: [5], value: "A" } }, tokens);
    assert.equal(result.values.manufacturer, "Initech");
    assert.equal(result.fields.manufacturer.source, "model");
  });

  test("a word that only looks like a name (3+ letters) is not supported: it neither fills nor overrides", () => {
    for (const noise of ["ucp", "Fre", "Open", "Foo-Bar", "ZENITH"]) {
      const noMaker = [[noise, 0], ["P/N:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2]].map(([text, row], i) => word(text, row, i));
      const result = run({ manufacturer: { indices: [], value: "" }, partNumber: { indices: [2], value: "PSU-0X4F-750" }, revision: { indices: [4], value: "C" } }, noMaker);
      assert.equal(result.values.manufacturer, "", noise + ": unresolved, left for review");
      assert.ok(!result.fromOcr.includes("manufacturer"), noise);
    }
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

describe("supportedManufacturer", () => {
  test("accepts catalog makers exactly (any case), and 4+ letter words within a small edit distance of one", () => {
    for (const ok of ["ACME", "acme", " Acme ", "ACMEE", "ACNE", "ACWE", "KINETIX", "NOVATEK", "ORBITAL", "ORBITEL"]) assert.equal(supportedManufacturer(ok), true, ok);
  });
  test("rejects words that merely look like names, short fragments near a maker, symbols, numbers and empty input", () => {
    for (const bad of ["a1", "en", "$5", "5", "A", "AB", "Be", "ACE", "ACM", "CME", "ucp", "Fre", "Open", "ZENITH", "Foo-Bar", "ABC", "12345", "$", "a1b", "--", "!!!", "", "   ", null, undefined, 7, {}]) assert.equal(supportedManufacturer(bad), false, String(bad));
  });
});

// The recorded phone-photo cases (private evidence, table (c), 2026-11-27). Only the OCR word texts are reproduced here, never the photos.
describe("the recorded phone-photo manufacturer cases", () => {
  const line = (text, row, i) => word(text, row, i);
  test("tilted photo: the model's correct ACME was replaced by the first OCR word 'a1'. Now ACME stays and nothing is marked 'from OCR'", () => {
    const tokens = [["a1", 0], ["Open with", 1], ["C S", 2], ["ACME", 3], ["PIN:", 4], ["PSU-0x4F.750", 4], ["REV:", 5], ["¢", 5], ["SIN:", 6], ["SYN4471929", 6], ["B", 7]].map(([text, row], i) => line(text, row, i));
    const result = run({ manufacturer: { indices: [3], value: "ACME" }, partNumber: { indices: [5], value: "PSU-0x4F.750" }, revision: { indices: [10], value: "B" } }, tokens);
    assert.equal(result.values.manufacturer, "ACME");
    assert.equal(result.fields.manufacturer.source, "model");
    assert.deepEqual(result.fromOcr, []);
    assert.deepEqual(result.fields.manufacturer.indices, [3], "the model's own token reference is kept");
  });

  test("level photo: with no model reading, the first OCR word 'en' is NOT used; the catalog maker printed above P/N is found instead", () => {
    const tokens = [["en", 0], ["Open with", 1], ["ucp", 2], ["i", 3], ["ACME", 4], ["P/N:", 5], ["PSU-0X4F-750", 5], ["REV:", 6], ["C", 6], ["S/N:", 7], ["SYN4471920", 7]].map(([text, row], i) => line(text, row, i));
    assert.deepEqual(manualFallback("unavailable", tokens), { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
  });

  test("level photo, maker line lost: 'en' is not used; the manufacturer stays unresolved for review", () => {
    const tokens = [["en", 0], ["Open with", 1], ["ucp", 2], ["P/N:", 3], ["PSU-0X4F-750", 3], ["REV:", 4], ["C", 4]].map(([text, row], i) => line(text, row, i));
    assert.deepEqual(manualFallback("unavailable", tokens), { manufacturer: "", partNumber: "PSU-0X4F-750", revision: "C" });
  });

  test("package label: the first OCR word '$5' is not used; manufacturer, part number and revision all stay empty", () => {
    const tokens = ["$5", "l", "2", "L N", "|", "Fre", "W o", "nN", "o o n", "o h"].map((text, i) => line(text, i, 0));
    assert.deepEqual(manualFallback("unavailable", tokens), { manufacturer: "", partNumber: "", revision: "" });
  });

  test("the serial is still excluded and a field prefix is never taken as the maker", () => {
    const tokens = [["S/N:", 0], ["SYN4471920", 0], ["P/N:", 1], ["PSU-0X4F-750", 1]].map(([text, row], i) => line(text, row, i));
    const out = manualFallback("unavailable", tokens);
    assert.equal(out.manufacturer, "");
    assert.doesNotMatch(JSON.stringify(out), /SYN4471920/);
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
