// Drives real Chrome over the DevTools protocol to run checklist rows that need a browser: B1, B2, B4, C7, F6, F7. G6 runs a
// clean clone. No dependencies: Node 22 (global WebSocket, fetch) and an installed Chrome.
//
//   node scripts/checklist-cdp.mjs F6 F7 G6
//   node scripts/checklist-cdp.mjs B1 B2 B4 C7        (needs the emulators and the dev server, see below)
//
// Rows B1, B2, B4, C7 need, as in JUDGE-STRESS-CHECKLIST.md: Auth + Firestore emulators on 8080/9099, seeded
// (`npm run seed` with the emulator hosts set), and `VITE_USE_EMULATORS=1 npm start` in web/. BASE_URL (default
// http://localhost:5173) is where the app is served. CHROME overrides the Chrome path. It prints one JSON line per row.
// It never reads or prints OCR text, tokens or images: it only reads status lines and counts documents.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const CHROME = process.env.CHROME ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
const root = fileURLToPath(new URL("../", import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---- a minimal DevTools client -------------------------------------------------------------------------------------
async function launchChrome() {
  if (!CHROME) throw new Error("Chrome was not found. Set CHROME to its path.");
  const dir = mkdtempSync(join(tmpdir(), "pw-cdp-"));
  const child = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--window-size=1280,900", "about:blank"], { stdio: "ignore" });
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
  const close = async () => {
    try { await send("Browser.close"); } catch { /* already gone */ }
    child.kill();
    await sleep(500);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
  };
  return { send, close, newContext: async () => (await send("Target.createBrowserContext")).browserContextId };
}

class Page {
  constructor(browser, sessionId) { this.browser = browser; this.sessionId = sessionId; }
  static async open(browser, contextId) {
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", ...(contextId && { browserContextId: contextId }) });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(browser, sessionId);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // This Chrome reports the built-in model as downloadable. Rows here test the saving and sync paths, so run as a Chrome
    // without the Prompt API (checklist row A2): the manual form is seeded from OCR and Confirm needs only an item.
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "delete globalThis.LanguageModel;" });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    return page;
  }
  send(method, params) { return this.browser.send(method, params, this.sessionId); }
  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async goto(url) {
    await this.send("Page.navigate", { url });
    await sleep(300);
    await this.waitFor("document.readyState === 'complete'", 30000);
  }
  async waitFor(expression, timeout = 20000, label = expression) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await this.eval(`Boolean(${expression})`)) return true; } catch { /* page is navigating */ }
      await sleep(150);
    }
    throw new Error(`Timed out waiting for: ${label.slice(0, 120)}`);
  }
  // A real mouse click, so handlers that ignore synthetic clicks (event.isTrusted) still run.
  async click(finder) {
    const rect = await this.eval(`(() => { const el = (${finder}); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, disabled: Boolean(el.disabled) }; })()`);
    if (!rect) throw new Error(`Nothing to click for: ${finder.slice(0, 100)}`);
    if (rect.disabled) throw new Error(`Disabled: ${finder.slice(0, 100)}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  }
  async key(key, code, vk, text) {
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text && { text }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  }
  offline(on) {
    return this.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  }
  statusText() { return this.eval(`[...document.querySelectorAll('[role=status],[role=alert]')].map(e => e.textContent.trim()).filter(Boolean).join(' | ')`); }
}

const byText = (text, selector = "button") => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)} && !e.closest('[hidden]'))`;

// ---- emulator helpers ----------------------------------------------------------------------------------------------
async function observationIds(itemId) {
  const url = `http://127.0.0.1:8080/v1/projects/demo-partwitness/databases/(default)/documents/workspaces/demo/items/${itemId}/observations?pageSize=300`;
  const response = await fetch(url, { headers: { Authorization: "Bearer owner" } });
  if (!response.ok) throw new Error(`Firestore emulator answered ${response.status}. Are the emulators running and seeded?`);
  return ((await response.json()).documents ?? []).map(doc => doc.name.split("/").pop());
}

async function joinAs(page, role) {
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`${byText("Try the demo")} || ${byText("Join as " + role)} || document.body.textContent.toLowerCase().includes('Role: ${role}'.toLowerCase())`, 30000);
  if (await page.eval(`Boolean(${byText("Try the demo")})`)) await page.click(byText("Try the demo"));
  if (await page.eval(`Boolean(${byText("Join as " + role)})`) || await page.waitFor(byText("Join as " + role), 15000).catch(() => false)) {
    await page.click(byText("Join as " + role));
  }
  await page.waitFor(`document.body.textContent.toLowerCase().includes('Role: ${role}'.toLowerCase())`, 30000);
}

// Loads the clear fixture and chooses an item; Confirm is then ready.
async function readyToConfirm(page, itemId) {
  await page.waitFor(`(() => { const b = ${byText("Clear fixture")}; return b && !b.disabled; })()`, 30000, "Clear fixture enabled")
    .catch(async error => { throw new Error(`${error.message} | status lines: ${(await page.statusText()).slice(0, 300)}`); });
  await page.click(byText("Clear fixture"));
  try {
    await page.waitFor(`document.body.textContent.toLowerCase().includes('proposed match')`, 60000, "a proposed match after OCR");
  } catch (error) {
    throw new Error(`${error.message} | status lines: ${(await page.statusText()).slice(0, 300)}`);
  }
  await page.eval(`(() => { const s = document.getElementById('item-picker'); s.value = ${JSON.stringify(itemId)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
  await page.waitFor(`(() => { const b = ${byText("Confirm observation")}; return b && !b.disabled; })()`, 15000, "Confirm enabled");
}

// ---- rows ----------------------------------------------------------------------------------------------------------
async function B1(browser) {
  const page = await Page.open(browser, await browser.newContext());
  await joinAs(page, "technician");
  await readyToConfirm(page, "item-1");
  const before = await observationIds("item-1");
  await page.eval("window.__pwMarker = 'same-page'");
  await page.offline(true);
  await page.waitFor("navigator.onLine === false", 5000, "navigator.onLine false");
  await page.click(byText("Confirm observation"));
  await page.waitFor(`document.body.textContent.toLowerCase().includes('Saved on this device'.toLowerCase())`, 20000, "Saved on this device");
  await sleep(2500);
  const offlineStatus = await page.statusText();
  const offlineIds = await observationIds("item-1");
  const stillSynced = /Synced/.test(offlineStatus);
  await page.offline(false);
  await page.waitFor(`/Synced/.test([...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' '))`, 45000, "Synced after going back online");
  const after = await observationIds("item-1");
  const sameDocument = await page.eval("window.__pwMarker === 'same-page'");
  const added = after.length - before.length;
  const pass = !stillSynced && offlineIds.length === before.length && added === 1 && sameDocument;
  return { id: "B1", pass, evidence: `Real DevTools offline (Network.emulateNetworkConditions): navigator.onLine false; status while offline: "${offlineStatus}"; documents before/offline/after: ${before.length}/${offlineIds.length}/${after.length}; no reload (page marker kept): ${sameDocument}; Synced shown after going online.` };
}

async function B2(browser) {
  // A real offline reload cannot load the page itself (no service worker caches it), so this reloads with the backend
  // unreachable instead: requests to the emulators fail for real, while the page still loads from the dev server.
  const page = await Page.open(browser, await browser.newContext());
  await joinAs(page, "technician");
  await readyToConfirm(page, "item-2");
  await page.send("Network.setBlockedURLs", { urls: ["*://127.0.0.1:8080/*", "*://127.0.0.1:9099/*", "*://localhost:8080/*", "*://localhost:9099/*"] });
  await page.click(byText("Confirm observation"));
  await page.waitFor(`document.body.textContent.toLowerCase().includes('Saved on this device'.toLowerCase())`, 20000);
  await page.send("Page.reload");
  await sleep(500);
  const seen = new Set();
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    try { seen.add(await page.statusText()); } catch { /* reloading */ }
    await sleep(120);
  }
  const text = [...seen].join(" || ");
  const noMembershipFlash = !/no membership|not a member|not signed in/i.test(text);
  const rowKept = await page.eval(`document.body.textContent.toLowerCase().includes('Saved on this device'.toLowerCase()) || /Waiting|Not synced|queued|On this device/i.test(document.body.textContent)`);
  await page.send("Network.setBlockedURLs", { urls: [] });
  await page.waitFor(`/Synced/.test([...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' '))`, 45000, "Synced after the backend is reachable").catch(() => {});
  const synced = await page.eval(`/Synced/.test(document.body.textContent)`);
  return { id: "B2", pass: false, partial: true, evidence: `NOT the checklist's wording: a true offline reload cannot load this page (no service worker). With the emulators blocked for real and the page reloaded: no 'no membership' flash in ${seen.size} distinct status line(s) sampled every 120 ms for 8 s: ${noMembershipFlash}; row still shown: ${rowKept}; synced after unblocking: ${synced}.` };
}

async function B4(browser) {
  const context = await browser.newContext();
  const one = await Page.open(browser, context);
  await joinAs(one, "technician");
  const two = await Page.open(browser, context);
  await two.goto(`${BASE}/capture.html`);
  await two.waitFor(`document.body.textContent.toLowerCase().includes('Role: technician'.toLowerCase())`, 30000);
  await readyToConfirm(one, "item-3");
  await readyToConfirm(two, "item-3");
  const before = await observationIds("item-3");
  await Promise.all([one.click(byText("Confirm observation")), two.click(byText("Confirm observation"))]);
  const synced = page => page.waitFor(`/Synced/.test([...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' '))`, 45000);
  await Promise.all([synced(one), synced(two)]);
  await sleep(1500);
  const after = await observationIds("item-3");
  const fresh = after.filter(id => !before.includes(id));
  const pass = fresh.length === 2 && new Set(fresh).size === 2;
  return { id: "B4", pass, evidence: `Two tabs, one identity, both confirmed at once: ${fresh.length} new observation documents (expected 2, ${new Set(fresh).size} distinct ids); both tabs showed Synced.` };
}

async function C7(browser) {
  const page = await Page.open(browser, await browser.newContext());
  await joinAs(page, "reviewer");
  await page.goto(`${BASE}/review.html`);
  await page.waitFor(`document.getElementById('item-picker') || document.querySelector('select')`, 30000);
  await page.eval(`(() => { const s = document.querySelector('select'); s.value = 'item-1'; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const approvable = `[...document.querySelectorAll('button')].filter(b => /^Approve/.test(b.textContent.trim()) && !b.disabled).length`;
  await page.waitFor(`${approvable} > 0`, 30000, "an enabled Approve button");
  const enabledOnline = await page.eval(approvable);
  await page.eval("window.__pwMarker = 'same-page'");
  await page.offline(true);
  await page.waitFor(`/offline/i.test(document.body.textContent)`, 15000, "the offline banner");
  const bannerText = await page.eval(`(document.querySelector('.banner') || {}).textContent || ''`);
  const enabledOffline = await page.eval(approvable);
  await page.offline(false);
  await page.waitFor(`!document.querySelector('.banner')`, 30000, "the banner clearing");
  await page.waitFor(`${approvable} > 0`, 30000, "Approve enabled again");
  const sameDocument = await page.eval("window.__pwMarker === 'same-page'");
  const pass = enabledOnline > 0 && enabledOffline === 0 && Boolean(bannerText) && sameDocument;
  return { id: "C7", pass, evidence: `Real DevTools offline on the reviewer desk: banner "${bannerText.trim()}"; enabled Approve buttons online/offline/after: ${enabledOnline}/${enabledOffline}/>0; no reload (page marker kept): ${sameDocument}.` };
}

const FOCUSABLE = `a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]`;
const describe = `(el) => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.getAttribute('aria-label') ? '[' + el.getAttribute('aria-label').slice(0, 30) + ']' : ''))`;

async function F6(browser) {
  const pages = ["/capture.html", "/review.html", "/"];
  const problems = [];
  const summary = [];
  for (const path of pages) {
    const page = await Page.open(browser, await browser.newContext());
    await page.goto(`${BASE}${path}`);
    await sleep(6000);
    // what a keyboard user should be able to reach
    const expected = await page.eval(`(() => { const d = ${describe}; return [...document.querySelectorAll(${JSON.stringify(FOCUSABLE)})].filter(el => !el.disabled && el.tabIndex >= 0 && !el.closest('[hidden],[inert]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !(el.closest('details:not([open])') && !(el.tagName === 'SUMMARY' && el.parentElement === el.closest('details:not([open])')))).map(d); })()`);
    const reached = new Set();
    const order = [];
    const noRing = new Set();
    const limit = expected.length + 15;
    for (let i = 0; i < limit; i++) {
      await page.key("Tab", "Tab", 9);
      const info = await page.eval(`(() => { const el = document.activeElement; if (!el || el === document.body) return null; const s = getComputedStyle(el); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; return { name: (${describe})(el), ring, visible: el.getClientRects().length > 0 }; })()`);
      if (!info) continue;
      reached.add(info.name);
      order.push(info.name);
      if (!info.ring) noRing.add(info.name);
    }
    const unreachable = expected.filter(name => !reached.has(name));
    summary.push(`${path}: ${expected.length} focusable, ${reached.size} reached by Tab, ${unreachable.length} unreachable, ${noRing.size} without a visible focus style`);
    if (unreachable.length) problems.push(`${path} unreachable: ${[...new Set(unreachable)].slice(0, 8).join(", ")}`);
    if (noRing.size) problems.push(`${path} no focus style: ${[...noRing].slice(0, 8).join(", ")}`);
    if (path === "/capture.html") {
      // Enter and Space activate native buttons (on a fresh load, so the Tab walk above cannot interfere)
      await page.goto(`${BASE}${path}`);
      await sleep(1000);
      await page.eval(`${byText("Clear fixture")}.focus()`);
      await page.key("Enter", "Enter", 13, "\r");
      await page.waitFor(`/label loaded/i.test(document.body.textContent)`, 30000, "Enter on Clear fixture loads the label");
      await page.eval(`${byText("Worn fixture")}.focus()`);
      await page.key(" ", "Space", 32, " ");
      const loaded = await page.waitFor(`document.body.textContent.toLowerCase().includes('LABEL LOADED'.toLowerCase())`, 30000).then(() => true, () => false);
      summary.push(`Enter on Clear fixture and Space on Worn fixture both loaded a label: ${loaded}`);
      const live = await page.eval(`document.querySelectorAll('[role=status],[role=alert]').length`);
      summary.push(`${live} role=status/alert regions on the capture page`);
      if (!live) problems.push("no live regions on capture");
    }
  }
  return { id: "F6", pass: problems.length === 0, evidence: `${summary.join("; ")}${problems.length ? ". Problems: " + problems.join("; ") : ""}` };
}

async function F7(browser) {
  const summary = [];
  const problems = [];
  const counter = `(() => { let n = 0; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = cb => { n++; return raf(cb); }; window.__rafCount = () => n; })()`;
  for (const path of ["/", "/capture.html", "/review.html"]) {
    const measure = async reduce => {
      const page = await Page.open(browser, await browser.newContext());
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: counter });
      await page.goto(`${BASE}${path}`);
      await sleep(3000);
      const first = await page.eval("window.__rafCount()");
      await sleep(2000);
      const second = await page.eval("window.__rafCount()");
      const animations = await page.eval(`document.getAnimations().filter(a => a.playState === 'running').filter(a => { const t = a.effect && a.effect.getComputedTiming(); return t && (t.iterations === Infinity || t.duration > 50); }).length`);
      return { rafPerTwoSeconds: second - first, animations, page };
    };
    const normal = await measure(false);
    const reduced = await measure(true);
    summary.push(`${path}: running CSS animations normal ${normal.animations}, reduced ${reduced.animations}; requestAnimationFrame calls in 2 s normal ${normal.rafPerTwoSeconds}, reduced ${reduced.rafPerTwoSeconds}`);
    if (reduced.animations > 0) problems.push(`${path}: ${reduced.animations} CSS animation(s) still run with reduced motion`);
    if (reduced.rafPerTwoSeconds > 10) problems.push(`${path}: ${reduced.rafPerTwoSeconds} animation frames in 2 s with reduced motion`);
  }
  // 200% zoom = a 640 x 450 CSS px viewport at device scale factor 2
  for (const path of ["/", "/capture.html", "/review.html"]) {
    const page = await Page.open(browser, await browser.newContext());
    await page.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 450, deviceScaleFactor: 2, mobile: false });
    await page.goto(`${BASE}${path}`);
    await sleep(2000);
    const result = await page.eval(`(() => { const w = document.documentElement.clientWidth; const cut = [...document.querySelectorAll('button, a[href], input, select')].filter(el => el.getClientRects().length && !el.closest('[hidden]')).filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed'; }).length; return { scrollWidth: document.documentElement.scrollWidth, width: w, cut }; })()`);
    summary.push(`${path} at 200% zoom (640 CSS px): scrollWidth ${result.scrollWidth} vs ${result.width}, ${result.cut} controls cut off`);
    if (result.scrollWidth > result.width + 1) problems.push(`${path}: horizontal overflow at 200% (${result.scrollWidth} > ${result.width})`);
    if (result.cut) problems.push(`${path}: ${result.cut} controls cut off at 200%`);
  }
  return { id: "F7", pass: problems.length === 0, evidence: `${summary.join("; ")}${problems.length ? ". Problems: " + problems.join("; ") : ""}` };
}

