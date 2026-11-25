// Kinetic micro-interactions for the landing page. Presentation only: it adds classes and CSS custom properties, and
// listens to events. It never changes the sample's logic or data. Everything that moves is skipped for people who
// ask for reduced motion, and the pointer effects are skipped on touch screens.
import { magnet, scramble, spotlight, tilt } from "./kinetic-math.js";

const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const fine = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)");
const $ = selector => document.querySelector(selector);
const motion = () => !reduced?.matches;

// ---- magnetic buttons: pulled up to 6px toward the cursor, snapped back on leave; a ripple on press -------------
const MAGNETIC = ".btn-primary, .btn-secondary, .sample-choices button";
let pulled = null;
function release() {
  if (!pulled) return;
  pulled.style.setProperty("--mx", "0px");
  pulled.style.setProperty("--my", "0px");
  pulled = null;
}
document.addEventListener("pointermove", event => {
  if (!fine?.matches || !motion() || event.pointerType === "touch") return;
  const target = event.target.closest?.(MAGNETIC);
  if (pulled && pulled !== target) release();
  if (!target) return;
  pulled = target;
  const offset = magnet(target.getBoundingClientRect(), { x: event.clientX, y: event.clientY }, 6);
  target.style.setProperty("--mx", `${offset.x}px`);
  target.style.setProperty("--my", `${offset.y}px`);
}, { passive: true });
document.addEventListener("pointerleave", release);
document.addEventListener("pointercancel", release);

document.addEventListener("pointerdown", event => {
  const button = event.target.closest?.(".btn-primary, .btn-secondary, .sample-choices button");
  if (!button || button.disabled || !motion()) return;
  const rect = button.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.className = "ripple";
  ring.setAttribute("aria-hidden", "true");
  const size = Math.max(rect.width, rect.height) * 1.6;
  ring.style.width = ring.style.height = `${size}px`;
  ring.style.left = `${event.clientX - rect.left - size / 2}px`;
  ring.style.top = `${event.clientY - rect.top - size / 2}px`;
  button.append(ring);
  const remove = () => ring.remove();
  ring.addEventListener("animationend", remove);
  setTimeout(remove, 700);
});

// ---- cards: a spotlight under the cursor, and a micro tilt on the deck ----------------------------------------------
let lit = null;
function unlight() {
  if (!lit) return;
  lit.style.setProperty("--rx", "0deg");
  lit.style.setProperty("--ry", "0deg");
  lit = null;
}
document.addEventListener("pointermove", event => {
  if (!fine?.matches || !motion() || event.pointerType === "touch") return;
  const card = event.target.closest?.(".spot");
  if (lit && lit !== card) unlight();
  if (!card) return;
  const rect = card.getBoundingClientRect();
  const point = { x: event.clientX, y: event.clientY };
  const where = spotlight(rect, point);
  card.style.setProperty("--mouse-x", where.x);
  card.style.setProperty("--mouse-y", where.y);
  if (card.classList.contains("tilt")) {
    const angle = tilt(rect, point, 1.2);
    card.style.setProperty("--rx", `${angle.rx}deg`);
    card.style.setProperty("--ry", `${angle.ry}deg`);
    lit = card;
  }
}, { passive: true });
document.addEventListener("pointerleave", unlight);

// ---- the laser scan: a 1.2 s beam down the label stage, a 350 ms glyph scramble, then a lock-on ring --------------
const SCAN_MS = 1200;
const SCRAMBLE_START = 600;
const SCRAMBLE_MS = 350;
const stage = $(".ivory-stage");
const beam = $("#scan-beam");
const token = $("#sample-token");
const targets = ["#sample-part", "#sample-token", "#sample-serial"].map(selector => $(selector)).filter(Boolean);
let scanning = false;

function lockOn() {
  token?.classList.remove("is-locked");
  void token?.offsetWidth; // restart the ring's pulses if it was already locked
  token?.classList.add("is-locked");
}

function scrambleValues() {
  const finals = targets.map(node => node.dataset.value ?? node.textContent);
  const start = performance.now();
  const step = now => {
    const progress = Math.min(1, (now - start) / SCRAMBLE_MS);
    targets.forEach((node, index) => { node.textContent = scramble(finals[index], progress); });
    if (progress < 1) requestAnimationFrame(step);
    else { targets.forEach((node, index) => { node.textContent = finals[index]; }); lockOn(); scanning = false; }
  };
  requestAnimationFrame(step);
}

