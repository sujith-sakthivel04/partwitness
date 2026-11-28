import assert from "node:assert/strict";
import test from "node:test";
import { interpret } from "./interpret.js";
import { manualFallback, matchManualEntry } from "./manual-entry.js";
import { modelStub, payloadFor, response } from "./test/model-stub.js";

const tokens = ["ACME", "P/N:", "PSU-0X4F-750", "REV:", "B", "S/N:", "SYN4471920"]
  .map(text => ({ text, confidence: 99 }));
const suggestions = { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" };

test("prefills manual suggestions from the first word and prefix values", () => {
  assert.deepEqual(manualFallback("unavailable", tokens), suggestions);
  assert.deepEqual(manualFallback("capped", []), { manufacturer: "", partNumber: "", revision: "" });
  assert.equal(manualFallback("proposed", tokens), null);
});

test("manual edits use catalog rules for unique, ambiguous, and near matches", () => {
  for (const [partNumber, revision, kind] of [
    ["PSU-0X4F-750", "C", "UNIQUE"],
    ["PSU-0X4F-750", "8", "AMBIGUOUS"],
    ["PSU-OX4F-75O", "C", "NEEDS_REVIEW"],
  ]) {
    const result = matchManualEntry({ manufacturer: "ACME", partNumber, revision });
    assert.equal(result.engine, "Entered manually");
    assert.equal(result.match.kind, kind);
  }
});

test("a failed interpretation selects the manual form with OCR suggestions", async () => {
  const model = modelStub(() => response("invalid"));
  const result = await interpret(model, payloadFor(tokens), { opId: 1 });
  assert.equal(result.state, "failed");
  assert.deepEqual(manualFallback(result.state, tokens), suggestions);
});

test("a first token that is a field prefix is never the manufacturer", () => {
  const read = list => manualFallback("unavailable", list.map(text => ({ text, confidence: 99 })));
  // the maker line was lost: the part number and revision are still read, the maker stays empty
  assert.deepEqual(read(["P/N:", "PSU-0X4F-750", "REV:", "B", "S/N:", "SYN4471920"]), { manufacturer: "", partNumber: "PSU-0X4F-750", revision: "B" });
  for (const prefix of ["P/N", "P/N:", "PN", "PN:", "p/n:", "REV", "REV:", "rev.", "S/N", "S/N:", "SN", "SERIAL", " P/N: "]) {
    assert.equal(read([prefix, "PSU-0X4F-750"]).manufacturer, "", `"${prefix}" must not become the manufacturer`);
  }
  // a catalog maker is still the manufacturer; a word that is not one is no longer taken as a maker just because it looks like a name
  // (including words that only start like a prefix: they are left for the person, not mistaken for a field prefix)
  for (const maker of ["ACME", "KINETIX", "NOVATEK", "ORBITAL"]) {
    assert.equal(read([maker, "P/N:", "PSU-0X4F-750"]).manufacturer, maker);
  }
  for (const unknown of ["PNEUMATIX", "REVOLT", "SNAP-ON", "PARTCO"]) {
    assert.equal(read([unknown, "P/N:", "PSU-0X4F-750"]).manufacturer, "", unknown);
  }
  assert.deepEqual(read([]), { manufacturer: "", partNumber: "", revision: "" });
  // with no maker the match is NONE: it never guesses
  assert.equal(matchManualEntry(read(["P/N:", "PSU-0X4F-750", "REV:", "C"])).match.kind, "NONE");
});

test("OCR's usual misreads of the slash, PIN: and SIN:, still find the part number and never become the manufacturer", () => {
  const read = lines => manualFallback("unavailable", lines.map(([text, lineIndex]) => ({ text, lineIndex, confidence: 99 })));
  assert.deepEqual(
    read([["ACME", 0], ["PIN:", 1], ["PSU-0X4F-750", 1], ["REV:", 2], ["C", 2], ["SIN:", 3], ["SYN4471920", 3]]),
    { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" });
  assert.deepEqual(read([["PIN:", 1], ["PSU-0X4F-750", 1]]), { manufacturer: "", partNumber: "PSU-0X4F-750", revision: "" });
  assert.equal(read([["SIN", 1], ["SYN4471920", 1]]).manufacturer, "");
  // the serial is not read into the revision when its prefix was misread
  assert.equal(read([["REV:", 2], ["C", 2], ["SIN:", 2], ["SYN4471920", 2]]).revision, "C");
  // a word that is not a catalog maker is no longer taken as one just because it looks like a name
  assert.equal(read([["PINNACLE", 0], ["P/N:", 1], ["X-1", 1]]).manufacturer, "");
  assert.equal(read([["KINETIX", 0], ["P/N:", 1], ["X-1", 1]]).manufacturer, "KINETIX");
});

test("no-model prefill: a first OCR word the catalog does not support leaves the manufacturer empty; part number and revision still fill", () => {
  const read = first => manualFallback("unavailable", [first, "P/N:", "PSU-0X4F-750", "REV:", "C"].map((text, i) => ({ text, lineIndex: i < 1 ? 0 : i < 3 ? 1 : 2, confidence: 99 })));
  for (const noise of ["Be", "$5", "a1", "en", "5", "A", "12345", "--", "ucp", "Fre", "Foo-Bar"]) {
    assert.deepEqual(read(noise), { manufacturer: "", partNumber: "PSU-0X4F-750", revision: "C" }, noise);
  }
});

test("no-model prefill: a catalog maker (or one edit from it) still prefills the manufacturer", () => {
  const read = first => manualFallback("unavailable", [first, "P/N:", "PSU-0X4F-750", "REV:", "C"].map((text, i) => ({ text, lineIndex: i < 1 ? 0 : i < 3 ? 1 : 2, confidence: 99 })));
  for (const maker of ["ACME", "acme", "ACWE", "KINETIX", "NOVATEK"]) assert.equal(read(maker).manufacturer, maker, maker);
});

test("no-model prefill: the existing Clear and Worn manual flows are unchanged", async () => {
  const { readFileSync } = await import("node:fs");
  const { normalizeTokens } = await import("./privacy/redact.js");
  const sets = JSON.parse(readFileSync(new URL("./test/fixtures/measure/ocr-tokens.json", import.meta.url), "utf8"));
  for (const [file, revision] of [["clear-01-psu-c.png", "C"], ["pair-01-b8-worn.png", "B"]]) {
    for (let run = 0; run < 5; run++) {
      assert.deepEqual(manualFallback("unavailable", normalizeTokens(sets[file])), { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision }, file);
    }
  }
});
