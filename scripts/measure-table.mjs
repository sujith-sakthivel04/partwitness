// Builds the copy-paste table that scripts/measure-nano.html prints. Pure (no browser, no model), so a test can run it.
// `rows` is one { entry, result, values, match } per fixture: the manifest entry, the interpret() result, the fields the model
// proposed (or null) and the real matcher's answer for them.
const FIELDS = ["manufacturer", "partNumber", "revision"];
const normalize = value => String(value ?? "").toUpperCase().replace(/\s+/g, "");

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

export function renderTable(manifest, rows, { availability = "unknown", userAgent = "" } = {}) {
  const withTruth = rows.filter(({ entry }) => entry.manufacturer !== null);
  const exact = name => withTruth.filter(({ entry, values }) => values && normalize(values[name]) === normalize(entry[name])).length;
  const sameRow = (row, entry) => FIELDS.every(name => normalize(row?.[name]) === normalize(entry[name]));
  const falseUnique = rows.filter(({ entry, match }) => match.kind === "UNIQUE" && (entry.expectedKind !== "UNIQUE" || !sameRow(match.candidates?.[0], entry)));
  const times = rows.filter(({ result }) => result.state === "proposed").map(({ result }) => result.ms);
  const agree = rows.filter(({ entry, match }) => match.kind === entry.expectedKind).length;
  const yes = value => (value ? "yes" : "no");
  const secs = p => (percentile(times, p) === null ? "n/a" : `${Math.round(percentile(times, p))} ms`);
  return [
    `Model: Chrome Gemini Nano via Firebase AI Logic ONLY_ON_DEVICE, availability ${availability}. Browser: ${userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? "unknown"}. Fixtures: ${rows.length}.`,
    "",
    "| Fixture | Expected | Model state | Manufacturer | Part number | Revision | Verdict | Verdict agrees | Model ms |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map(({ entry, result, values, match }) => {
      const cell = name => (entry.manufacturer === null ? "n/a" : yes(values && normalize(values[name]) === normalize(entry[name])));
      return `| ${entry.file} | ${entry.expectedKind} | ${result.state} | ${FIELDS.map(cell).join(" | ")} | ${match.kind} | ${yes(match.kind === entry.expectedKind)} | ${result.state === "proposed" ? Math.round(result.ms) : "n/a"} |`;
    }),
    "",
    `Exact fields (of ${withTruth.length} labels with true fields): manufacturer ${exact("manufacturer")}, part number ${exact("partNumber")}, revision ${exact("revision")}.`,
    `Verdict agrees with expected: ${agree} of ${rows.length}.`,
    `FALSE UNIQUE MATCHES: ${falseUnique.length}${falseUnique.length ? ` (${falseUnique.map(({ entry }) => entry.file).join(", ")})` : ""}.`,
    `Model latency over ${times.length} proposed reads: p50 ${secs(50)}, p95 ${secs(95)}.`,
    `Reads that did not produce a proposal (timeout, cap or failure): ${rows.length - times.length}.`,
  ].join("\n");
}
