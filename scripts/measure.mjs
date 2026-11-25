// Measures the real OCR and the real catalog matcher over the 20 fixtures in web/test/fixtures/measure/, inside real headless
// Chrome (DevTools protocol, no dependencies), the way scripts/checklist-cdp.mjs drives a browser.
//
//   node scripts/measure.mjs                 3 passes over the 20 fixtures, prints a report, writes the JSON files below
//   RUNS=1 node scripts/measure.mjs          one pass
//   node scripts/measure.mjs --set stress    the same on the stress set in web/test/fixtures/stress/ (synthetic phone-photo trouble)
//   node scripts/measure.mjs --nano-url      print the URL for scripts/measure-nano.html (owner run, Chrome with Nano)
//
// What it measures: the OCR (Tesseract, as web/ocr.js runs it), then the capture page's no-model reading: the first token is
// the manufacturer, and the part number and revision follow their P/N and REV prefixes (web/manual-entry.js manualFallback),
// then the real matcher (web/catalog.js matchCatalog) over the real catalog. It does NOT run the on-device model, which needs
// Gemini Nano, so it reports no model accuracy and no on-device latency.
//
// It starts its own Vite dev server on port 5199 (a Vite page is needed to load the app's modules) and its own Chrome, and stops
// both. It writes web/test/fixtures/measure/ocr-tokens.json (the tokens each label produced, used by measure-nano.html so the
// model sees the same input) and measure-results.json. Nothing here logs OCR text to the console or sends it anywhere.
// Exit code 3 if any FALSE UNIQUE MATCH is found.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const web = join(root, "web");
const SET = process.argv.includes("--set") ? process.argv[process.argv.indexOf("--set") + 1] : "measure";
if (!["measure", "stress"].includes(SET)) { console.error("--set must be measure or stress"); process.exit(2); }
const fixtures = join(web, "test", "fixtures", SET);
const PORT = Number(process.env.MEASURE_PORT ?? 5199);
const BASE = `http://localhost:${PORT}`;
const RUNS = Math.max(1, Number(process.env.RUNS ?? 3));
const CHROME = process.env.CHROME ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

if (process.argv.includes("--nano-url")) {
  const page = join(root, "scripts", "measure-nano.html").replaceAll("\\", "/");
  console.log(`1. cd web && npm start        (needs web/.env.local with the Firebase web config, see README)`);
  console.log(`2. In Chrome with Gemini Nano open:`);
  console.log(`   http://localhost:5173/@fs/${page.replace(/^\//, "")}?measure=1`);
  process.exit(0);
}

// ---- pure helpers (exported so the test can check them) ----------------------------------------------------------
export const normalizeValue = value => String(value ?? "").toUpperCase().replace(/\s+/g, "");

// Nearest-rank percentile of a list of numbers.
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Is `truth` present in the tokens, as one token or as the join of up to 4 neighbouring tokens on one line?
export function recalled(truth, tokens) {
  const want = normalizeValue(truth);
  if (!want) return false;
  for (let start = 0; start < tokens.length; start++) {
    let joined = "";
    for (let end = start; end < Math.min(tokens.length, start + 4); end++) {
      if (end > start && tokens[end].lineIndex !== tokens[start].lineIndex) break;
      joined += normalizeValue(tokens[end].text);
      if (joined === want) return true;
      if (joined.length > want.length) break;
    }
  }
  return false;
}

const sameRow = (row, truth) => ["manufacturer", "partNumber", "revision"].every(name => normalizeValue(row?.[name]) === normalizeValue(truth[name]));

