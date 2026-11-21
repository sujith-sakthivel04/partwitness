// The landing page: the interactive label plate, its three annotations with leader lines, and the
// "what leaves the device" demonstration. All DOM is built with createElement and textContent.
import { mountNav } from "./nav.js";
import { mountPlate } from "./plate-view.js";
import { GROUPS, plateStatus } from "./plate.js";
import { catalog } from "./catalog.js";
import { createSampleDesk } from "./sample-desk.js";
import { renderDesk } from "./review-view.js";
import { mountStory } from "./story.js";
import wornUrl from "./fixtures/worn.png";
import { nearMiss, queueCase, staleCase, storyFacts } from "./landing-artifacts.js";

const nav = mountNav(document, document.getElementById("app-nav"), "landing");
nav.setRole({ kind: "signedOut" });

const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const leaveList = document.getElementById("leave-list");
const toggle = document.getElementById("leave-toggle");

// The "what leaves the device" list: the real redaction's verdict for each token on the plate.
function drawLeave(redaction) {
  leaveList.replaceChildren(...redaction.map(({ text, kept, reason }) => {
    const item = document.createElement("li");
    item.className = kept ? "kept data" : "removed";
    if (kept) {
      item.textContent = text;
    } else {
      const bar = document.createElement("span");
      bar.className = "bar";
      bar.setAttribute("aria-hidden", "true");
      const why = document.createElement("span");
      why.className = "why";
      why.textContent = `Removed: ${reason === "serial-like" ? "serial number" : "not a catalog part"}`;
      item.append(bar, why);
    }
    return item;
  }));
}

// The readout under the plate: values from the real run on this page. The matcher is timed as it answers.
function drawHud(fields, redaction) {
  const start = performance.now();
  plateStatus(fields);
  const elapsed = performance.now() - start;
  document.getElementById("hud-engine").textContent = "catalog matcher";
  document.getElementById("hud-tokens").textContent = String(redaction.length);
  document.getElementById("hud-elapsed").textContent = elapsed < 1 ? "< 1 ms" : `${elapsed.toFixed(1)} ms`;
}

const plate = mountPlate(document, document.getElementById("plate-root"), {
  reduceMotion: () => Boolean(reduced?.matches),
  onChange: ({ fields, redaction }) => { drawLeave(redaction); drawHud(fields, redaction); },
});

document.documentElement.style.setProperty("--label", `url("${wornUrl}")`);
document.getElementById("plate-replay").addEventListener("click", () => plate.play());
document.getElementById("plate-sample").addEventListener("click", () => plate.nextSample());
toggle.addEventListener("click", () => {
  const on = plate.toggleRedaction();
  toggle.setAttribute("aria-pressed", String(on));
  toggle.textContent = on ? "Hide what leaves the device" : "Show what leaves the device";
  leaveList.hidden = !on;
});

// ---- the plate tilts toward the pointer: perspective, 8 degrees at most, mouse and pen only -----------
const plateRoot = document.getElementById("plate-root");
const MAX_TILT = 8;
plateRoot.addEventListener("pointermove", event => {
  if (event.pointerType === "touch" || reduced?.matches) return;
  const box = plateRoot.parentElement.getBoundingClientRect(); // the parent does not tilt, so the reading cannot feed back
  const x = (event.clientX - box.left) / box.width - 0.5;
  const y = (event.clientY - box.top) / box.height - 0.5;
  plateRoot.style.transform = `perspective(900px) rotateX(${(-y * 2 * MAX_TILT).toFixed(2)}deg) rotateY(${(x * 2 * MAX_TILT).toFixed(2)}deg)`;
});
const settle = () => { plateRoot.style.transform = ""; };
plateRoot.addEventListener("pointerleave", settle);
plateRoot.addEventListener("pointercancel", settle);

// ---- the scroll story -----------------------------------------------------------------------------------
const scene = document.getElementById("story-scene");
mountStory(scene, [...document.querySelectorAll("#story-steps li")]);
const facts = storyFacts();
document.getElementById("story-pair-a").textContent = facts.pair[0];
document.getElementById("story-pair-b").textContent = facts.pair[1];
document.getElementById("story-status").textContent = facts.status.text;
document.getElementById("story-ledger").textContent = facts.ledger;

// ---- the three bento artifacts, each from the product's own code ---------------------------------------
const miss = nearMiss();
document.getElementById("near-read").textContent = `Read: ${miss.fields.partNumber}, Rev ${miss.fields.revision}`;
document.getElementById("near-status").textContent = `${miss.text} (${miss.candidates[0].partNumber}, Rev ${miss.candidates[0].revision})`;
document.getElementById("stale-chip").textContent = staleCase().text;
const queue = queueCase();
const pills = document.getElementById("queue-pills");
for (const [label, kind, count] of [["Pending", "neutral", queue.counts.pending], ["Stale", "flagged", queue.counts.stale], ["Decided", "done", queue.counts.decided]]) {
  const pill = document.createElement("span");
  pill.className = `pill pill-${kind}`;
  pill.textContent = `${label} ${count}`;
  pills.append(pill, " ");
}

// ---- the closing line points at the live plate -----------------------------------------------------------
document.getElementById("to-plate").addEventListener("click", event => {
  event.preventDefault();
  plateRoot.scrollIntoView({ behavior: reduced?.matches ? "auto" : "smooth", block: "center" });
  plate.glyphButtons()[0]?.focus({ preventScroll: true });
});

// ---- the sample desk: the real desk view over made-up rows ----------------------------------------------
const sample = createSampleDesk();
const sampleRoot = document.getElementById("sample-desk");
const sampleUrls = { create: () => "", revokeAll() {} };
const drawSample = () => renderDesk(document, sampleRoot, sample.state(), sampleHandlers, sampleUrls);
const sampleHandlers = {
  selectItem() {}, retry() {}, confirmStale() {}, cancelStale() {}, sessionAction() {},
  approveRow: (opId, partId) => { if (sample.approve(opId, partId)) drawSample(); },
  showCrop: opId => { sample.showCrop(opId); drawSample(); },
};
drawSample();

// ---- the numbers on the page are counted from the same files the matcher reads --------------------------
document.getElementById("proof-groups").textContent = String(GROUPS.length);
document.getElementById("proof-chars").textContent = String(GROUPS.reduce((sum, group) => sum + group.length, 0));
document.getElementById("proof-parts").textContent = String(catalog.length);

// ---- the scroll-progress laser: scaleX only, and not at all for people who ask for less motion ----------
const progress = document.getElementById("scroll-progress");
if (progress && !reduced?.matches) {
  let frame = 0;
  const update = () => {
    frame = 0;
    const max = document.documentElement.scrollHeight - globalThis.innerHeight;
    progress.style.transform = `scaleX(${max > 0 ? Math.min(1, globalThis.scrollY / max) : 0})`;
  };
  addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(update); }, { passive: true });
  addEventListener("resize", update);
  update();
}
