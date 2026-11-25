// The four workbench specimens: B vs 8, 0 vs O, 1 vs I, 5 vs S. Each is a complete label preset (maker, part number, the
// disputed field, serial, what is wrong with the print) plus the catalog rows its read is matched against.
//
// Honesty: B vs 8 is the real sample label (fixtures/worn.png) matched against the real catalog. The other three are
// drawn illustrations (label-art.js) matched against a small SAMPLE catalog defined here; the matcher is the real one, so
// whether a read is ambiguous still comes from the catalog's skeleton keys, never from a flag in this file. The candidate
// notes ("750W Primary") and the confidence figures are sample data and are labelled as such on the page.
import { catalog, createCatalogMatcher } from "./catalog.js";

const sampleRows = (manufacturer, partNumber, revisions) => revisions.map(revision => Object.freeze({ manufacturer, partNumber, revision }));

export const SPECIMENS = Object.freeze({
  B8: {
    id: "B8", real: true, image: new URL("./fixtures/worn.png", import.meta.url).href,
    make: "ACME", part: "PSU-0X4F-750", serial: "SYN4471920",
    field: "REV", word: "Rev", value: "B", pair: ["B", "8"], at: 0,
    cause: "a scratch crosses the revision", title: "Scratch occlusion",
    wear: "Scratch bisecting the left spine of the B",
    confidence: 94.2,
    notes: { B: "750W Primary", 8: "Legacy OEM" },
    rows: catalog,
    alt: "Sample ACME label: part PSU-0X4F-750, scratched revision B",
  },
  "0O": {
    id: "0O", real: false, image: null,
    make: "KINETIX", part: "MCU-8042-PRO", serial: "KTX9920411",
    field: "LOT", word: "Lot", value: "09A", pair: ["0", "O"], at: 0,
    cause: "stamp wear blurs the lot code", title: "Stamped serial",
    wear: "Circular stamp wear blurring the 0 into an O",
    confidence: 91.6,
    notes: { "09A": "Production lot", "O9A": "Engineering lot" },
    rows: sampleRows("KINETIX", "MCU-8042-PRO", ["09A", "O9A", "11C"]),
    alt: "Illustration of a KINETIX label: part MCU-8042-PRO, lot 09A with stamp wear over the first character",
  },
  "1I": {
    id: "1I", real: false, image: null,
    make: "VECTRA", part: "SEN-119A-REV", serial: "VCT3088124",
    field: "REV", word: "Rev", value: "1", pair: ["1", "I"], at: 0,
    cause: "laser-etch fade obscures the revision", title: "Laser etch",
    wear: "Laser-etch fade obscuring the top serif of the 1",
    confidence: 89.9,
    notes: { 1: "Current build", I: "Prototype build" },
    rows: sampleRows("VECTRA", "SEN-119A-REV", ["1", "I", "2"]),
    alt: "Illustration of a VECTRA label: part SEN-119A-REV, revision 1 with a faded top serif",
  },
  "5S": {
    id: "5S", real: false, image: null,
    make: "ORBITAL", part: "DRV-550X-IND", serial: "ORB7741092",
    field: "BIN", word: "Bin", value: "5B", pair: ["5", "S"], at: 0,
    cause: "worn silkscreen rounds the bin code", title: "Worn silkscreen",
    wear: "Worn silkscreen rounding the top bar of the 5 into an S",
    confidence: 92.7,
    notes: { "5B": "Industrial grade", SB: "Selected grade" },
    rows: sampleRows("ORBITAL", "DRV-550X-IND", ["5B", "SB", "7D"]),
    alt: "Illustration of an ORBITAL label: part DRV-550X-IND, bin 5B with a worn top bar on the first character",
  },
});

export const SPECIMEN_IDS = Object.freeze(Object.keys(SPECIMENS));

// The full read value with its disputed character swapped for another one of the pair.
export const withChar = (spec, char) => spec.value.slice(0, spec.at) + char + spec.value.slice(spec.at + 1);

// The catalog's answer for a specimen's read: the real matcher over the specimen's rows.
export function matchSpecimen(spec) {
  const result = createCatalogMatcher(spec.rows)({ manufacturer: spec.make, partNumber: spec.part, revision: spec.value });
  return { kind: result.kind, candidates: result.candidates ?? [] };
}