// `runs` is the per-fixture result of the first pass; `manifest` has the truth. Returns the numbers the report prints.
export function summarize(manifest, first, allRuns) {
  const fields = ["manufacturer", "partNumber", "revision"];
  const withTruth = manifest.filter(entry => entry.manufacturer !== null);
  const recall = Object.fromEntries(fields.map(name => [name, { found: 0, of: withTruth.length }]));
  const seeded = Object.fromEntries(fields.map(name => [name, { exact: 0, of: withTruth.length }]));
  const verdicts = [];
  const perFile = [];
  const falseUnique = [];
  manifest.forEach((entry, index) => {
    const got = first[index];
    if (entry.manufacturer !== null) {
      for (const name of fields) {
        if (recalled(entry[name], got.tokens)) recall[name].found++;
        if (normalizeValue(got.values[name]) === normalizeValue(entry[name])) seeded[name].exact++;
      }
    }
    perFile.push({ file: entry.file, category: entry.category, tokenCount: got.tokens.length, values: got.values, kind: got.kind, ocrMs: Math.round(got.ocrMs), timedOut: Boolean(got.timedOut), pass: got.pass ?? "first", sizes: got.imageSizes });
    verdicts.push({ file: entry.file, category: entry.category, expected: entry.expectedKind, actual: got.kind, agree: got.kind === entry.expectedKind });
    const truth = { manufacturer: entry.manufacturer, partNumber: entry.partNumber, revision: entry.revision };
    // UNIQUE is only right when the label is a catalog part, the catalog row is that part, and the matcher agrees it is unique.
    if (got.kind === "UNIQUE" && (entry.expectedKind !== "UNIQUE" || !sameRow(got.candidates?.[0], truth))) falseUnique.push(entry.file);
  });
  const matrix = {};
  for (const { expected, actual } of verdicts) {
    matrix[expected] ??= {};
    matrix[expected][actual] = (matrix[expected][actual] ?? 0) + 1;
  }
  const ocrMs = allRuns.flatMap(run => run.map(result => result.ocrMs));
  const matchMs = allRuns.flatMap(run => run.map(result => result.matchMs));
  const cold = allRuns[0][0].ocrMs;
  const stable = allRuns.every(run => run.every((result, index) => result.kind === first[index].kind && JSON.stringify(result.values) === JSON.stringify(first[index].values)));
  return {
    stableAcrossPasses: stable,
    labelsWithTrueFields: withTruth.length,
    perFile, recall, seeded, verdicts, agreeing: verdicts.filter(v => v.agree).length, matrix, falseUnique,
    latency: {
      runs: allRuns.length, reads: ocrMs.length, coldFirstReadMs: cold,
      ocr: { p50: percentile(ocrMs, 50), p95: percentile(ocrMs, 95), max: Math.max(...ocrMs) },
      match: { p50: percentile(matchMs, 50), p95: percentile(matchMs, 95), max: Math.max(...matchMs) },
    },
  };
}

// ---- the browser side -----------------------------------------------------------------------------------------------
// Runs inside Chrome on a root-level page of the dev server, so the app's own modules load exactly as they do in the app.
const PAGE_SCRIPT = (dir, files, runs) => `(async () => {
  const { readLabel } = await import("/ocr.js");
  const { readWithFallback } = await import("/ocr-fallback.js");
  const { normalizeTokens } = await import("/privacy/redact.js");
  const { manualFallback, matchManualEntry } = await import("/manual-entry.js");
  const { labelImageSize, ocrImageSize, rescaleTokens } = await import("/image-prep.js");
  // The page here is an SVG document with no <canvas>, so an OffscreenCanvas does what capture.js does with a canvas.
  const draw = async (bitmap, size) => {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return canvas.convertToBlob({ type: "image/png" });
  };
  const out = [];
  for (let run = 0; run < ${runs}; run++) {
    const results = [];
    for (const file of ${JSON.stringify(files)}) {
      const blob = await (await fetch("/test/fixtures/${dir}/" + file)).blob();
      // the same two steps capture.js takes: keep a label image, then give OCR its own image (web/image-prep.js)
      const original = await createImageBitmap(blob);
      const originalSize = [original.width, original.height];
      const kept = await draw(original, labelImageSize(original.width, original.height));
      original.close();
      const keptBitmap = await createImageBitmap(kept);
      const ocrSize = ocrImageSize(keptBitmap.width, keptBitmap.height);
      const ocrBlob = ocrSize.scale === 1 ? kept : await draw(keptBitmap, ocrSize);
      keptBitmap.close();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const t0 = performance.now();
      let read = [];
      let pass = "first";
      let timedOut = false;
      try {
        // the fallback passes (web/ocr-fallback.js) share this one 20 s deadline, as they do on the page; FALLBACK=off measures the first pass alone
        if (${JSON.stringify(process.env.FALLBACK === "off")}) read = await readLabel(ocrBlob, { signal: controller.signal });
        else ({ tokens: read, pass } = await readWithFallback(ocrBlob, { read: readLabel, signal: controller.signal, deadlineAt: t0 + 20000, now: () => performance.now() }));
      } catch (error) {
        timedOut = true;
      }
      const t1 = performance.now();
      clearTimeout(timer);
      read = rescaleTokens(read, ocrSize.scale);
      // The step after OCR takes microseconds and the page timer only has 0.1 ms resolution, so time 500 repeats and divide.
      const REPEATS = 500;
      const t2start = performance.now();
      for (let i = 0; i < REPEATS; i++) matchManualEntry(manualFallback("unavailable", normalizeTokens(read)));
      const matchMs = (performance.now() - t2start) / REPEATS;
      const tokens = normalizeTokens(read);
      const values = manualFallback("unavailable", tokens);
      const { match } = matchManualEntry(values);
      results.push({
        file, ocrMs: t1 - t0, matchMs, timedOut, pass, kind: match.kind, values,
        imageSizes: { original: originalSize, ocr: [ocrSize.width, ocrSize.height] },
        candidates: match.candidates ?? (match.catalogRow ? [match.catalogRow] : []),
        tokens: tokens.map(({ text, confidence, bbox, lineIndex }) => ({ text, confidence, bbox, lineIndex })),
      });
    }
    out.push(results);
  }
  return JSON.stringify(out);
})()`;

