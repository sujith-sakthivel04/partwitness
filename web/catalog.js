import groups from "../contracts/confusable-map.json" with { type: "json" };

export const catalog = Object.freeze([
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" },
  { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" },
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
