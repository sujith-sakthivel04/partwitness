// Does the production build work under the hosting security headers in firebase.json, with no CSP violations?
//   node scripts/csp-check.mjs        (needs the emulator stack: .\start.ps1 -NoBrowser; it never touches a real project)
// It builds web/ into web/dist-csp with the emulator hosts switched on (VITE_USE_EMULATORS=1, so no real Firebase project is contacted),
// serves that folder with the exact headers from firebase.json (plus the two emulator origins in connect-src, test only), opens all four
// pages in headless Chrome, runs an OCR read on a sample, opens the second-opinion dialog, and reports every console message that looks like
// a CSP violation. Prints one JSON line per page; exits 1 on any violation. The build folder is removed at the end.
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Page, launchChrome, sleep } from "./cdp-lite.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const web = join(root, "web");
const out = join(web, "dist-csp");
const config = JSON.parse(readFileSync(join(root, "firebase.json"), "utf8"));
const rules = config.hosting.headers;
const TEST_ORIGINS = "http://127.0.0.1:8080 http://127.0.0.1:9099 http://localhost:8080 http://localhost:9099";

const build = spawnSync("npx", ["vite", "build", "--outDir", "dist-csp", "--emptyOutDir"], { cwd: web, shell: true, encoding: "utf8", env: { ...process.env, VITE_USE_EMULATORS: "1" } });
if (build.status !== 0) { console.log(build.stdout.slice(-800), build.stderr.slice(-800)); process.exit(1); }

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".gz": "application/gzip", ".json": "application/json", ".woff2": "font/woff2" };
function headersFor(path) {
  const all = [];
  for (const rule of rules) {
    const source = rule.source;
    const matches = source === "**" || (source.endsWith("/**") && path.startsWith(source.slice(0, -2)));
    if (matches) all.push(...rule.headers);
  }
  // CSP_STRIP removes one piece of the policy: a negative control that proves this check can fail.
  const strip = process.env.CSP_STRIP || "never-matches-anything";
  return all.map(({ key, value }) => [key, key === "Content-Security-Policy" ? value.replace("connect-src 'self'", `connect-src 'self' ${TEST_ORIGINS}`).replace(strip, "") : value]);
}
const server = createServer((request, response) => {
  let path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") path = "/index.html";
  const file = normalize(join(out, path));
  if (!file.startsWith(out) || !existsSync(file) || !statSync(file).isFile()) { response.writeHead(404); response.end("not found"); return; }
  response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", ...Object.fromEntries(headersFor(path)) });
  createReadStream(file).pipe(response);
});
await new Promise(resolve => server.listen(5191, "localhost", resolve));
const BASE = "http://localhost:5191";

const browser = await launchChrome();
let violations = 0;
try {
  const page = await Page.open(browser, await browser.newContext());
  await page.send("Log.enable");
  const seen = [];
  const hosts = new Set();
  browser.on(message => {
    if (message.sessionId !== page.sessionId) return;
    if (message.method === "Network.requestWillBeSent" && /^https?:/.test(message.params.request.url)) hosts.add(new URL(message.params.request.url).host);
    if (message.method === "Log.entryAdded") seen.push(`${message.params.entry.source}/${message.params.entry.level}: ${message.params.entry.text.slice(0, 220)}`);
  });
  const check = async name => {
    const lines = [...page.console, ...seen].filter(line => /Content Security Policy|Refused to|violat/i.test(line));
    const other = [...page.console].filter(line => !lines.includes(line));
    violations += lines.length;
    console.log(JSON.stringify({ page: name, cspViolations: lines.length, lines: lines.slice(0, 4), otherConsole: other.length }));
    page.console.length = 0;
    seen.length = 0;
  };
  for (const name of ["index.html", "proof.html"]) { await page.goto(`${BASE}/${name}`); await sleep(2500); await check(name); }
  await page.goto(`${BASE}/review.html`);
  await page.waitFor(`document.querySelectorAll('#review-item option').length > 1`, 40000, "review items under CSP");
  await check("review.html (signed in, desk loaded)");
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.querySelectorAll('#item-picker option').length > 1`, 40000, "capture items under CSP");
  await page.click(`document.getElementById('worn')`);
  await page.waitFor(`document.querySelectorAll('#tokens li').length > 0`, 60000, "OCR tokens under CSP (wasm worker)");
  await page.click(`document.getElementById('second-opinion')`);
  await sleep(800);
  await check("capture.html (OCR with the wasm worker, dialog opened)");
  // Every host the pages talked to: this app's own origin and the two emulators, and nothing else (no Google script, no font CDN).
  const allowed = new Set(["localhost:5191", "127.0.0.1:8080", "127.0.0.1:9099"]);
  const strangers = [...hosts].filter(host => !allowed.has(host));
  violations += strangers.length;
  console.log(JSON.stringify({ hostsContacted: [...hosts].sort(), unexpected: strangers }));
} finally {
  await browser.close();
  server.close();
  rmSync(out, { recursive: true, force: true });
}
console.log(JSON.stringify({ totalViolations: violations }));
process.exit(violations ? 1 : 0);
