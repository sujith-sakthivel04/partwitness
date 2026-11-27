// Memory after many consecutive label reads, in real Chrome against the emulator stack (.\start.ps1 -NoBrowser):
//   node scripts/memory-cdp.mjs [reads=50]
// Loads the two fixture labels alternately N times on the capture page (OCR, preview, strips, object URLs), forcing a garbage collection
// before each reading of the JS heap, and prints the heap, the DOM node count and the number of workers every 10 reads. A leak shows as a
// steady rise; the last line compares the first and last 10-read windows. Reads only counts and sizes, never label text or images.
import { BASE, Page, launchChrome, sleep } from "./cdp-lite.mjs";

const reads = Number(process.argv[2] ?? 50);
const browser = await launchChrome();
try {
  const page = await Page.open(browser, await browser.newContext());
  await page.send("HeapProfiler.enable");
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.querySelectorAll('#item-picker option').length > 1`, 40000);
  const sample = async () => {
    await page.send("HeapProfiler.collectGarbage");
    await sleep(150);
    const heap = await page.send("Runtime.getHeapUsage");
    const nodes = await page.eval(`document.getElementsByTagName('*').length`);
    const { targetInfos } = await browser.send("Target.getTargets");
    return { heapMB: +(heap.usedSize / 1048576).toFixed(2), nodes, workers: targetInfos.filter(t => t.type === "worker" || t.type === "dedicated_worker").length };
  };
  const series = [];
  const first = await sample();
  console.log(JSON.stringify({ read: 0, ...first }));
  for (let i = 1; i <= reads; i++) {
    await page.click(`document.getElementById('${i % 2 ? "worn" : "clear"}')`);
    await page.waitFor(`document.getElementById('reading-state').hidden && /OCR (read|found)/.test(document.getElementById('status').textContent)`, 60000, `read ${i}`);
    if (i % 10 === 0 || i === reads) { const s = await sample(); series.push(s); console.log(JSON.stringify({ read: i, ...s })); }
  }
  const growth = series.length > 1 ? +(series.at(-1).heapMB - series[0].heapMB).toFixed(2) : 0;
  console.log(JSON.stringify({ summary: { reads, heapAfter10: series[0]?.heapMB, heapAfterLast: series.at(-1)?.heapMB, growthMB: growth, nodesFirst: series[0]?.nodes, nodesLast: series.at(-1)?.nodes, workersLast: series.at(-1)?.workers } }));
} finally {
  await browser.close();
}
