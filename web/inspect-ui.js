// Presentation for the landing page's inspection stage: the optical loupe, the lighting modes, the stepper, the
// linked comparison feedback and the B / 8 / Esc keys. It only reads and styles what landing.js already built; it
// adds classes, text for its own feedback elements, and listeners. It changes no sample logic and no data.
import { LENS, ambiguityText, comparisonState, lensGeometry, readout, shortcutFor, stepStates } from "./inspect-math.js";
import { SAMPLES } from "./plate.js";

const $ = selector => document.querySelector(selector);
const photo = $(".sample-photo");
const original = $(".sample-original");
const workbench = $("#sample-workbench");
if (photo && original && workbench) {
  const fine = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)");

  // The serial printed on the sample label, from the same sample the page reads.
  const serial = $("#sample-serial");
  if (serial) serial.textContent = SAMPLES[0].serial;

  // ---- the loupe: fades in over the source label, follows the cursor, never takes a click ---------------------
  const loupe = $("#sample-loupe");
  const loupeImage = loupe.querySelector("img");
  const coords = $("#loupe-readout");
  const natural = { width: 880, height: 400 };
  let frame = 0;
  let point = null;
  const draw = () => {
    frame = 0;
    if (!point) return;
    const rect = photo.getBoundingClientRect();
    const g = lensGeometry({ x: point.x - rect.left, y: point.y - rect.top }, rect, natural);
    loupe.style.transform = `translate3d(${g.lens.x}px, ${g.lens.y}px, 0)`;
    loupeImage.style.width = `${g.image.width}px`;
    loupeImage.style.transform = `translate3d(${g.image.x}px, ${g.image.y}px, 0)`;
    coords.textContent = readout(g.source);
    // tell the raking-light layer which part of the label is under the lens
    document.dispatchEvent(new CustomEvent("pw:loupe", { detail: { sx: g.source.x, sy: g.source.y, pxPerSource: (rect.width * LENS.zoom) / natural.width } }));
  };
  const track = event => {
    if (event.pointerType === "touch" || !fine?.matches) return;
    point = { x: event.clientX, y: event.clientY };
    loupe.classList.add("is-on");
    if (!frame) frame = requestAnimationFrame(draw);
  };
  // the lens follows the cursor anywhere on the label stage, and samples the nearest point on the label
  const field = $(".ivory-stage") ?? photo;
  field.addEventListener("pointermove", track);
  field.addEventListener("pointerenter", track);
  field.addEventListener("pointerleave", () => { loupe.classList.remove("is-on"); point = null; });
  loupe.style.width = loupe.style.height = `${LENS.size}px`;

  // ---- lighting modes: a filter on the label image (and on its magnified copy in the loupe) ---------------------
  const modeButtons = [...document.querySelectorAll("button[data-light]")];
  for (const button of modeButtons) {
    button.addEventListener("click", () => {
      original.setAttribute("data-light", button.dataset.light);
      for (const other of modeButtons) other.setAttribute("aria-pressed", String(other === button));
    });
  }

  // ---- the stepper follows the beat that landing.js sets on the workbench ------------------------------------------
  const steps = [...document.querySelectorAll(".stepper li")];
  function paintSteps() {
    for (const { name, state } of stepStates(workbench.dataset.beat)) {
      steps.find(item => item.dataset.step === name)?.setAttribute("data-state", state);
    }
  }
  new MutationObserver(paintSteps).observe(workbench, { attributes: true, attributeFilter: ["data-beat"] });
  paintSteps();

  // ---- the comparison: keycaps on the buttons, linked highlights, the ambiguity bar and the receipt stamp ----------
  const choices = () => [...document.querySelectorAll(".sample-choices button")];
  const token = $("#sample-token");
  const selectionText = $("#sample-selection");
  const initialSelection = selectionText?.textContent ?? "";
  const label = $("#ambiguity-label");
  const fill = $("#ambiguity-fill");
  const pillRow = $("#receipt-pill-row");
  const pill = $("#receipt-pill");
  const revOf = button => button.dataset.rev ?? "";

  // keycaps on the decision buttons: the disputed character is the key. Run again whenever a specimen is loaded.
  function decorate() {
    for (const button of choices()) {
      const key = button.dataset.key ?? button.textContent.replace(/^\w+\s+/i, "").trim();
      if (!button.dataset.rev) button.dataset.rev = key;
      button.setAttribute("aria-keyshortcuts", key);
      if (button.querySelector("kbd")) continue;
      const cap = document.createElement("kbd");
      cap.textContent = key;
      cap.setAttribute("aria-hidden", "true");
      button.append(cap);
    }
  }
  decorate();
  const wordOf = () => ($("#sample-field")?.textContent ?? "REV").trim();
  const keysNow = () => choices().map(button => (button.dataset.key ?? button.dataset.rev).toUpperCase());

  const catalogCount = () => document.querySelectorAll("#sample-catalog li").length || choices().length;
  function render() {
    const selectedButton = choices().find(button => button.getAttribute("aria-pressed") === "true");
    const count = catalogCount();
    const state = comparisonState(selectedButton ? revOf(selectedButton) : null, token?.dataset.value ?? token?.textContent.trim(), count, wordOf());
    workbench.setAttribute("data-compare", state.kind);
    token?.classList.toggle("is-disputed", state.kind !== "none");
    label.textContent = ambiguityText(state, count, workbench.dataset.cause || undefined);
    fill.style.transform = `scaleX(${state.share})`;
    pillRow.hidden = state.kind === "none";
    pill.textContent = state.pill;
  }
  new MutationObserver(render).observe($(".sample-choices"), { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
  render();
  document.addEventListener("pw:specimen-loaded", () => { decorate(); render(); });

  // The macro window's tag states the real zoom: its pixels per source pixel against the label as shown on screen.
  const zoomTag = $("#macro-zoom");
  function paintZoom() {
    const shown = photo.getBoundingClientRect().width / 880;
    if (zoomTag && shown > 0) {
      zoomTag.textContent = `${(1.3 / shown).toFixed(1)}x`;
      // the button's name keeps containing its visible text (the zoom and "B vs 8")
      $("#sample-magnifier")?.setAttribute("aria-label", `${zoomTag.textContent} MACRO B vs 8: inspect the enlarged revision B`);
    }
  }
  paintZoom();
  addEventListener("resize", paintZoom);
  document.addEventListener("pw:specimen-loaded", paintZoom);

  // ---- the status pill is true only once the matcher has produced its candidates ----------------------------------
  const dot = $("#engine-dot");
  const pillText = $("#engine-pill-text");
  if (pillText && document.querySelectorAll("#sample-catalog li").length) {
    pillText.textContent = "LOCAL MATCHER READY";
    dot?.classList.add("is-ready");
  }

  // ---- keys: B and 8 press the matching button, Esc clears the comparison -------------------------------------------
  function press(button) {
    button.classList.add("is-pressed");
    setTimeout(() => button.classList.remove("is-pressed"), 160);
    button.click();
  }
  function reset() {
    for (const button of choices()) button.setAttribute("aria-pressed", "false");
    document.querySelectorAll("#sample-catalog li.is-selected").forEach(row => row.classList.remove("is-selected"));
    if (selectionText) selectionText.textContent = initialSelection;
    render();
  }
  document.addEventListener("keydown", event => {
    const action = shortcutFor(event, keysNow());
    if (!action) return;
    if (action === "reset") { reset(); return; }
    const button = choices().find(candidate => (candidate.dataset.key ?? revOf(candidate)).toUpperCase() === action);
    if (button) { event.preventDefault(); press(button); }
  });
}
