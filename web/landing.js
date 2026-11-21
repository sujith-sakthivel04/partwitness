// The landing page: the interactive label plate, its three annotations with leader lines, and the
// "what leaves the device" demonstration. All DOM is built with createElement and textContent.
import { mountNav } from "./nav.js";
import { mountPlate } from "./plate-view.js";
import { GROUPS } from "./plate.js";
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

let ready = false; // the plate calls back while it is being built, before the leader helpers exist
const plate = mountPlate(document, document.getElementById("plate-root"), {
  reduceMotion: () => Boolean(reduced?.matches),
  onChange: ({ redaction }) => { drawLeave(redaction); if (ready) drawLeaders(); },
});

document.getElementById("plate-replay").addEventListener("click", () => plate.play());
document.getElementById("plate-sample").addEventListener("click", () => plate.nextSample());
toggle.addEventListener("click", () => {
  const on = plate.toggleRedaction();
  toggle.setAttribute("aria-pressed", String(on));
  toggle.textContent = on ? "Hide what leaves the device" : "Show what leaves the device";
  leaveList.hidden = !on;
});

// ---- leader lines: a real line from each note to what it talks about ---------------------------------
// Drawn with positioned boxes (a rotated rule and a dot), so no graphics namespace is needed.
const stage = document.getElementById("stage");
const leaders = document.getElementById("leaders");

function targetFor(kind) {
  // The last ringed glyph of the part number: the one nearest the notes, so the line crosses the least text.
  if (kind === "look-alike") return plate.glyphButtons().filter(button => button.getAttribute("data-line") === "partNumber").at(-1);
  if (kind === "status") return document.getElementById("plate-status");
  return stage.querySelector(`.plate-line[data-line="${kind}"] .plate-text`);
}

function segment(x1, y1, x2, y2) {
  const rule = document.createElement("span");
  rule.className = "leader";
  rule.style.left = `${x1}px`;
  rule.style.top = `${y1}px`;
  rule.style.width = `${Math.hypot(x2 - x1, y2 - y1)}px`;
  rule.style.transform = `rotate(${Math.atan2(y2 - y1, x2 - x1)}rad)`;
  return rule;
}

function drawLeaders() {
  leaders.replaceChildren();
  if (globalThis.innerWidth < 1000) return; // notes sit below the plate on narrow screens
  const box = stage.getBoundingClientRect();
  for (const note of stage.querySelectorAll(".note")) {
    const target = targetFor(note.getAttribute("data-target"));
    if (!target) continue;
    const from = note.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const x1 = from.left - box.left;
    const y1 = from.top - box.top + 20;
    const x2 = to.right - box.left + 8;
    const y2 = to.top - box.top + to.height / 2;
    const dot = document.createElement("span");
    dot.className = "leader-dot";
    dot.style.left = `${x2}px`;
    dot.style.top = `${y2}px`;
    leaders.append(segment(x1 - 24, y1, x1, y1), segment(x2, y2, x1 - 24, y1), dot);
  }
}

ready = true;
addEventListener("resize", drawLeaders);
if (document.fonts?.ready) document.fonts.ready.then(drawLeaders);
drawLeaders();

// ---- the plate tilts toward the pointer: perspective, 8 degrees at most, mouse and pen only -----------
const plateRoot = document.getElementById("plate-root");
const MAX_TILT = 8;
plateRoot.addEventListener("pointermove", event => {
  if (event.pointerType === "touch" || reduced?.matches) return;
  const box = plateRoot.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width - 0.5;
  const y = (event.clientY - box.top) / box.height - 0.5;
  plateRoot.style.transform = `perspective(900px) rotateX(${(-y * 2 * MAX_TILT).toFixed(2)}deg) rotateY(${(x * 2 * MAX_TILT).toFixed(2)}deg)`;
});
plateRoot.addEventListener("pointerleave", () => { plateRoot.style.transform = ""; });

// ---- the scroll story -----------------------------------------------------------------------------------
const scene = document.getElementById("story-scene");
scene.style.setProperty("--label", `url("${wornUrl}")`);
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
