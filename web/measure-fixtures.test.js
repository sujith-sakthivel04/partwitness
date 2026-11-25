import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { catalog, matchCatalog } from "./catalog.js";
import { CATALOG_ROWS } from "../scripts/seed-emulator.js";

const dir = new URL("./test/fixtures/measure/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8"));

describe("measurement fixtures", () => {
  test("20 files with the planned mix, each a real PNG", () => {
    assert.equal(manifest.length, 20);
    const count = category => manifest.filter(entry => entry.category === category).length;
    assert.deepEqual(["clear", "confusable", "degraded", "unknown", "unreadable"].map(count), [5, 7, 4, 2, 2]);
    assert.equal(new Set(manifest.map(entry => entry.file)).size, 20);
    for (const { file } of manifest) {
      assert.ok(existsSync(new URL(file, dir)), file);
      assert.deepEqual([...readFileSync(new URL(file, dir)).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${file} is a PNG`);
    }
  });

  test("the expected kind of every fixture is what the real matcher says about its true fields", () => {
    for (const entry of manifest) {
      const truth = { manufacturer: entry.manufacturer ?? "", partNumber: entry.partNumber ?? "", revision: entry.revision ?? "" };
      assert.equal(matchCatalog(truth).kind, entry.expectedKind, entry.file);
    }
  });

  test("the two original sample labels are among them, byte for byte", () => {
    for (const [original, copy] of [["fixtures/clear.png", "clear-01-psu-c.png"], ["fixtures/worn.png", "pair-01-b8-worn.png"]]) {
      assert.deepEqual(readFileSync(new URL(copy, dir)), readFileSync(new URL(`./${original}`, import.meta.url)));
    }
  });
});

describe("catalog", () => {
  test("the app's catalog and the seeded catalog are the same rows in the same order", () => {
    assert.deepEqual(catalog.map(row => ({ ...row })), CATALOG_ROWS);
  });

  test("the original 12 rows are untouched and first; the new ones are appended", () => {
    const original = [
      ["ACME", "PSU-0X4F-750", "B"], ["ACME", "PSU-0X4F-750", "8"], ["ACME", "PSU-0X4F-750", "C"], ["ACME", "FAN-24V-120", "A"],
      ["ACME", "RLY-5S10-24", "A"], ["ACME", "RLY-SS10-24", "A"], ["ACME", "VLV-1L20-9", "A"], ["ACME", "VLV-1I20-9", "A"],
      ["ACME", "MTR-Z200-48", "A"], ["ACME", "MTR-2200-48", "A"], ["ACME", "CTL-G600-12", "A"], ["ACME", "CTL-6600-12", "A"],
    ];
    assert.deepEqual(CATALOG_ROWS.slice(0, 12).map(row => [row.manufacturer, row.partNumber, row.revision]), original);
    assert.equal(CATALOG_ROWS.length, 21);
  });

  test("every confusable pair is ambiguous from either side, and no unique part is", () => {
    for (const [a, b] of [["RLY-5S10-24", "RLY-SS10-24"], ["VLV-1L20-9", "VLV-1I20-9"], ["MTR-Z200-48", "MTR-2200-48"], ["CTL-G600-12", "CTL-6600-12"], ["SNS-0P30-15", "SNS-OP30-15"]]) {
      for (const partNumber of [a, b]) assert.equal(matchCatalog({ manufacturer: "ACME", partNumber, revision: "A" }).kind, "AMBIGUOUS", partNumber);
    }
    assert.equal(matchCatalog({ manufacturer: "NOVATEK", partNumber: "VLV-3300-HP", revision: "E" }).kind, "UNIQUE");
  });
});