export async function startVite() {
  const log = [];
  const child = spawn(process.execPath, [join(web, "node_modules", "vite", "bin", "vite.js"), "--host", "localhost", "--port", String(PORT), "--strictPort"], { cwd: web, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => log.push(String(chunk)));
  child.stderr.on("data", chunk => log.push(String(chunk)));
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    try { if ((await fetch(`${BASE}/favicon.svg`)).ok) return child; } catch { /* not up yet */ }
    if (child.exitCode !== null) throw new Error(`Vite exited: ${log.join("").slice(-300)}`);
  }
  child.kill();
  throw new Error(`Vite did not start on port ${PORT}: ${log.join("").slice(-300)}`);
}

export async function launchChrome() {
  if (!CHROME) throw new Error("Chrome was not found. Set CHROME to its path.");
  const dir = mkdtempSync(join(tmpdir(), "pw-measure-"));
  const child = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: "ignore" });
  let port, path;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try { [port, path] = readFileSync(join(dir, "DevToolsActivePort"), "utf8").trim().split(/\r?\n/); } catch { /* not yet */ }
  }
  if (!port) { child.kill(); throw new Error("Chrome did not open a debugging port."); }
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("DevTools connection failed.")); });
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const waiting = pending.get(message.id);
    if (waiting) { pending.delete(message.id); message.error ? waiting.reject(new Error(message.error.message)) : waiting.resolve(message.result); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const close = async () => {
    try { await send("Browser.close"); } catch { /* already gone */ }
    child.kill();
    await sleep(500);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
  };
  return { send: (method, params) => send(method, params, sessionId), close };
}

// ---- the report ----------------------------------------------------------------------------------------------------
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : "n/a");
const ms = value => (value === null ? "n/a" : value >= 10 ? `${Math.round(value)} ms` : `${value.toFixed(3)} ms`);

