// How long does the demo join take? Against the emulator stack (.\start.ps1 -NoBrowser). It reads only the header role chip, the session
// text and the network calls' timings, never OCR text, tokens or images.
//   node scripts/join-timing-cdp.mjs            first load, then navigation between pages on one profile
//   node scripts/join-timing-cdp.mjs tabs 6     the same, then review.html with 6 other tabs open on that profile
import { BASE, Page, launchChrome, sleep } from "./cdp-lite.mjs";

const mode = process.argv[2] ?? "single";
const tabCount = Number(process.argv[3] ?? 6);

// Samples the chip/desk every 40 ms and returns the first time each state was seen, in ms since the navigation began, plus the
// auth / Firestore / functions calls the page made (first of each Firestore kind, every auth call).
async function timeline(page, url, { ms = 20000, settleOn = "reviewer" } = {}) {
  const network = [];
  const started = Date.now();
  page.browser.on(message => {
    if (message.sessionId !== page.sessionId || message.method !== "Network.requestWillBeSent") return;
    const u = message.params.request.url;
    const tail = u.split("?")[0].split("/").pop();
    const kind = /identitytoolkit|securetoken|:9099/.test(u) ? `auth:${tail}` : /google\.firestore\.v1\.Firestore\/(Write|Listen)/.test(u) ? `fs:${/Write/.test(u) ? "Write" : "Listen"}` : /cloudfunctions|\/functions/.test(u) ? "functions" : null;
    if (kind) network.push([Date.now() - started, kind]);
  });
  await page.goto(url);
  const seen = {};
  const stamp = (key, at) => { if (!(key in seen)) seen[key] = at; };
  while (Date.now() - started < ms) {
    const snap = await page.eval(`({ chip: document.getElementById('role-chip')?.textContent ?? '', desk: !!document.querySelector('#review-item') })`).catch(() => null);
    const now = Date.now() - started;
    if (snap) {
      stamp(`chip:${snap.chip}`, now);
      if (snap.desk) stamp("desk rendered", now);
      if (snap.chip.toLowerCase() === settleOn && (snap.desk || settleOn === "technician")) { stamp("settled", now); break; }
    }
    await sleep(40);
  }
  return { seen, network: network.filter(([, kind], index, all) => kind.startsWith("auth") || index === all.findIndex(([, other]) => other === kind)).slice(0, 14) };
}

const browser = await launchChrome();
try {
  const context = await browser.newContext();
  const page = await Page.open(browser, context);
  console.log(JSON.stringify({ step: "first load of review.html (fresh profile)", ...(await timeline(page, `${BASE}/review.html`)) }));
  console.log(JSON.stringify({ step: "index.html (same profile)", ...(await timeline(page, `${BASE}/index.html`, { ms: 1500, settleOn: "never" })) }));
  console.log(JSON.stringify({ step: "back to review.html", ...(await timeline(page, `${BASE}/review.html`)) }));
  console.log(JSON.stringify({ step: "capture.html", ...(await timeline(page, `${BASE}/capture.html`, { settleOn: "technician" })) }));
  console.log(JSON.stringify({ step: "review.html again", ...(await timeline(page, `${BASE}/review.html`)) }));
  if (mode === "tabs") {
    // Real background tabs (no focus emulation, each brought to front in turn), left alone for 9 s as a person would.
    for (let i = 0; i < tabCount; i++) { const tab = await Page.open(browser, context, { focus: false }); await tab.send("Page.bringToFront"); await tab.goto(`${BASE}/capture.html`); await sleep(1200); }
    await sleep(9000);
    const last = await Page.open(browser, context, { focus: false });
    await last.send("Page.bringToFront");
    console.log(JSON.stringify({ step: `review.html with ${tabCount} other tabs open`, ...(await timeline(last, `${BASE}/review.html`, { ms: 40000 })) }));
  }
} finally {
  await browser.close();
}
