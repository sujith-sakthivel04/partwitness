// The instrument header: a hairline laser that fills with the scroll, a brand reticle whose crosshair turns toward the
// cursor, a live cursor readout, and a gliding indicator in the nav dock. Presentation only: it sets CSS custom
// properties and text on its own elements. Reduced motion gets no rotation and no gliding; touch gets no cursor readout.

const $ = id => document.getElementById(id);
const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const header = $("site-header");

// ---- laser progress: scaleX from the page's scroll position, on a compositor-only transform ----------------------------
if (header) {
  let queued = 0;
  const paint = () => {
    queued = 0;
    const room = document.documentElement.scrollHeight - innerHeight;
    header.style.setProperty("--p", room > 0 ? Math.min(1, Math.max(0, scrollY / room)).toFixed(4) : "0");
  };
  addEventListener("scroll", () => { if (!queued) queued = requestAnimationFrame(paint); }, { passive: true });
  addEventListener("resize", paint);
  paint();
}

// ---- reticle aim + cursor readout, one rAF per frame at most -----------------------------------------------------------
const cross = $("reticle-cross");
const coords = $("cursor-coords");
const mark = $("brand-reticle");
let point = null;
let frame = 0;
const pad4 = value => String(Math.max(0, Math.min(9999, Math.round(value)))).padStart(4, "0");
function update() {
  frame = 0;
  if (!point) return;
  if (coords) coords.textContent = `X:${pad4(point.x)} Y:${pad4(point.y)}`;
  if (cross && mark && !reduced?.matches) {
    const box = mark.getBoundingClientRect();
    const angle = Math.atan2(point.y - (box.top + box.height / 2), point.x - (box.left + box.width / 2)) * 180 / Math.PI;
    cross.style.setProperty("--aim", `${angle.toFixed(1)}deg`);
  }
}
addEventListener("pointermove", event => {
  if (event.pointerType === "touch") return;
  point = { x: event.clientX, y: event.clientY };
  if (!frame) frame = requestAnimationFrame(update);
}, { passive: true });

// ---- the dock: a pill glides to the hovered or focused link, and rests on the current page --------------------------------
const dock = $("dock");
const glider = $("dock-glider");
if (dock && glider) {
  const links = () => [...dock.querySelectorAll("a")];
  const current = () => links().find(link => link.getAttribute("aria-current") === "page");
  function glideTo(link) {
    if (!link) { glider.classList.remove("is-on"); return; }
    const d = dock.getBoundingClientRect();
    const r = link.getBoundingClientRect();
    glider.style.setProperty("--gx", `${(r.left - d.left - 1).toFixed(1)}px`);
    glider.style.setProperty("--gw", `${r.width.toFixed(1)}px`);
    glider.classList.add("is-on");
  }
  const rest = () => glideTo(current());
  dock.addEventListener("pointerover", event => { const link = event.target.closest?.("a"); if (link) glideTo(link); });
  dock.addEventListener("pointerleave", rest);
  dock.addEventListener("focusin", event => { const link = event.target.closest?.("a"); if (link) glideTo(link); });
  dock.addEventListener("focusout", rest);
  addEventListener("resize", rest);
  // the Capture and Review links are built by nav.js; settle once they exist and the fonts have loaded
  new MutationObserver(rest).observe(dock, { childList: true, subtree: true });
  document.fonts?.ready?.then(rest);
  rest();
}
