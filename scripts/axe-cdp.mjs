// axe-core on every page and the states that change the DOM, in real Chrome, against the emulator stack (.\start.ps1 -NoBrowser):
//   node scripts/axe-cdp.mjs [url-base]
// States: each page at 1280 and 390 px; the capture page with a label loaded, a dropdown open, the second-opinion dialog open, an invalid
// file (error state), the manual form; the review page with the item list open. Prints one JSON line per state with its violations
// (rule id, impact, the first nodes' selectors), and exits 1 if any serious or critical one is left. Reads only DOM structure, never label text.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BASE as DEFAULT_BASE, Page, launchChrome, sleep } from "./cdp-lite.mjs";

const BASE = process.argv[2] ?? DEFAULT_BASE;
const require = createRequire(new URL("../web/package.json", import.meta.url));
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const badFile = fileURLToPath(new URL("../web/package.json", import.meta.url)); // a JSON file where an image is expected: the error state

const browser = await launchChrome();
let blocking = 0;
try {
  const page = await Page.open(browser, await browser.newContext());
  const audit = async name => {
    await page.eval(`(window.axe || (0, eval)(${JSON.stringify(axeSource)}), 0)`);
    const raw = await page.eval(`axe.run(document, { resultTypes: ["violations"] }).then(r => JSON.stringify(r.violations.map(v => ({ id: v.id, impact: v.impact, count: v.nodes.length, nodes: v.nodes.slice(0, 3).map(n => String(n.target.join(" ")).slice(0, 90) + " :: " + String((n.any[0] && n.any[0].message) || (n.all[0] && n.all[0].message) || (n.none[0] && n.none[0].message) || "").slice(0, 90)) })))).catch(e => JSON.stringify([{ id: "axe-error", impact: "serious", count: 1, nodes: [String(e).slice(0, 120)] }]))`);
    const result = JSON.parse(raw);
    const bad = result.filter(v => v.impact === "serious" || v.impact === "critical");
    blocking += bad.length;
    console.log(JSON.stringify({ state: name, violations: result.length, serious: bad.length, details: result }));
  };
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
    for (const name of ["index", "proof", "review", "capture"]) {
      await page.goto(`${BASE}/${name}.html`);
      await sleep(2500);
      await audit(`${name} @${width}`);
    }
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${BASE}/review.html`);
  await page.waitFor(`document.querySelectorAll('#review-item option').length > 1`, 40000);
  await page.click(`document.getElementById('review-item').closest('.dd').querySelector('.dd-trigger')`);
  await sleep(500);
  await audit("review: item list open");
  await page.key("Escape", "Escape", 27);
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.querySelectorAll('#item-picker option').length > 1`, 40000);
  await page.click(`document.getElementById('item-picker').closest('.dd').querySelector('.dd-trigger')`);
  await sleep(500);
  await audit("capture: item list open");
  await page.key("Escape", "Escape", 27);
  await page.click(`document.getElementById('worn')`);
  await page.waitFor(`document.querySelectorAll('#tokens li').length > 0`, 60000);
  await sleep(500);
  await audit("capture: label read, manual form open");
  await page.click(`document.getElementById('second-opinion')`);
  await sleep(800);
  await audit("capture: second-opinion dialog open");
  await page.key("Escape", "Escape", 27);
  await sleep(300);
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#file" });
  await page.send("DOM.setFileInputFiles", { files: [badFile], nodeId });
  await sleep(1500);
  await audit("capture: invalid file (error state)");
} finally {
  await browser.close();
}
process.exit(blocking ? 1 : 0);