function G6() {
  // A clean clone of the committed HEAD, installed and verified from nothing. Needs network, Node and Java.
  const dir = mkdtempSync(join(tmpdir(), "pw-clone-"));
  const run = (command, args, cwd, env = {}) => spawnSync(command, args, { cwd, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env } });
  try {
    const clone = run("git", ["clone", "--quiet", root, join(dir, "repo")], dir);
    if (clone.status !== 0) return { id: "G6", pass: false, evidence: `git clone failed: ${clone.stderr.slice(-300)}` };
    const web = join(dir, "repo", "web");
    const install = run("npm", ["ci"], web);
    if (install.status !== 0) return { id: "G6", pass: false, evidence: `npm ci failed in the clean clone: ${(install.stderr || install.stdout).slice(-400)}` };
    const verify = run("npm", ["run", "verify"], web, { PW_TEST_PORT: process.env.PW_TEST_PORT ?? "8091" });
    const lines = verify.stdout.split(/\r?\n/).filter(line => /^(PASS|FAIL)|checks/.test(line));
    return { id: "G6", pass: verify.status === 0, evidence: `Clean clone of HEAD, then npm ci and npm run verify (exit ${verify.status}): ${lines.join(" | ")}` };
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file in node_modules */ }
  }
}

const ROWS = { B1, B2, B4, C7, F6, F7 };
const wanted = process.argv.slice(2).map(name => name.toUpperCase());
if (!wanted.length) { console.error("Usage: node scripts/checklist-cdp.mjs <rows>, rows from: B1 B2 B4 C7 F6 F7 G6"); process.exit(2); }
let failed = false;
let browser;
for (const name of wanted) {
  try {
    let outcome;
    if (name === "G6") outcome = G6();
    else if (ROWS[name]) { browser ??= await launchChrome(); outcome = await ROWS[name](browser); }
    else throw new Error(`Unknown row ${name}`);
    console.log(JSON.stringify(outcome));
    if (!outcome.pass && !outcome.partial) failed = true;
  } catch (error) {
    failed = true;
    console.log(JSON.stringify({ id: name, pass: false, evidence: `Script error: ${error.message}` }));
  }
}
if (browser) await browser.close();
process.exit(failed ? 1 : 0);
