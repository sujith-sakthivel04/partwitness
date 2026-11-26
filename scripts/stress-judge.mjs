// Judge-stress scenarios: real headless Chrome over the DevTools protocol, against the LOCAL EMULATORS ONLY (never a real project).
// No dependencies: Node 22 (global WebSocket, fetch) and an installed Chrome.
//
//   .\start.ps1                              (emulators, seed, web app; never -Real)
//   node scripts/stress-judge.mjs             all scenarios, stop at the first FAIL (exit code 1)
//   node scripts/stress-judge.mjs c e         only scenarios c and e
//
// (a) 4 tabs on one profile saving at once: no duplicate documents
// (b) two profiles approving the same item at once: exactly one decision, a revision message for the other
// (c) network dropped mid-save and restored: the row ends Synced
// (d) a revoked member's row ends Rejected and stays visible
// (e) 3 captures with the share-crop box ticked: each crop under 200 KB, only the keys actorUid, jpeg, redacted
// (f) reload during a model read (a stubbed slow LanguageModel): no stuck busy state
// Scenarios change the emulator's data (new observations, one decision, a revoked member); restart .\start.ps1 -Reset for a clean run.
// It prints PASS or FAIL per scenario and never prints OCR text, tokens or images.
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
const FS = "http://127.0.0.1:8080/v1/projects/demo-partwitness/databases/(default)/documents/workspaces/demo";
const OWNER = { Authorization: "Bearer owner" }; // the Firestore emulator's admin bypass; it means nothing to a real project

