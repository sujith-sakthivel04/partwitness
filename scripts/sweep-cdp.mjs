// A bug sweep with real input, against the emulator stack (.\start.ps1 -NoBrowser):
//   node scripts/sweep-cdp.mjs [screenshot-dir]
// index / capture / review / proof at 1920, 1024 and 390 px: console errors, sideways scrolling, elements sticking out of the viewport.
// Then flows: Back/Forward between pages, Replace label (file upload), a sample, offline and back, keyboard-only Tab order.
// It reads only ids, class names, counts and status lines, never OCR text, tokens or images. One JSON line per finding.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BASE, Page, launchChrome, sleep } from "./cdp-lite.mjs";

const shots = process.argv[2];
const fixture = fileURLToPath(new URL("../web/fixtures/worn.png", import.meta.url));
const findings = [];
const note = (area, detail) => { findings.push({ area, detail }); console.log(JSON.stringify({ area, detail })); };
const VIEWPORTS = [[1920, 1080], [1024, 768], [768, 1024], [390, 844], [360, 740]];
const PAGES = ["index.html", "capture.html", "review.html", "proof.html"];

const OVERFLOW = `(() => {
  const vw = document.documentElement.clientWidth;
  const bad = [];
  for (const el of document.body.querySelectorAll("*")) {
    const style = getComputedStyle(el);
    if (style.position === "fixed" || style.visibility === "hidden" || style.display === "none") continue;
    if (el.closest("[hidden], dialog:not([open]), .sr-only, .skip-link, .dd-menu, svg, [aria-hidden='true']")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 2 || r.left < -2) {
      // inside a scroller that is meant to scroll sideways: fine
      let p = el.parentElement, scroller = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") { scroller = true; break; } p = p.parentElement; }
      if (!scroller) bad.push((el.id ? "#" + el.id : el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0]) + " " + Math.round(r.left) + ".." + Math.round(r.right));
    }
  }
  return { scrollsSideways: document.documentElement.scrollWidth > innerWidth + 1, vw, bad: [...new Set(bad)].slice(0, 6) };
})()`;

