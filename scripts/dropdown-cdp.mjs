// Real-mouse check of the shared dropdown (web/kinetic-ui.js) on the capture page, against the emulator stack (.\start.ps1 -NoBrowser).
//   node scripts/dropdown-cdp.mjs
// For every option of #item-picker and #more-samples: open with a real click, then press the option, REBUILD the select's options
// while the button is down (what the page's items refresh does), release, and check the value changed. Also checks that the option
// under the pointer is the option itself (not the Save card, Confirm observation or the footer). Prints one JSON line per check.
import { BASE, Page, launchChrome, sleep } from "./cdp-lite.mjs";

const browser = await launchChrome();
const failures = [];
const report = (name, ok, detail = "") => { console.log(JSON.stringify({ name, ok, detail })); if (!ok) failures.push(name); };
try {
  const page = await Page.open(browser, await browser.newContext());
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.querySelectorAll('#item-picker option').length > 1`, 40000, "items listed");
  for (const id of ["item-picker", "more-samples"]) {
    const count = await page.eval(`document.getElementById('${id}').options.length`);
    for (let index = 1; index < count; index++) {
      await page.eval(`document.getElementById('${id}').value = ''`);
      const wrap = `document.getElementById('${id}').closest('.dd')`;
      await page.click(`${wrap}.querySelector('.dd-trigger')`);
      await page.waitFor(`${wrap}.dataset.open === 'true'`, 3000, `${id} opens`);
      await sleep(350); // the opening animation
      const option = `${wrap}.querySelectorAll('[role=option]')[${index}]`;
      const { x, y } = await page.centre(option);
      const hit = await page.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); const o = ${option}; return e === o || o.contains(e) ? 'option' : (e?.id || e?.className || e?.tagName); })()`);
      await page.mouse("mouseMoved", x, y);
      await page.mouse("mousePressed", x, y);
      // the page refreshes its option list while the button is held down
      await page.eval(`(() => { const s = document.getElementById('${id}'); s.replaceChildren(...[...s.options].map(o => new Option(o.text, o.value))); })()`);
      await page.mouse("mouseReleased", x, y);
      await sleep(200);
      // More samples returns to its placeholder by design once it has started a read, so the proof there is the read itself.
      const value = id === "more-samples" ? await page.eval(`/^(Reading label|OCR read)/.test(document.getElementById('status').textContent) ? ${index} : -1`) : await page.eval(`document.getElementById('${id}').selectedIndex`);
      report(`${id} option ${index}: pointer lands on the option`, hit === "option", String(hit));
      report(`${id} option ${index}: selected after a rebuild during the click`, value === index, `result ${value}`);
      if (id === "more-samples") { await page.eval(`document.getElementById('status').textContent = ''`); await sleep(2500); }
    }
  }
  // The review desk redraws its whole DOM when data changes: an open list must survive that, and a click must still choose.
  await page.goto(`${BASE}/review.html`);
  await page.waitFor(`document.querySelectorAll('#review-item option').length > 1`, 40000, "review items");
  const rv = `document.getElementById('review-item').closest('.dd')`;
  await page.click(`${rv}.querySelector('.dd-trigger')`);
  await sleep(400);
  await page.eval(`window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online'));`);
  await sleep(400);
  report("review: the open list survives a desk redraw", await page.eval(`document.querySelector('#review-item')?.closest('.dd')?.dataset.open === 'true'`));
  const spot = await page.centre(`${rv}.querySelectorAll('[role=option]')[2]`);
  await page.mouse("mouseMoved", spot.x, spot.y);
  await page.mouse("mousePressed", spot.x, spot.y);
  await page.eval(`window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online'));`);
  await page.mouse("mouseReleased", spot.x, spot.y);
  await sleep(500);
  const chosen = await page.eval(`document.getElementById('review-item')?.value ?? 'none'`);
  report("review: a click with a redraw in between still chooses the item", chosen === "item-2", chosen);
  report("no console errors", page.console.filter(line => line.startsWith("exception")).length === 0, page.console.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}
process.exit(failures.length ? 1 : 0);
