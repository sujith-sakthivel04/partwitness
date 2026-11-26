// Runs scripts/measure-nano.html end to end in headless Chrome with a STUBBED LanguageModel (no Gemini Nano needed), so the page's
// own wiring is checked: the modules load as one set, Prepare model works, and "Run the 20 fixtures" reaches "Done" with a table.
// It tests the page, not the model: the stub answers every prompt with the same three token indices.
//
//   node scripts/measure-nano-selftest.mjs        (exit 0 and "PASS" when the page runs to the end)
//
// It starts its own Vite dev server (port 5201, dummy Firebase settings, so it never touches a real project) and its own Chrome.
// Nothing is logged except the page's status line and the table's summary lines.
import { fileURLToPath } from "node:url";

process.env.MEASURE_PORT ??= "5201";
// dummy settings: the registry needs some Firebase options to be built; the stubbed on-device path makes no network call
process.env.VITE_FIREBASE_API_KEY = "selftest-not-a-key";
process.env.VITE_FIREBASE_PROJECT_ID = "demo-selftest";
process.env.VITE_FIREBASE_APP_ID = "1:0:web:selftest";
const { startVite, launchChrome } = await import("./measure.mjs");

const STUB = `globalThis.LanguageModel = {
  availability: async () => "available",
  create: async () => ({ prompt: async () => '{"manufacturer":[0],"partNumber":[2],"revision":[4]}', destroy() {} }),
};`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = `http://localhost:${process.env.MEASURE_PORT}/@fs/${fileURLToPath(new URL("./measure-nano.html", import.meta.url)).replaceAll("\\", "/").replace(/^\//, "")}?measure=1`;

let vite;
let browser;
let failure = null;
try {
  vite = await startVite();
  browser = await launchChrome();
  const evaluate = async expression => {
    const { result, exceptionDetails } = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const waitFor = async (expression, ms, label) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await evaluate(`Boolean(${expression})`).catch(() => false)) return; await sleep(150); }
    throw new Error(`Timed out waiting for ${label}`);
  };
  await browser.send("Page.enable");
  await browser.send("Runtime.enable");
  await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: STUB });
  await browser.send("Page.navigate", { url: page });
  await waitFor("!document.getElementById('controls').hidden", 60000, "the page's script to start");
  await evaluate("document.getElementById('prepare').click()");
  await waitFor("!document.getElementById('run').disabled", 30000, "Run to be enabled after Prepare model").catch(async error => {
    throw new Error(`${error.message} (status line: ${await evaluate("document.getElementById('status').textContent")})`);
  });
  await evaluate("document.getElementById('run').click()");
  await waitFor("/Done\\.|stopped/.test(document.getElementById('status').textContent)", 180000, "the run to end");
  const status = await evaluate("document.getElementById('status').textContent");
  const table = await evaluate("document.getElementById('table').hidden ? '' : document.getElementById('table').textContent");
  console.log(`status: ${status}`);
  console.log(table.split("\n").filter(line => /^(Model:|Exact fields|Verdict agrees|FALSE UNIQUE|Model latency|Reads that did not|Reasons for|Invalid |Fields shown)/.test(line)).join("\n"));
  if (!/^Done\./.test(status)) throw new Error(`The run did not finish: ${status}`);
  if (!/\| clear-01-psu-c\.png \| UNIQUE \| proposed \|/.test(table)) throw new Error("The first fixture did not reach the model and back.");
  if (table.split("\n").filter(line => /^\| \S+\.png \|/.test(line)).length !== 20) throw new Error("The table does not have 20 fixture rows.");
} catch (error) {
  failure = error;
} finally {
  if (browser) await browser.close();
  if (vite) vite.kill();
}
if (failure) { console.log(`FAIL: ${failure.message}`); process.exit(1); }
console.log("PASS");