const browser = await launchChrome();
try {
  const context = await browser.newContext();
  const page = await Page.open(browser, context);
  let seenConsole = 0;
  const drainConsole = area => { for (const line of page.console.slice(seenConsole)) note(area, `console ${line}`); seenConsole = page.console.length; };

  // ---- 1. pages x viewports
  for (const [width, height] of VIEWPORTS) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
    for (const name of PAGES) {
      await page.goto(`${BASE}/${name}`);
      await sleep(2500);
      const result = await page.eval(OVERFLOW);
      if (result.scrollsSideways || result.bad.length) note(`${name} @${width}`, `sideways scroll ${result.scrollsSideways}; sticking out: ${result.bad.join(" | ")}`);
      drainConsole(`${name} @${width}`);
      if (shots) writeFileSync(`${shots}/${name.replace(".html", "")}-${width}.png`, Buffer.from((await page.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // ---- 2. capture flows
  await page.goto(`${BASE}/capture.html`);
  await page.waitFor(`document.querySelectorAll('#item-picker option').length > 1`, 40000, "items");
  await page.click(`document.getElementById('worn')`);
  await page.waitFor(`document.querySelectorAll('#tokens li').length > 0`, 40000, "tokens after sample");
  // Replace label: a real file chosen into the file input
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#file" });
  await page.send("DOM.setFileInputFiles", { files: [fixture], nodeId });
  await sleep(300);
  await page.waitFor(`!document.getElementById('reading-state').hidden || document.querySelectorAll('#tokens li').length > 0`, 10000, "upload started");
  await page.waitFor(`document.getElementById('reading-state').hidden && /OCR read/.test(document.getElementById('status').textContent)`, 40000, "upload finished");
  drainConsole("replace label");
  const stuck = await page.eval(`['check','prepare','interpret','clear','worn','file','more-samples'].filter(id => document.getElementById(id).disabled)`);
  note("after upload (informational)", `disabled: ${stuck.join(",") || "none"}`);
  // second opinion trigger with an assessment, then offline
  const sec = await page.eval(`[document.getElementById('second-opinion').disabled, document.getElementById('second-opinion-reason').textContent]`);
  note("second opinion trigger (informational)", JSON.stringify(sec));
  await page.offline(true);
  await sleep(800);
  const offline = await page.eval(`[document.getElementById('second-opinion').disabled, document.getElementById('second-opinion-reason').textContent, document.getElementById('status').textContent.slice(0, 80), document.getElementById('availability').textContent]`);
  note("offline (informational)", JSON.stringify(offline));
  await page.offline(false);
  await sleep(1500);
  const online = await page.eval(`[document.getElementById('second-opinion').disabled, document.getElementById('second-opinion-reason').textContent]`);
  if (online[0] && !/Wait|Read a label/.test(online[1])) note("back online", `second opinion still off: ${online[1]}`);
  drainConsole("offline toggle");

  // ---- 3. Back / Forward
  for (const [from, to] of [["capture.html", "review.html"], ["review.html", "capture.html"], ["capture.html", "index.html"]]) {
    await page.goto(`${BASE}/${from}`);
    await sleep(1500);
    await page.goto(`${BASE}/${to}`);
    await sleep(1500);
    await page.send("Page.navigateToHistoryEntry", { entryId: (await page.send("Page.getNavigationHistory")).entries.at(-2).id });
    await sleep(2500);
    const state = await page.eval(`({ path: location.pathname, chip: document.getElementById('role-chip')?.textContent ?? null, reading: document.getElementById('reading-state') ? !document.getElementById('reading-state').hidden : null, items: document.getElementById('item-picker')?.options.length ?? null, deskItems: document.getElementById('review-item')?.options.length ?? null })`);
    if (state.path.endsWith(from) === false) note(`back from ${to}`, `landed on ${state.path}`);
    if (state.chip === "Joining…" || state.chip === "Checking sign-in…") note(`back to ${from}`, `chip stuck at ${state.chip}`);
    if (state.reading) note(`back to ${from}`, "Reading label… is stuck on");
    await page.send("Page.navigateToHistoryEntry", { entryId: (await page.send("Page.getNavigationHistory")).entries.at(-1).id });
    await sleep(2500);
    drainConsole(`back/forward ${from}<->${to}`);
  }

  // ---- 4. keyboard only on capture and review: every Tab stop is visible and has a focus indicator, and focus never falls to <body>
  for (const name of ["capture.html", "review.html", "index.html"]) {
    await page.goto(`${BASE}/${name}`);
    await sleep(2500);
    const lost = [];
    const invisible = [];
    const seen = new Set();
    for (let i = 0; i < 45; i++) {
      await page.key("Tab", "Tab", 9);
      const info = await page.eval(`(() => { const a = document.activeElement; if (!a || a === document.body) return { body: true }; const r = a.getBoundingClientRect(); const cs = getComputedStyle(a); return { id: a.id, tag: a.tagName.toLowerCase(), cls: String(a.className).split(" ")[0], w: Math.round(r.width), h: Math.round(r.height), onscreen: r.bottom > 0 && r.top < innerHeight, outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== "none" }; })()`);
      if (info.body) { lost.push(i); continue; }
      const key = `${info.tag}#${info.id}.${info.cls}`;
      if (seen.has(key) && i > 20) break; // wrapped around
      seen.add(key);
      if (info.w === 0 || info.h === 0) invisible.push(key);
      else if (!info.outline && !info.shadow) invisible.push(`${key} (no focus indicator)`);
    }
    if (lost.length > 2) note(`keyboard ${name}`, `focus fell to <body> ${lost.length} times (after Tab ${lost.slice(0, 4).join(",")})`);
    if (invisible.length) note(`keyboard ${name}`, `focus on elements you cannot see or see no indicator on: ${[...new Set(invisible)].slice(0, 6).join(" | ")}`);
    drainConsole(`keyboard ${name}`);
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ findings: findings.length }));
