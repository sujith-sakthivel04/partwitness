const catalog = [
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" },
  { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "C" },
  { manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" },
];

const groups = { B8: "β", O0DQ: "o", I1L: "i", S5: "s", Z2: "z", G6: "g" };
const confusables = new Map(Object.entries(groups).flatMap(([chars, key]) =>
  [...chars].map(char => [char, key]),
));

function skeleton(value) {
  return [...value.toUpperCase().replace(/\s+/g, "")]
    .map(char => confusables.get(char) ?? char).join("");
}

function catalogKey({ manufacturer, partNumber, revision }) {
  return JSON.stringify([manufacturer, partNumber, revision].map(skeleton));
}

const index = new Map();
for (const row of catalog) {
  const key = catalogKey(row);
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(row);
}

export function matchCatalog(fields) {
  const { manufacturer, partNumber, revision } = fields;
  const candidates = [manufacturer, partNumber, revision].every(value => value.trim())
    ? index.get(catalogKey(fields)) ?? [] : [];
  // An exact OCR reading never breaks a tie within a confusable bucket.
  return {
    kind: candidates.length > 1 ? "AMBIGUOUS" : candidates.length === 1 ? "UNIQUE" : "NONE",
    candidates,
  };
}
