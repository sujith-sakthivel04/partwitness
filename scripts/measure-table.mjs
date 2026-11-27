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
    ...rows.map(({ entry, result, values, match, sources, diagnostics }) => {
      const cell = name => (entry.manufacturer === null ? "n/a" : `${yes(values && normalize(values[name]) === normalize(entry[name]))}${reconciled && sources?.[name] === "ocr" ? " (from OCR)" : ""}`);
      return `| ${entry.file} | ${entry.expectedKind} | ${STATES.includes(result.state) ? result.state : "other"} | ${FIELDS.map(cell).join(" | ")} | ${match.kind} | ${yes(match.kind === entry.expectedKind)} | ${result.state === "proposed" ? Math.round(result.ms) : "n/a"} | ${reasonOf(result)}${formatDiagnostics(diagnostics)} |`;
    }),
    "",
    `Exact fields (of ${withTruth.length} labels with true fields): manufacturer ${exact("manufacturer")}, part number ${exact("partNumber")}, revision ${exact("revision")}.`,
    `Verdict agrees with expected: ${agree} of ${rows.length}.`,
    `FALSE UNIQUE MATCHES: ${falseUnique.length}${falseUnique.length ? ` (${falseUnique.map(({ entry }) => entry.file).join(", ")})` : ""}.`,
    `Model latency over ${times.length} proposed reads: p50 ${secs(50)}, p95 ${secs(95)}.`,
    `Reads that did not produce a proposal (timeout, cap or failure): ${rows.length - times.length}.`,
    `Reasons for reads without a proposal: ${reasonSummary(rows)}.`,
    ...diagnosticSummary(rows),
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

// ---- why an invalid reply was invalid (diagnostics for the owner run) ----------------------------------------------------
// The fixtures are synthetic and the reply is only ever shown as three arrays of whole numbers under the three field names plus a
// category code from a fixed list; any other text in a reply (keys, strings, nested values) is dropped and never printed.
export const FAILURE_CATEGORIES = Object.freeze(["not-json", "keys", "not-array", "bad-index", "reused", "not-allowed", "non-consecutive", "prefix", "serial", "line", "other"]);
const NAMES = ["manufacturer", "partNumber", "revision"];

// The three index arrays of a reply, whole numbers only (at most 12 each), or null when the reply is not an object with arrays.
export function indicesOf(raw) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out = {};
  for (const name of NAMES) {
    if (Array.isArray(parsed[name])) out[name] = parsed[name].filter(Number.isInteger).slice(0, 12);
  }
  return Object.keys(out).length ? out : null;
}

// The category of the first thing wrong with one reply. `validate(raw)` is the app's own validateProposal, bound to this label's
// tokens (it throws on a bad reply); `tokenCount` and `allowed` (a Set of indices the model may use) let the broad
// "Invalid token index" error be told apart. Returns { category, indices }; category "valid" when it passes.
export function classifyReply(raw, { validate, tokenCount, allowed }) {
  const indices = indicesOf(raw);
  try {
    validate(raw);
    return { category: "valid", indices };
  } catch (error) {
    if (error?.name === "SyntaxError") return { category: "not-json", indices };
    const message = typeof error?.message === "string" ? error.message : "";
    if (/^Expected exactly three field keys/.test(message)) return { category: "keys", indices };
    if (/must be an index array/.test(message)) return { category: "not-array", indices };
    if (/^Prefix token cannot/.test(message)) return { category: "prefix", indices };
    if (/^Serial token cannot/.test(message)) return { category: "serial", indices };
    if (/must be on the same line/.test(message)) return { category: "line", indices };
    if (/^Invalid token index/.test(message)) {
      let parsed;
      try { parsed = JSON.parse(raw); } catch { return { category: "other", indices }; }
      const used = new Set();
      for (const name of NAMES) {
        const list = Array.isArray(parsed?.[name]) ? parsed[name] : [];
        for (const [position, index] of list.entries()) {
          if (!Number.isInteger(index) || Object.is(index, -0) || index < 0 || index >= tokenCount) return { category: "bad-index", indices };
          if (used.has(index)) return { category: "reused", indices };
          if (allowed && !allowed.has(index)) return { category: "not-allowed", indices };
          if (position > 0 && index !== list[position - 1] + 1) return { category: "non-consecutive", indices };
          used.add(index);
        }
      }
    }
    return { category: "other", indices };
  }
}

// `diagnostics` is one { category, indices } per model reply of the read, in order: [first attempt, repair retry]. Printed as
// "attempt 1: bad-index {...}; attempt 2 (repair retry): reused {...}". Anything outside the fixed categories prints "other".
export function formatDiagnostics(diagnostics) {
  if (!Array.isArray(diagnostics) || !diagnostics.length) return "";
  const parts = diagnostics.slice(0, 2).map((item, index) => {
    const category = FAILURE_CATEGORIES.includes(item?.category) ? item.category : item?.category === "valid" ? "valid" : "other";
    const indices = item?.indices && typeof item.indices === "object" ? Object.fromEntries(NAMES.filter(name => Array.isArray(item.indices[name])).map(name => [name, item.indices[name].filter(Number.isInteger).slice(0, 12)])) : null;
    return `attempt ${index + 1}${index === 1 ? " (repair retry)" : ""}: ${category}${indices && Object.keys(indices).length ? ` ${JSON.stringify(indices)}` : ""}`;
  });
  return ` [${parts.join("; ")}${diagnostics.length === 1 ? "; no repair retry reply" : ""}]`;
}

// Summary lines: the category of the last reply of each failed read, and whether the failure was on the first attempt only or
// still there after the repair retry.
export function diagnosticSummary(rows) {
  const withDiagnostics = rows.filter(({ diagnostics }) => Array.isArray(diagnostics) && diagnostics.length);
  if (!withDiagnostics.length) return [];
  const counts = new Map();
  for (const { diagnostics } of withDiagnostics) {
    const last = diagnostics[Math.min(diagnostics.length, 2) - 1]?.category;
    const category = FAILURE_CATEGORIES.includes(last) ? last : "other";
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const byCategory = FAILURE_CATEGORIES.filter(category => counts.has(category)).map(category => `${category} ${counts.get(category)}`).join(", ");
  const twice = withDiagnostics.filter(({ diagnostics }) => diagnostics.length >= 2).length;
  return [
    `Invalid replies by category (the last reply of each read): ${byCategory}.`,
    `Invalid on the first attempt and again after the repair retry: ${twice} of ${withDiagnostics.length}; only the first attempt was seen: ${withDiagnostics.length - twice}.`,
  ];
}

// EXPERIMENT (measurement only, never used by the app): keep an S/N label token that the confidence filter would otherwise drop.
// General rule, no fixture names: a token that is exactly an S/N label (S/N, SN, with an optional : = # .) whose confidence is below the
// threshold is returned with its confidence raised to the threshold, but only if its index is NOT in `removed` (the indices the existing
// privacy allowlist, buildShareableTokens, already removed). Indices, texts and positions never change, no token is added or removed, and
// serial values are never touched (the allowlist keeps them out regardless). Returns the new list and what changed, for the report.
const SN_LABEL = /^S\/?N\s*[:=#.]?$/i;
export function retainSerialLabels(tokens, { removed, threshold }) {
  const blocked = new Set(removed);
  const changed = [];
  const out = tokens.map((token, index) => {
    if (blocked.has(index) || !SN_LABEL.test(token.text) || !(token.confidence < threshold)) return token;
    changed.push({ index, text: token.text, from: Math.round(token.confidence), to: threshold });
    return { ...token, confidence: threshold };
  });
  return { tokens: out, changed };
}
