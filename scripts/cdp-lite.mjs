// A minimal DevTools client for browser checks that need REAL input events (Input.dispatchMouseEvent / dispatchKeyEvent), not synthetic
// ones. No dependencies: Node 22 (global WebSocket) and an installed Chrome (CHROME overrides the path). Used by dropdown-cdp.mjs and
// join-timing-cdp.mjs. It never reads or prints OCR text, tokens or images.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.BASE_URL ?? "http://localhost:5173";
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const CHROME = process.env.CHROME ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);

export async function launchChrome({ headless = true } = {}) {
  if (!CHROME) throw new Error("Chrome was not found. Set CHROME to its path.");
  const dir = mkdtempSync(join(tmpdir(), "pw-cdp-"));
  const child = spawn(CHROME, [...(headless ? ["--headless=new"] : []), "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run",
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
  const listeners = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id === undefined) { for (const listener of listeners) listener(message); return; }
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
  return { send, close, on: listener => listeners.push(listener), newContext: async () => (await send("Target.createBrowserContext")).browserContextId };
}

export class Page {
  constructor(browser, sessionId) { this.browser = browser; this.sessionId = sessionId; this.console = []; }
  static async open(browser, contextId, { width = 1280, height = 900, noModel = true, focus = true } = {}) {
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", ...(contextId && { browserContextId: contextId }) });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(browser, sessionId);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    if (focus) await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (noModel) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "delete globalThis.LanguageModel;" });
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    browser.on(message => {
      if (message.sessionId !== sessionId) return;
      if (message.method === "Runtime.exceptionThrown") page.console.push(`exception: ${message.params.exceptionDetails.exception?.description?.split("\n")[0] ?? message.params.exceptionDetails.text}`);
      if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) page.console.push(`${message.params.type}: ${message.params.args.map(arg => arg.value ?? arg.description ?? "").join(" ").slice(0, 200)}`);
    });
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
      await sleep(100);
    }
    throw new Error(`Timed out waiting for: ${label.slice(0, 120)}`);
  }
  // The centre of an element after scrolling it into view.
  async centre(finder) {
    const rect = await this.eval(`(() => { const el = (${finder}); if (!el) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, disabled: Boolean(el.disabled) }; })()`);
    if (!rect) throw new Error(`Nothing found for: ${finder.slice(0, 100)}`);
    return rect;
  }
  mouse(type, x, y) { return this.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 }); }
  async click(finder) {
    const { x, y, disabled } = await this.centre(finder);
    if (disabled) throw new Error(`Disabled: ${finder.slice(0, 100)}`);
    await this.mouse("mouseMoved", x, y);
    await this.mouse("mousePressed", x, y);
    await this.mouse("mouseReleased", x, y);
  }
  async key(key, code, vk, text) {
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text && { text }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  }
  offline(on) { return this.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); }
}
