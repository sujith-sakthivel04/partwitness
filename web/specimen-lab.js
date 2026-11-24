// The look-alike character lab below the fold: four specimens with a before/after split-curtain slider (raw worn ink on
// the left, optical high-contrast isolation on the right), a scroll-linked reveal and drift, and a button that carries
// the specimen's context back up to the workbench. Presentation only. The pairs are checked against the real confusable
// map, and every specimen says whether it is the real sample label or an illustration.
import { groupOf } from "./plate.js";
import { drift, splitFromKey, splitFromPointer, travel } from "./kinetic-math.js";

const $ = selector => document.querySelector(selector);
const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const cards = [...document.querySelectorAll(".specimen")];

if (cards.length) {
  // ---- each pair must be a real look-alike group from the matcher's map ----------------------------------------
  for (const card of cards) {
    const [a, b] = [...card.dataset.pair];
    const group = groupOf(a);
    card.dataset.verified = String(Boolean(group && group.includes(b)));
  }

  // ---- split-curtain sliders: drag the handle or the surface; arrow keys, Home and End work on the handle -------
  for (const curtain of document.querySelectorAll("[data-curtain]")) {
    const handle = curtain.querySelector(".curtain-handle");
    const set = value => {
      curtain.style.setProperty("--split", `${value}%`);
      handle.setAttribute("aria-valuenow", String(value));
    };
    set(50);
    let dragging = false;
    const move = event => set(splitFromPointer(event.clientX, curtain.getBoundingClientRect()));
    curtain.addEventListener("pointerdown", event => {
      dragging = true;
      curtain.setPointerCapture?.(event.pointerId);
      move(event);
    });
    curtain.addEventListener("pointermove", event => { if (dragging) move(event); });
    const stop = event => { dragging = false; curtain.releasePointerCapture?.(event.pointerId); };
    curtain.addEventListener("pointerup", stop);
    curtain.addEventListener("pointercancel", stop);
    handle.addEventListener("keydown", event => {
      const next = splitFromKey(Number(handle.getAttribute("aria-valuenow")), event.key);
      if (next !== Number(handle.getAttribute("aria-valuenow")) || ["Home", "End"].includes(event.key)) { event.preventDefault(); set(next); }
    });
  }

  // ---- reveal on scroll, and a gentle drift tied to how far each card has travelled ----------------------------------
  if (!reduced?.matches && globalThis.IntersectionObserver) {
    document.documentElement.classList.add("js-reveal");
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add("is-in"); observer.unobserve(entry.target); }
    }, { threshold: 0.15 });
    cards.forEach((card, index) => { card.style.setProperty("--d", `${index * 60}ms`); observer.observe(card); });

    const wraps = [...document.querySelectorAll(".specimen-wrap")];
    let frame = 0;
    const update = () => {
      frame = 0;
      for (const [index, wrap] of wraps.entries()) {
        const amount = index % 2 ? 10 : 16;
        wrap.style.setProperty("--py", `${drift(travel(wrap.getBoundingClientRect(), globalThis.innerHeight), amount)}px`);
      }
    };
    addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(update); }, { passive: true });
    addEventListener("resize", update);
    update();
  }

  // ---- a specimen carries its context back to the workbench ---------------------------------------------------------
  const context = $("#specimen-context");
  function open(card) {
    const [a, b] = [...card.dataset.pair];
    const real = card.dataset.real === "true";
    globalThis.scrollTo({ top: 0, behavior: reduced?.matches ? "auto" : "smooth" });
    // landing.js swaps the whole workbench to this specimen (label, OCR card, buttons, catalog rows)
    document.dispatchEvent(new CustomEvent("pw:specimen", { detail: { id: card.dataset.pair } }));
    // once the page has scrolled back up, run the laser scan across the main viewport
    setTimeout(() => document.dispatchEvent(new CustomEvent("pw:scan")), reduced?.matches ? 0 : 700);
    if (context) {
      context.hidden = false;
      context.textContent = real
        ? `Specimen ${a} vs ${b}: ${card.dataset.title}. This is the sample label.`
        : `Previewing ${a} vs ${b}: ${card.dataset.title}. Illustration, not the sample label.`;
    }
  }
  for (const card of cards) {
    card.querySelector(".specimen-open")?.addEventListener("click", () => open(card));
    // The whole card opens it, except the curtain (which is for dragging) and the buttons inside it.
    card.addEventListener("click", event => {
      if (event.target.closest?.("[data-curtain], button")) return;
      open(card);
    });
  }
}
