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

// ---- dropdowns: every <select> gets an animated, keyboard-operable menu; the select stays in the page and stays the source of truth ----
// The native select is visually hidden but kept: choosing an option sets its value and fires a real change event, so the page's own
// listeners work unchanged. Option lists and values the page sets later (options added, .value assigned, disabled toggled) are mirrored.
const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
let uid = 0;

function enhanceSelect(select) {
  if (select.dataset.dd || select.multiple || select.size > 1) return;
  select.dataset.dd = "1";
  const id = `dd-${++uid}`;
  const wrap = document.createElement("div");
  wrap.className = "dd";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "dd-trigger";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", `${id}-menu`);
  const text = document.createElement("span");
  text.className = "dd-label";
  const chevron = document.createElement("span");
  chevron.className = "dd-chevron";
  chevron.setAttribute("aria-hidden", "true");
  trigger.append(text, chevron);
  const menu = document.createElement("ul");
  menu.className = "dd-menu";
  menu.id = `${id}-menu`;
  menu.setAttribute("role", "listbox");
  menu.tabIndex = -1;

  const hadFocus = document.activeElement === select;
  select.parentNode.insertBefore(wrap, select);
  wrap.append(select, trigger, menu);
  select.classList.add("dd-native");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  select.inert = true; // no focus, no pointer, no native popup: the custom list is the only control
  // The visible name comes from the select's label (its text before the control) or its aria-label.
  const label = select.closest("label");
  const named = select.getAttribute("aria-label") || (label ? [...label.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join(" ").trim() : "");
  if (named) trigger.setAttribute("aria-label", named);
  menu.setAttribute("aria-label", named || "Options");

  let active = -1;
  const options = () => [...menu.children];
  function paintTrigger() {
    const chosen = select.selectedOptions[0];
    text.textContent = chosen ? chosen.textContent : "";
    trigger.disabled = select.disabled;
  }
  function paint() {
    paintTrigger();
    options().forEach(item => item.setAttribute("aria-selected", String(item.dataset.value === select.value)));
  }
  // While the list is open its items are never replaced: a page that refreshes its options (the capture page's items refresh) would
  // otherwise destroy the item under the pointer between press and release. The rebuild waits until the list closes, and a choice is
  // made by the item's value, so it still lands on the right option if the select changed underneath.
  let rebuildLater = false;
  function rebuild() {
    if (wrap.dataset.open === "true") { rebuildLater = true; paintTrigger(); return; }
    rebuildLater = false;
    menu.replaceChildren(...[...select.options].map((option, index) => {
      const item = document.createElement("li");
      item.setAttribute("role", "option");
      item.id = `${id}-o${index}`;
      item.dataset.value = option.value;
      item.style.setProperty("--i", String(Math.min(index, 8)));
      item.textContent = option.textContent;
      item.addEventListener("pointermove", () => highlight(index));
      item.addEventListener("click", () => choose(index));
      return item;
    }));
    paint();
  }
  function highlight(index) {
    const items = options();
    if (!items.length) return;
    active = Math.max(0, Math.min(items.length - 1, index));
    items.forEach((item, at) => item.classList.toggle("is-active", at === active));
    trigger.setAttribute("aria-activedescendant", items[active].id);
    items[active].scrollIntoView({ block: "nearest" });
  }
  const isOpen = () => wrap.dataset.open === "true";
  function open() {
    if (trigger.disabled || isOpen()) return;
    // Open upward when there is not room below and there is more above, so the list is never cut off by the window edge.
    const box = trigger.getBoundingClientRect();
    const need = Math.min(menu.scrollHeight || 256, 256) + 12;
    const below = window.innerHeight - box.bottom;
    wrap.dataset.flip = below < need && box.top > below ? "up" : "down";
    wrap.dataset.open = "true";
    trigger.setAttribute("aria-expanded", "true");
    highlight(select.selectedIndex);
  }
  function close(refocus = false) {
    if (!isOpen()) return;
    wrap.dataset.open = "false";
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
    options().forEach(item => item.classList.remove("is-active"));
    if (refocus) trigger.focus();
    if (rebuildLater) rebuild();
    // lets a page that held back a re-render while the list was open draw it now
    wrap.dispatchEvent(new CustomEvent("dd-close", { bubbles: true }));
  }
  function choose(index) {
    const value = options()[index]?.dataset.value;
    const option = [...select.options].find(candidate => candidate.value === value);
    close(true);
    if (!option || option.value === select.value) return;
    valueSetter.set.call(select, option.value);
    paint();
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  trigger.addEventListener("keydown", event => {
    const open_ = isOpen();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open_) open(); else highlight(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Home" && open_) { event.preventDefault(); highlight(0); }
    else if (event.key === "End" && open_) { event.preventDefault(); highlight(options().length - 1); }
    else if ((event.key === "Enter" || event.key === " ") && open_) { event.preventDefault(); choose(active); }
    else if (event.key === "Escape" && open_) { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === "Tab" && open_) close();
  });
  document.addEventListener("pointerdown", event => { if (isOpen() && !wrap.contains(event.target)) close(); });
  trigger.addEventListener("blur", () => setTimeout(() => { if (isOpen() && !wrap.contains(document.activeElement)) close(); }, 0));
  // a click on the label text (not on the control) focuses the trigger; it never opens a second list
  label?.addEventListener("click", event => { if (!wrap.contains(event.target)) trigger.focus(); });
  // anything that focuses the hidden select (a label click, the page restoring focus after a render) lands on the trigger
  select.addEventListener("focus", () => trigger.focus());
  select.addEventListener("change", paint);

  // mirror what the page does to the select
  new MutationObserver(rebuild).observe(select, { childList: true, subtree: true, characterData: true });
  new MutationObserver(paint).observe(select, { attributes: true, attributeFilter: ["disabled"] });
  Object.defineProperty(select, "value", { configurable: true, get() { return valueSetter.get.call(this); }, set(next) { valueSetter.set.call(this, next); paint(); } });
  rebuild();
  if (hadFocus) trigger.focus();
}

function enhanceAll(root = document) {
  for (const select of root.querySelectorAll?.("select:not([data-dd])") ?? []) enhanceSelect(select);
}
enhanceAll();
// selects the pages build later (the review desk rebuilds its own on every render)
let enhanceQueued = 0;
new MutationObserver(() => {
  if (enhanceQueued) return;
  enhanceQueued = requestAnimationFrame(() => { enhanceQueued = 0; enhanceAll(); });
}).observe(document.body, { childList: true, subtree: true });
