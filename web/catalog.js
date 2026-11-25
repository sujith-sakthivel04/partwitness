import groups from "../contracts/confusable-map.json" with { type: "json" };

export const catalog = Object.freeze([
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" },
  { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" },
  // Appended: the same rows, in the same order, as CATALOG_ROWS in scripts/seed-emulator.js after its first four (the
  // seeded confusable pairs, then the rows for the measurement fixtures). A test keeps the two lists equal.
  { manufacturer: "ACME", partNumber: "RLY-5S10-24", revision: "A" },
  { manufacturer: "ACME", partNumber: "RLY-SS10-24", revision: "A" },
  { manufacturer: "ACME", partNumber: "VLV-1L20-9", revision: "A" },
  { manufacturer: "ACME", partNumber: "VLV-1I20-9", revision: "A" },
  { manufacturer: "ACME", partNumber: "MTR-Z200-48", revision: "A" },
  { manufacturer: "ACME", partNumber: "MTR-2200-48", revision: "A" },
  { manufacturer: "ACME", partNumber: "CTL-G600-12", revision: "A" },
  { manufacturer: "ACME", partNumber: "CTL-6600-12", revision: "A" },
  { manufacturer: "ACME", partNumber: "SNS-0P30-15", revision: "A" },
  { manufacturer: "ACME", partNumber: "SNS-OP30-15", revision: "A" },
  { manufacturer: "KINETIX", partNumber: "CAM-7741-LNS", revision: "A" },
  { manufacturer: "ORBITAL", partNumber: "ENC-77K-300", revision: "D" },
  { manufacturer: "NOVATEK", partNumber: "VLV-3300-HP", revision: "E" },
  { manufacturer: "NOVATEK", partNumber: "PMP-9100-AC", revision: "F" },
  { manufacturer: "ORBITAL", partNumber: "SNR-4410-TMP", revision: "A" },
  { manufacturer: "KINETIX", partNumber: "BRK-6200-48", revision: "C" },
  { manufacturer: "NOVATEK", partNumber: "REG-5500-DC", revision: "H" },
].map(Object.freeze));

const confusables = new Map(Object.entries(groups).flatMap(([chars, key]) =>
  [...chars].map(char => [char, key]),
));

export function normalize(value) {
  return value.toUpperCase().replace(/\s+/g, "");
}

export function skeleton(value) {
  return [...value].map(char => confusables.get(char) ?? char).join("");
}

function normalizedFields({ manufacturer, partNumber, revision }) {
  return [manufacturer, partNumber, revision].map(normalize);
}

function skeletonKey(fields) {
  return JSON.stringify(fields.map(skeleton));
}

export function createCatalogMatcher(rows) {
  const index = new Map();
  for (const row of rows) {
    const key = skeletonKey(normalizedFields(row));
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }

  return read => {
    const exact = normalizedFields(read);
    const candidates = exact.every(Boolean) ? index.get(skeletonKey(exact)) : undefined;
    if (!candidates) return { kind: "NONE", candidates: [] };
    if (candidates.length > 1) return { kind: "AMBIGUOUS", candidates };
    const [catalogRow] = candidates;
    if (normalizedFields(catalogRow).every((value, index) => value === exact[index])) {
      return { kind: "UNIQUE", candidates };
    }
    return { kind: "NEEDS_REVIEW", read, catalogRow };
  };
}

export const matchCatalog = createCatalogMatcher(catalog);

const isFilled = value => typeof value === "string" && normalize(value) !== "";

// The catalog rows that share the read fields' skeleton key, exact matches first. This is the
// same bucket the matcher uses, so a reviewer sees exactly the rows that made a read ambiguous.
// Never throws: missing or non-text fields, or rows without text fields, give an empty list.
export function candidatesFor(fields, rows) {
  if (!fields || !Array.isArray(rows)) return [];
  const read = [fields.manufacturer, fields.partNumber, fields.revision];
  if (!read.every(isFilled)) return [];
  const exact = read.map(normalize);
  const key = skeletonKey(exact);
  const bucket = rows.filter(row => row && [row.manufacturer, row.partNumber, row.revision].every(isFilled) &&
    skeletonKey(normalizedFields(row)) === key);
  const isExact = row => normalizedFields(row).every((value, index) => value === exact[index]);
  return [...bucket.filter(isExact), ...bucket.filter(row => !isExact(row))];
}