export function report(summary, manifest) {
  const lines = [];
  const { recall, seeded, latency } = summary;
  lines.push(`Fixtures: ${manifest.length} (${summary.labelsWithTrueFields} with true fields, ${manifest.length - summary.labelsWithTrueFields} unreadable). Passes: ${latency.runs}${latency.runs > 1 ? ` (same fields and verdict in every pass: ${summary.stableAcrossPasses})` : ""}.`, "");
  lines.push("OCR token recall per field (true value present as a token or a same-line join), and exact value in the no-model reading:", "");
  lines.push("| Field | Token recall | Exact in the no-model reading |", "|---|---|---|");
  for (const name of ["manufacturer", "partNumber", "revision"]) {
    lines.push(`| ${name} | ${recall[name].found}/${recall[name].of} (${pct(recall[name].found, recall[name].of)}) | ${seeded[name].exact}/${seeded[name].of} (${pct(seeded[name].exact, seeded[name].of)}) |`);
  }
  lines.push("", `Matcher verdict vs expected: ${summary.agreeing}/${manifest.length} agree.`, "", "| Expected \\ Actual | UNIQUE | AMBIGUOUS | NEEDS_REVIEW | NONE |", "|---|---|---|---|---|");
  for (const kind of ["UNIQUE", "AMBIGUOUS", "NEEDS_REVIEW", "NONE"]) {
    const row = summary.matrix[kind] ?? {};
    lines.push(`| ${kind} | ${["UNIQUE", "AMBIGUOUS", "NEEDS_REVIEW", "NONE"].map(actual => row[actual] ?? 0).join(" | ")} |`);
  }
  const disagreements = summary.verdicts.filter(v => !v.agree);
  lines.push("", disagreements.length ? "Disagreements:" : "No disagreements.", "");
  for (const v of disagreements) lines.push(`- ${v.file}: expected ${v.expected}, got ${v.actual}`);
  if (SET === "stress") {
    lines.push("", "Per image (first pass; sizes are original / given to OCR):", "", "| Image | Category | Original | OCR input | Tokens | Manufacturer | Part number | Revision | Verdict | Expected | Pass kept | OCR ms |", "|---|---|---|---|---|---|---|---|---|---|---|---|");
    summary.perFile.forEach((row, i) => lines.push(`| ${row.file} | ${row.category} | ${row.sizes.original.join("x")} | ${row.sizes.ocr.join("x")} | ${row.tokenCount} | ${row.values.manufacturer || "(empty)"} | ${row.values.partNumber || "(empty)"} | ${row.values.revision || "(empty)"} | ${row.kind}${row.timedOut ? " (timed out)" : ""} | ${manifest[i].expectedKind} | ${row.pass} | ${row.ocrMs} |`));
    lines.push("", `Reads that hit the 20 s watchdog: ${summary.perFile.filter(row => row.timedOut).length}.`);
  }
  const keptFallback = summary.perFile.filter(row => row.pass !== "first");
  lines.push("", `Reads where a fallback OCR pass was kept: ${keptFallback.length}${keptFallback.length ? ` (${keptFallback.map(row => `${row.file}: ${row.pass}`).join(", ")})` : ""}.`);
  lines.push("", `FALSE UNIQUE MATCHES: ${summary.falseUnique.length}${summary.falseUnique.length ? ` (${summary.falseUnique.join(", ")})` : ""}`, "");
  lines.push(`Latency over ${latency.reads} reads (${latency.runs} passes x ${manifest.length}); the very first read of the first pass, which includes loading the OCR engine, took ${ms(latency.coldFirstReadMs)}:`, "");
  lines.push("| Step | p50 | p95 | max |", "|---|---|---|---|");
  lines.push(`| OCR (one read, a fresh worker each time, as the app does) | ${ms(latency.ocr.p50)} | ${ms(latency.ocr.p95)} | ${ms(latency.ocr.max)} |`);
  lines.push(`| Tokens to verdict (normalize, read the fields, match; mean of 500 repeats per label) | ${ms(latency.match.p50)} | ${ms(latency.match.p95)} | ${ms(latency.match.max)} |`);
  return lines.join("\n");
}

async function main() {
  const manifest = JSON.parse(readFileSync(join(fixtures, "manifest.json"), "utf8"));
  const vite = await startVite();
  let browser;
  try {
    browser = await launchChrome();
    await browser.send("Page.enable");
    await browser.send("Runtime.enable");
    await browser.send("Page.navigate", { url: `${BASE}/favicon.svg` });
    await sleep(1500);
    const { result, exceptionDetails } = await browser.send("Runtime.evaluate", {
      expression: PAGE_SCRIPT(SET, manifest.map(entry => entry.file), RUNS), awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    const allRuns = JSON.parse(result.value);
    const summary = summarize(manifest, allRuns[0], allRuns);
    writeFileSync(join(fixtures, "ocr-tokens.json"), JSON.stringify(Object.fromEntries(allRuns[0].map(r => [r.file, r.tokens])), null, 1) + "\n");
    writeFileSync(join(fixtures, SET === "measure" ? "measure-results.json" : "stress-results.json"), JSON.stringify({ measuredWith: "scripts/measure.mjs", ...summary }, null, 1) + "\n");
    console.log(report(summary, manifest));
    process.exitCode = summary.falseUnique.length ? 3 : 0;
  } finally {
    if (browser) await browser.close();
    vite.kill();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`measure failed: ${error.message}`); process.exit(1); });
}