function scan() {
  if (scanning) return;
  if (!motion() || !stage || !beam) { lockOn(); return; }
  scanning = true;
  stage.style.setProperty("--stage-h", `${stage.offsetHeight}px`);
  beam.classList.remove("is-scanning");
  void beam.offsetWidth;
  beam.classList.add("is-scanning");
  beam.addEventListener("animationend", () => beam.classList.remove("is-scanning"), { once: true });
  setTimeout(scrambleValues, SCRAMBLE_START);
  setTimeout(() => { scanning = false; }, SCAN_MS + 400); // never leave the guard stuck
}

$("#try-sample")?.addEventListener("click", scan);
// the lab's "Load into Workbench" asks for the same scan once it has scrolled back up
document.addEventListener("pw:scan", scan);

// Space starts the scan too, but only when it would otherwise do nothing: not on a button, link, field or summary.
document.addEventListener("keydown", event => {
  if (!$("#try-sample")) return;      // the Space shortcut belongs to the landing page only
  if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  const tag = String(event.target?.tagName ?? "").toLowerCase();
  if (["button", "a", "input", "textarea", "select", "summary"].includes(tag) || event.target?.isContentEditable || event.target?.getAttribute?.("role") === "slider") return;
  event.preventDefault();
  $("#try-sample")?.click();
});

// ---- Layer 1 of the backdrop drifts with the scroll: translateY(scrollY * 0.15), on a compositor layer ----------------
const metal = document.getElementById("bg-metal");
if (metal && motion()) {
  let queued = 0;
  const drift = () => { queued = 0; metal.style.setProperty("--bgy", `${(scrollY * 0.15).toFixed(2)}px`); };
  addEventListener("scroll", () => { if (!queued) queued = requestAnimationFrame(drift); }, { passive: true });
  drift();
}

// ---- Layer 3's film grain: a 128px noise tile made once, repeated at 3% opacity (no filter, no blend mode, so it is free per frame)
const grain = document.getElementById("grain");
if (grain) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 128;
  const t = tile.getContext("2d");
  const data = t.createImageData(128, 128);
  let seed = 7;
  for (let i = 0; i < data.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = 120 + Math.round((seed / 2147483647) * 135);
    data.data[i] = data.data[i + 1] = data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  t.putImageData(data, 0, 0);
  grain.style.backgroundImage = `url(${tile.toDataURL("image/png")})`;
}

// ---- cards: staggered reveal, machined tilt, and a lock-in pulse when their values change --------------------------------
// Targets are plain cards on the landing and capture pages. The review desk is rebuilt by its own script on every render, so
// its cards get the tilt (review-ui.js) and the pulse, not the reveal.
const REVEAL = ".deck-card, .rig-card, .rig-stage, .rv-legend";
const TILTED = ".deck-card, .rig-card:not(.rig-drawer)";
for (const card of document.querySelectorAll(TILTED)) card.classList.add("spot", "tilt");
if (motion() && globalThis.IntersectionObserver) {
  const cards = [...document.querySelectorAll(REVEAL)];
  for (const card of cards) card.setAttribute("data-reveal", "pending");
  const seen = new IntersectionObserver(entries => {
    let order = 0;
    for (const entry of entries.filter(item => item.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)) {
      entry.target.style.setProperty("--rd", `${order++ * 55}ms`);
      entry.target.setAttribute("data-reveal", "in");
      seen.unobserve(entry.target);
      setTimeout(() => { entry.target.removeAttribute("data-reveal"); entry.target.style.removeProperty("--rd"); }, 200 + order * 55 + 80);
    }
  }, { threshold: 0.08 });
  for (const card of cards) seen.observe(card);
}

// A card pulses for 300 ms when text inside a [data-pulse] region changes. The first 600 ms after load are ignored so the page's
// own first fill does not flash.
const loadedAt = performance.now();
const CARD = ".deck-card, .rig-card, .panel";
const pulsing = new WeakSet();
export function pulse(card) {
  if (!card || !motion() || pulsing.has(card)) return;
  pulsing.add(card);
  card.classList.add("is-pulsing");
  setTimeout(() => { card.classList.remove("is-pulsing"); pulsing.delete(card); }, 320);
}
const lock = new MutationObserver(records => {
  if (performance.now() - loadedAt < 600) return;
  for (const record of records) pulse(record.target.parentElement?.closest?.(CARD) ?? record.target.closest?.(CARD));
});
for (const region of document.querySelectorAll("[data-pulse]")) lock.observe(region, { childList: true, characterData: true, subtree: true });