async function emulatorUp() {
  if (!/^(localhost|127.0.0.1)$/.test(new URL(BASE).hostname)) throw new Error(`BASE_URL must be localhost; got ${BASE}. This script only runs against the local emulators.`);
  for (const url of ["http://127.0.0.1:8080/", "http://127.0.0.1:9099/"]) {
    try { await fetch(url); } catch { throw new Error(`The emulators are not running (${url}). Start them with .\\start.ps1 (never -Real), then run this again.`); }
  }
  const check = await fetch(`${FS}/items/item-1`, { headers: OWNER });
  if (!check.ok) throw new Error("The Firestore emulator is up but not seeded. Run .\\start.ps1 (it seeds) or npm run seed with the emulator hosts set.");
}
async function list(path) {
  const response = await fetch(`${FS}/${path}?pageSize=300`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore emulator answered ${response.status} for ${path}.`);
  return (await response.json()).documents ?? [];
}
const ids = async path => (await list(path)).map(doc => doc.name.split("/").pop());
const observationIds = item => ids(`items/${item}/observations`);

const TAB_COUNT = Number(process.env.TABS ?? 4); // 4 is the scenario; fewer is for diagnosing
const synced = `/Synced/.test([...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' '))`;
const itemSelect = (item) => `(() => { const s = document.getElementById('item-picker'); s.value = ${JSON.stringify(item)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`;

async function joinAs(page, role) {
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`${byText("Try the demo")} || ${byText("Join as " + role)} || /Role: ${role}/i.test(document.body.textContent)`, 30000);
  if (await page.eval(`Boolean(${byText("Try the demo")})`)) await page.click(byText("Try the demo"));
  if (await page.eval(`Boolean(${byText("Join as " + role)})`) || await page.waitFor(byText("Join as " + role), 15000).catch(() => false)) await page.click(byText("Join as " + role));
  await page.waitFor(`/Role: ${role}/i.test(document.body.textContent)`, 30000);
}

async function readyToConfirm(page, item, { share = false, fixture = "Clear fixture" } = {}) {
  await page.waitFor(`(() => { const b = ${byText(fixture)}; return b && !b.disabled; })()`, 30000, `${fixture} enabled`);
  await page.click(byText(fixture));
  await page.waitFor(`document.body.textContent.toLowerCase().includes('proposed match') || document.body.textContent.toLowerCase().includes('needs review')`, 60000, "a reading after OCR");
  await page.eval(itemSelect(item));
  if (share) {
    const ticked = await page.eval(`document.getElementById('share-crop').checked`);
    if (!ticked) await page.click(`document.getElementById('share-crop')`);
  }
  await page.waitFor(`(() => { const b = ${byText("Confirm observation")}; return b && !b.disabled; })()`, 15000, "Confirm enabled");
}

// ---- scenarios -----------------------------------------------------------------------------------------------------
// each returns a short evidence string, or throws with a plain message

async function scenarioA(browser) {
  const context = await browser.newContext();
  const first = await Page.open(browser, context);
  await joinAs(first, "technician");
  const tabs = [first];
  for (let i = 1; i < TAB_COUNT; i++) {
    const tab = await Page.open(browser, context);
    await tab.goto(`${BASE}/capture.html`);
    await tab.waitFor(`/Role: technician/i.test(document.body.textContent)`, 30000);
    tabs.push(tab);
  }
  await Promise.all(tabs.map(tab => readyToConfirm(tab, "item-5")));
  const before = await observationIds("item-5");
  await Promise.all(tabs.map(tab => tab.click(byText("Confirm observation"))));
  const started = Date.now();
  let docsAfter = null;
  (async () => { while (docsAfter === null && Date.now() - started < 150000) { if ((await observationIds("item-5")).filter(id => !before.includes(id)).length >= TAB_COUNT) docsAfter = Math.round((Date.now() - started) / 1000); else await sleep(500); } })();
  const took = [];
  const results = await Promise.all(tabs.map(tab => tab.waitFor(synced, 150000, "Synced").then(() => { took.push(Math.round((Date.now() - started) / 1000)); return true; }, () => false)));
  if (!results.every(Boolean)) {
    const states = await Promise.all(tabs.map(async (tab, i) => `tab ${i + 1}: ${results[i] ? "Synced" : (await tab.statusText()).slice(0, 140)}`));
    await sleep(12000); // give the page's own timer (every 5 s) a chance to refresh its chips
    const written = (await observationIds("item-5")).filter(id => !before.includes(id)).length;
    throw new Error(`Not every tab showed Synced (${written} of 4 documents are on the server). ${states.join(" || ")}`);
  }
  await sleep(1500);
  const fresh = (await observationIds("item-5")).filter(id => !before.includes(id));
  if (fresh.length !== TAB_COUNT || new Set(fresh).size !== TAB_COUNT) throw new Error(`${TAB_COUNT} tabs saved at once should leave ${TAB_COUNT} new documents with distinct ids; found ${fresh.length} (${new Set(fresh).size} distinct).`);
  return `${TAB_COUNT} tabs, one profile, confirmed at the same moment: 4 new documents, 4 distinct ids, all 4 documents on the server after ${docsAfter} s, every tab showed Synced after ${Math.min(...took)} to ${Math.max(...took)} s`;
}

async function scenarioB(browser) {
  const item = "item-6";
  // a fresh observation to approve, so the scenario can be run again without a reset
  const maker = await Page.open(browser, await browser.newContext());
  await joinAs(maker, "technician");
  const seen = await observationIds(item);
  await readyToConfirm(maker, item);
  await maker.click(byText("Confirm observation"));
  await maker.waitFor(synced, 60000, "the new observation to sync");
  await sleep(1500);
  const opId = (await observationIds(item)).find(id => !seen.includes(id));
  if (!opId) throw new Error("The technician's observation did not reach the server.");
  const decisionsBefore = await ids(`items/${item}/decisions`);
  const revisionBefore = Number((await (await fetch(`${FS}/items/${item}`, { headers: OWNER })).json()).fields.revision.integerValue);
  const open = async () => {
    const page = await Page.open(browser, await browser.newContext()); // a separate profile: its own identity
    await joinAs(page, "reviewer");
    await page.goto(`${BASE}/review.html`);
    await page.waitFor(`document.querySelector('select') && document.querySelector('select').options.length > 1`, 30000);
    await page.eval(`(() => { const s = document.querySelector('select'); s.value = ${JSON.stringify(item)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const row = `[...document.querySelectorAll('td')].find(td => td.textContent.trim() === ${JSON.stringify(opId.slice(0, 8))})`;
    await page.waitFor(row, 30000, "the new observation's row");
    await page.click(row);
    await page.waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Close')`, 15000, "the detail panel");
    await page.waitFor(`[...document.querySelectorAll('button')].some(b => /^Approve/.test(b.textContent.trim()) && !b.disabled)`, 30000, "an enabled Approve button");
    return page;
  };
  const [one, two] = [await open(), await open()];
  const approve = `[...document.querySelectorAll('button')].find(b => /^Approve/.test(b.textContent.trim()) && !b.disabled)`;
  await Promise.all([one.click(approve), two.click(approve)]);
  await sleep(6000);
  const decisions = (await ids(`items/${item}/decisions`)).filter(id => !decisionsBefore.includes(id));
  const messages = await Promise.all([one, two].map(page => page.statusText()));
  const approved = messages.filter(text => /Approved\./.test(text)).length;
  const other = messages.find(text => !/Approved\./.test(text) && /revision|changed|current/i.test(text));
  if (decisions.length !== 1) throw new Error(`Two reviewers approving the same item at once should leave exactly 1 decision; found ${decisions.length}. What the two pages said: ${messages.map(m => m.slice(0, 220)).join(" || ")}`);
  if (approved !== 1) throw new Error(`Exactly one reviewer should see "Approved."; ${approved} did. Messages: ${messages.map(m => m.slice(0, 160)).join(" || ")}`);
  if (!other) throw new Error(`The other reviewer should see a revision (stale) message. Messages: ${messages.map(m => m.slice(0, 160)).join(" || ")}`);
  const revisionAfter = Number((await (await fetch(`${FS}/items/${item}`, { headers: OWNER })).json()).fields.revision.integerValue);
  return `two profiles approved ${item} at once: 1 decision, revision ${revisionBefore} to ${revisionAfter}, the other saw "${other.match(/(Item changed to revision \d+\. Review again\?|Based on revision \d+, current is \d+\.)/)?.[0] ?? "a revision message"}"`;
}

async function scenarioC(browser) {
  const page = await Page.open(browser, await browser.newContext());
  await joinAs(page, "technician");
  await readyToConfirm(page, "item-4");
  const before = await observationIds("item-4");
  await page.click(byText("Confirm observation"));
  await page.offline(true);                       // the network drops while the save is in flight
  await sleep(2500);
  const duringDrop = await observationIds("item-4");
  await page.offline(false);                      // and comes back
  await page.waitFor(synced, 60000, "the row to end Synced after the network came back");
  await sleep(1500);
  const after = (await observationIds("item-4")).filter(id => !before.includes(id));
  if (after.length !== 1) throw new Error(`A save interrupted by a network drop should end with exactly 1 new document; found ${after.length}.`);
  return `network dropped right after Confirm and restored 2.5 s later: row Synced, 1 new document (${duringDrop.length - before.length} written during the drop)`;
}

async function scenarioD(browser) {
  const page = await Page.open(browser, await browser.newContext());
  const membersBefore = await ids("members"); // so the identity this profile creates can be told from earlier ones
  await joinAs(page, "technician");
  const uid = (await ids("members")).find(id => !membersBefore.includes(id));
  if (!uid) throw new Error("No demo member was created by joining.");
  await readyToConfirm(page, "item-3");
  const before = await observationIds("item-3");
  await page.offline(true);
  await page.click(byText("Confirm observation"));
  await page.waitFor(`document.body.textContent.includes('Saved on this device')`, 20000, "Saved on this device while offline");
  // the member is revoked while the row waits on the device
  const patch = await fetch(`${FS}/members/${uid}?updateMask.fieldPaths=active`, { method: "PATCH", headers: { ...OWNER, "Content-Type": "application/json" }, body: JSON.stringify({ fields: { active: { booleanValue: false } } }) });
  if (!patch.ok) throw new Error(`Could not revoke the member in the emulator (${patch.status}).`);
  await page.offline(false);
  await page.waitFor(`/Not synced|access removed|rejected/i.test(document.body.textContent)`, 90000, "the row to end Rejected").catch(async error => {
    throw new Error(`${error.message}. The page said: ${(await page.statusText()).slice(0, 400)}`);
  });
  const text = await page.statusText();
  const rowStill = await page.eval(`/Not synced|access removed|Rejected|Saved on this device|Retry/i.test(document.body.textContent)`);
  const after = (await observationIds("item-3")).filter(id => !before.includes(id));
  if (after.length !== 0) throw new Error(`A revoked member's observation must not reach the server; ${after.length} new documents appeared.`);
  if (!rowStill) throw new Error("The rejected row is no longer visible on the device.");
  return `member revoked while a row waited offline: row ended Rejected and stayed visible ("${(text.match(/Not synced[^|]*/) ?? ["Rejected"])[0].trim()}"), 0 documents written (members before ${membersBefore.length})`;
}

async function scenarioE(browser) {
  const page = await Page.open(browser, await browser.newContext());
  await joinAs(page, "technician");
  const evidence = [];
  for (const fixture of ["Clear fixture", "Worn fixture", "Clear fixture"]) {
    const before = await observationIds("item-2");
    await readyToConfirm(page, "item-2", { share: true, fixture });
    await page.click(byText("Confirm observation"));
    await page.waitFor(synced, 60000, "Synced");
    await sleep(1500);
    const opId = (await observationIds("item-2")).find(id => !before.includes(id));
    if (!opId) throw new Error("A capture with the crop box ticked produced no new observation.");
    const doc = await (await fetch(`${FS}/items/item-2/observations/${opId}/evidence/crop`, { headers: OWNER })).json();
    const keys = Object.keys(doc.fields ?? {}).sort();
    const bytes = doc.fields?.jpeg?.bytesValue ? Buffer.from(doc.fields.jpeg.bytesValue, "base64").length : -1;
    if (keys.join(",") !== "actorUid,jpeg,redacted") throw new Error(`A shared crop must have exactly the keys actorUid, jpeg, redacted; found ${keys.join(", ")}.`);
    if (!(bytes > 0 && bytes < 200000)) throw new Error(`A shared crop must be under 200 KB; it was ${bytes} bytes.`);
    if (doc.fields.redacted?.booleanValue !== true) throw new Error("A shared crop must be marked redacted.");
    evidence.push(`${bytes} B`);
  }
  return `3 captures with the share-crop box ticked: crops ${evidence.join(", ")} (all under 200,000), keys actorUid/jpeg/redacted only`;
}

async function scenarioF(browser) {
  const page = await Page.open(browser, await browser.newContext());
  // a model whose reads take 8 s, so the page is mid-read when it is reloaded
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.LanguageModel = { availability: async () => "available", create: async () => ({ prompt: () => new Promise(resolve => setTimeout(() => resolve('{"manufacturer":[0],"partNumber":[2],"revision":[4]}'), 8000)), destroy() {} }) };` });
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.getElementById('check') && !document.getElementById('check').disabled`, 30000);
  await page.eval("(() => { const d = document.getElementById('prepare').closest('details'); if (d) d.open = true; })()"); // the model controls sit in a drawer
  await page.waitFor(`(() => { const b = document.getElementById('prepare'); return b && !b.disabled; })()`, 30000, "Prepare model enabled");
  await page.click(byText("Prepare model"));
  await page.waitFor(`/Model ready/i.test(document.body.textContent)`, 30000, "Model ready").catch(async error => {
    throw new Error(`${error.message}. The page said: ${(await page.statusText()).slice(0, 300)} / ${await page.eval("(document.getElementById('error') || {}).textContent")}`);
  });
  await page.click(byText("Clear fixture"));
  await page.waitFor(`/OCR read \\d+ tokens/i.test(document.body.textContent)`, 60000, "OCR");
  await page.click(byText("Interpret tokens"));
  await sleep(1200);                              // the model is now thinking
  const busyBefore = await page.eval(`document.getElementById('clear').disabled || document.getElementById('interpret').disabled`);
  await page.send("Page.reload");
  await sleep(500);
  await page.waitFor(`document.readyState === 'complete' && document.getElementById('clear')`, 30000, "the page after reload");
  await sleep(1500);
  const stuck = await page.eval(`['clear', 'worn', 'check', 'file'].filter(id => { const e = document.getElementById(id); return e && e.disabled; })`);
  if (stuck.length) throw new Error(`After a reload during a model read these controls are stuck disabled: ${stuck.join(", ")}.`);
  await page.click(byText("Clear fixture"));
  await page.waitFor(`/OCR read \\d+ tokens/i.test(document.body.textContent)`, 60000, "a new read after the reload");
  const spinner = await page.eval(`(document.getElementById('status') || {}).textContent`);
  return `reloaded 1.2 s into an 8 s model read (controls were ${busyBefore ? "busy" : "idle"} before): after the reload no control is disabled and a new label reads normally`;
}

const SCENARIOS = [
  ["a", "4 tabs on one profile save at once: no duplicate documents", scenarioA],
  ["b", "two profiles approve the same item at once: exactly one decision, a stale message for the other", scenarioB],
  ["c", "network dropped mid-save and restored: the row ends Synced", scenarioC],
  ["d", "a revoked member's row ends Rejected and stays visible", scenarioD],
  ["e", "3 captures with the share-crop box ticked: each crop under 200 KB, only the three evidence keys", scenarioE],
  ["f", "reload during a model read: no stuck busy state", scenarioF],
];

const wanted = new Set(process.argv.slice(2).map(name => name.toLowerCase()));
let browser;
try {
  await emulatorUp();
  browser = await launchChrome();
  for (const [name, title, run] of SCENARIOS) {
    if (wanted.size && !wanted.has(name)) continue;
    const started = Date.now();
    try {
      const evidence = await run(browser);
      console.log(`PASS (${name}) ${title} -- ${evidence} [${Math.round((Date.now() - started) / 1000)} s]`);
    } catch (error) {
      console.log(`FAIL (${name}) ${title} -- ${error.message}`);
      console.log("Stopping at the first failure. Nothing was written to any project but the local emulators.");
      await browser.close();
      process.exit(1);
    }
  }
  await browser.close();
  console.log("All scenarios passed.");
  process.exit(0);
} catch (error) {
  console.log(`FAIL setup -- ${error.message}`);
  if (browser) await browser.close();
  process.exit(1);
}
