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

// Why a read did not produce a proposal, as one of a fixed set of codes, from interpret()'s own result and nothing else:
//   state "timeout" -> timeout; state "capped" -> capped; reason "app-check" -> app-check;
//   state "failed" with no model request made (attempts 0, no usable tokens) -> no-usable-tokens;
//   state "failed" where the model did reply (a reply is present, only its presence is read) -> invalid-output;
//   state "failed" otherwise (the model call itself failed) -> model-error.
// Anything else prints "other". A proposal has no reason ("-"). interpret() does not say WHICH check an invalid reply broke (bad
// JSON, a bad index, a different line), so that is not split here. The model's text and error messages are never read or printed.
const STATES = ["proposed", "timeout", "capped", "failed"]; // interpret()'s own states; any other value prints as "other"
export const REASON_CODES =Object.freeze(["timeout", "capped", "app-check", "no-usable-tokens", "invalid-output", "model-error", "other"]);

export function reasonOf(result) {
  const state = result?.state;
  if (state === "proposed") return "-";
  if (state === "timeout") return "timeout";
  if (state === "capped") return "capped";
  if (state === "failed") {
    if (result.reason === "app-check") return "app-check";
    if (result.attempts === 0) return "no-usable-tokens";
    return result.rawText !== undefined ? "invalid-output" : "model-error";
  }
  return "other";
}

export function renderTable(manifest, rows, { availability = "unknown", userAgent = "", warmedUp = false, reconciled = false } = {}) {
  const withTruth = rows.filter(({ entry }) => entry.manufacturer !== null);
  const exact = name => withTruth.filter(({ entry, values }) => values && normalize(values[name]) === normalize(entry[name])).length;
  const sameRow = (row, entry) => FIELDS.every(name => normalize(row?.[name]) === normalize(entry[name]));
  const falseUnique = rows.filter(({ entry, match }) => match.kind === "UNIQUE" && (entry.expectedKind !== "UNIQUE" || !sameRow(match.candidates?.[0], entry)));
  const times = rows.filter(({ result }) => result.state === "proposed").map(({ result }) => result.ms);
  const agree = rows.filter(({ entry, match }) => match.kind === entry.expectedKind).length;
  const yes = value => (value ? "yes" : "no");
  const secs = p => (percentile(times, p) === null ? "n/a" : `${Math.round(percentile(times, p))} ms`);
  return [
    `Model: Chrome Gemini Nano via Firebase AI Logic ONLY_ON_DEVICE, availability ${availability}. Browser: ${userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? "unknown"}. Fixtures: ${rows.length}.${warmedUp ? " Timings are after 1 warm-up read (not counted anywhere)." : ""}${reconciled ? " Fields are reconciled with the plain OCR reading as the app does; (from OCR) marks a field taken from it instead of the model." : ""}`,
    "",
    `| Fixture | Expected | Model state | Manufacturer | Part number | Revision | Verdict | Verdict agrees | Model ms${warmedUp ? " (after 1 warm-up read)" : ""} | Reason |`,
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map(({ entry, result, values, match, sources }) => {
      const cell = name => (entry.manufacturer === null ? "n/a" : `${yes(values && normalize(values[name]) === normalize(entry[name]))}${reconciled && sources?.[name] === "ocr" ? " (from OCR)" : ""}`);
      return `| ${entry.file} | ${entry.expectedKind} | ${STATES.includes(result.state) ? result.state : "other"} | ${FIELDS.map(cell).join(" | ")} | ${match.kind} | ${yes(match.kind === entry.expectedKind)} | ${result.state === "proposed" ? Math.round(result.ms) : "n/a"} | ${reasonOf(result)} |`;
    }),
    "",
    `Exact fields (of ${withTruth.length} labels with true fields): manufacturer ${exact("manufacturer")}, part number ${exact("partNumber")}, revision ${exact("revision")}.`,
    `Verdict agrees with expected: ${agree} of ${rows.length}.`,
    `FALSE UNIQUE MATCHES: ${falseUnique.length}${falseUnique.length ? ` (${falseUnique.map(({ entry }) => entry.file).join(", ")})` : ""}.`,
    `Model latency over ${times.length} proposed reads: p50 ${secs(50)}, p95 ${secs(95)}.`,
    `Reads that did not produce a proposal (timeout, cap or failure): ${rows.length - times.length}.`,
    `Reasons for reads without a proposal: ${reasonSummary(rows)}.`,
    ...(reconciled ? [`Fields shown from OCR instead of the model: ${rows.reduce((n, { sources }) => n + Object.values(sources ?? {}).filter(source => source === "ocr").length, 0)}.`] : []),
  ].join("\n");
}

// "timeout 2, invalid-output 1" in the fixed order of REASON_CODES, or "none".
export function reasonSummary(rows) {
  const counts = new Map();
  for (const { result } of rows) {
    const reason = reasonOf(result);
    if (reason !== "-") counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const parts = REASON_CODES.filter(code => counts.has(code)).map(code => `${code} ${counts.get(code)}`);
  return parts.length ? parts.join(", ") : "none";
}

// The one-line explanation shown when the owner run stops. Our own code's errors (Error, TypeError, RangeError, SyntaxError) show
// their name and message, cut to 200 characters; anything else (a browser or model error object) shows its name only, because its
// message can carry model output. It never reads tokens, fields or image data, and it names the fixture the run stopped on.
export function describeStop(error, file) {
  const own = error instanceof Error && ["Error", "TypeError", "RangeError", "SyntaxError"].includes(error.name);
  const name = typeof error?.name === "string" ? error.name.slice(0, 60) : "Error";
  const detail = own && typeof error.message === "string" && error.message ? `: ${error.message.slice(0, 200)}` : "";
  return `The run stopped${file ? ` (stopped on ${file})` : ""}: ${name}${detail}.`;
}
