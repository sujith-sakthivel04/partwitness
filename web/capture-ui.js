// Presentation for the capture page's acquisition rig. It reads what capture.js already put on the page (the preview image,
// the OCR strips, the tokens) and adds: drag-and-drop onto the file input, preview-only enhancement controls, the stage's
// pixel readout, a circular loupe, a laser scan when a label loads, image-quality measurements, and the selected region's
// box. It never changes the file that is read, the OCR, the tokens, the draft, or anything that is saved.
const $ = id => document.getElementById(id);
const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const fine = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)");
const preview = $("preview");
const stage = $("ivory-stage");
if (preview && stage) {
  // ---- drag and drop: hand the dropped file to the real input, exactly as choosing it would ---------------------------
  const zone = $("dropzone");
  const input = $("file");
  if (zone && input) {
    for (const name of ["dragenter", "dragover"]) zone.addEventListener(name, event => { event.preventDefault(); zone.classList.add("is-dragging"); });
    for (const name of ["dragleave", "drop"]) zone.addEventListener(name, () => zone.classList.remove("is-dragging"));
    zone.addEventListener("drop", event => {
      event.preventDefault();
      const files = event.dataTransfer?.files;
      if (!files?.length || input.disabled) return;
      input.files = files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  // ---- enhancement: a CSS filter on the preview and the loupe only; the OCR reads the original file --------------------
  const MODES = { original: "", contrast: "contrast(175%) grayscale(100%) brightness(105%)", invert: "invert(92%) hue-rotate(180deg) contrast(130%)" };
  const state = { mode: "original", brightness: 100, contrast: 100 };
  const modeButtons = [...document.querySelectorAll("button[data-light]")];
  const sliders = { brightness: $("enh-brightness"), contrast: $("enh-contrast") };
  function paintFilter() {
    const parts = [MODES[state.mode], state.brightness !== 100 ? `brightness(${state.brightness}%)` : "", state.contrast !== 100 ? `contrast(${state.contrast}%)` : ""].filter(Boolean);
    stage.style.setProperty("--enh", parts.length ? parts.join(" ") : "none");
    stage.dataset.light = state.mode;
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.light === state.mode));
    for (const key of ["brightness", "contrast"]) {
      if (sliders[key]) sliders[key].value = String(state[key]);
      const out = $(`enh-${key}-out`);
      if (out) out.textContent = `${state[key]}%`;
    }
  }
  for (const button of modeButtons) button.addEventListener("click", () => { state.mode = button.dataset.light; paintFilter(); });
  for (const key of ["brightness", "contrast"]) sliders[key]?.addEventListener("input", () => { state[key] = Number(sliders[key].value); paintFilter(); });
  $("enh-reset")?.addEventListener("click", () => { Object.assign(state, { mode: "original", brightness: 100, contrast: 100 }); paintFilter(); });
  paintFilter();

  // ---- the stage readout, the pill in the header, the scan and the quality check, whenever a label loads --------------
  const loupe = $("stage-loupe");
  const loupeImage = loupe?.querySelector("img");
  const readout = $("stage-loupe-readout");
  const pillText = $("engine-pill-text");

  function setQuality(values) {
    const rows = { "q-res": values.res, "q-contrast": values.contrast, "q-sharp": values.sharp, "q-glare": values.glare };
    for (const [id, row] of Object.entries(rows)) {
      const node = $(id);
      if (!node) continue;
      node.textContent = row?.text ?? "-";
      if (row && "ok" in row) node.dataset.ok = String(row.ok); else node.removeAttribute("data-ok");
    }
    const verdict = $("q-verdict");
    if (verdict) verdict.textContent = values.verdict;
  }

  // Rule-of-thumb checks on a 320 px copy of the image: luminance spread, edge energy (variance of a Laplacian) and the share of
  // near-white pixels. They are cheap heuristics for framing guidance, not a model, and the card says so.
  function measure() {
    const width = 320;
    const height = Math.max(1, Math.round(width * preview.naturalHeight / preview.naturalWidth));
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    g.drawImage(preview, 0, 0, width, height);
    const { data } = g.getImageData(0, 0, width, height);
    const grey = new Float32Array(width * height);
    let sum = 0, bright = 0;
    for (let i = 0; i < grey.length; i++) {
      const v = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
      grey[i] = v; sum += v; if (v >= 250) bright++;
    }
    const mean = sum / grey.length;
    let variance = 0;
    for (const v of grey) variance += (v - mean) ** 2;
    const spread = Math.sqrt(variance / grey.length);
    let edge = 0, count = 0;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width] - 4 * grey[i];
      edge += lap * lap; count++;
    }
    return { spread, sharp: edge / Math.max(1, count), glare: (bright / grey.length) * 100 };
  }

  function report() {
    const w = preview.naturalWidth, h = preview.naturalHeight;
    if (!w || !h) return;
    $("stage-dims").textContent = `${w} x ${h} px`;
    $("stage-aspect").textContent = `${(w / h).toFixed(2)}:1`;
    if (pillText) pillText.textContent = `LABEL LOADED // ${w} x ${h}`;
    if (loupeImage) { loupeImage.src = preview.currentSrc || preview.src; loupeImage.setAttribute("width", String(w)); loupeImage.setAttribute("height", String(h)); }
    let m;
    try { m = measure(); } catch { m = null; }
    const resOk = Math.min(w, h) >= 300;
    if (!m) { setQuality({ res: { text: `${w} x ${h} px (${(w * h / 1e6).toFixed(2)} MP)`, ok: resOk }, verdict: "Quality measurements are unavailable for this image." }); return; }
    const contrastOk = m.spread >= 30, sharpOk = m.sharp >= 40, glareOk = m.glare <= 5;
    const problems = [!resOk && "resolution is low", !contrastOk && "contrast is flat", !sharpOk && "edges are soft", !glareOk && "glare covers part of the label"].filter(Boolean);
    setQuality({
      res: { text: `${w} x ${h} px (${(w * h / 1e6).toFixed(2)} MP)`, ok: resOk },
      contrast: { text: `${m.spread.toFixed(0)} sd, ${contrastOk ? "OK" : "flat"}`, ok: contrastOk },
      sharp: { text: `${m.sharp.toFixed(0)}, ${sharpOk ? "OK" : "soft"}`, ok: sharpOk },
      glare: { text: `${m.glare.toFixed(1)}%, ${glareOk ? "OK" : "high"}`, ok: glareOk },
      verdict: problems.length ? `Check the framing: ${problems.join(", ")}. Rule-of-thumb checks, not a model.` : "Framing looks usable. Rule-of-thumb checks, not a model.",
    });
  }

  function clear() {
    $("stage-dims").textContent = "NO IMAGE";
    $("stage-aspect").textContent = "";
    if (pillText) pillText.textContent = "SENSOR PIPELINE READY";
    setQuality({ verdict: "Load a label to check it." });
  }

  preview.addEventListener("load", () => {
    report();
    if (!reduced?.matches) document.dispatchEvent(new CustomEvent("pw:scan"));   // the 1.2 s laser sweep while the regions are read
  });
  new MutationObserver(() => { if (preview.hidden) clear(); }).observe(preview, { attributes: true, attributeFilter: ["hidden"] });

  // ---- the loupe: 170 px, 2.4x, following the pointer over the label ------------------------------------------------------
  const ZOOM = 2.4, SIZE = 170;
  let point = null, frame = 0;
  function draw() {
    frame = 0;
    if (!point || preview.hidden || !loupe || !loupeImage) return;
    const rect = preview.getBoundingClientRect();
    const host = stage.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, point.x - rect.left));
    const y = Math.min(rect.height, Math.max(0, point.y - rect.top));
    loupe.style.transform = `translate3d(${point.x - host.left - SIZE / 2}px, ${point.y - host.top - SIZE / 2}px, 0)`;
    loupeImage.style.width = `${rect.width * ZOOM}px`;
    loupeImage.style.transform = `translate3d(${SIZE / 2 - x * ZOOM}px, ${SIZE / 2 - y * ZOOM}px, 0)`;
    const sx = Math.round(x / rect.width * preview.naturalWidth), sy = Math.round(y / rect.height * preview.naturalHeight);
    if (readout) readout.textContent = `X: ${String(sx).padStart(3, "0")}px Y: ${String(sy).padStart(3, "0")}px`;
  }
  if (loupe) {
    loupe.style.width = loupe.style.height = `${SIZE}px`;
    stage.addEventListener("pointermove", event => {
      if (event.pointerType === "touch" || !fine?.matches || preview.hidden) return;
      point = { x: event.clientX, y: event.clientY };
      loupe.classList.add("is-on");
      if (!frame) frame = requestAnimationFrame(draw);
    });
    stage.addEventListener("pointerleave", () => { loupe.classList.remove("is-on"); point = null; });
  }

  // ---- the selected region's box, from the strip capture.js drew for it ---------------------------------------------------
  const strips = $("strips");
  const box = $("roi-box");
  const count = $("roi-count");
  function paintRegions() {
    const all = [...(strips?.children ?? [])];
    if (count) count.textContent = all.length ? `${all.length} region${all.length === 1 ? "" : "s"}` : "none yet";
    const selected = all.find(node => node.hasAttribute("data-selected"));
    if (box) {
      box.textContent = selected
        ? `Region [${selected.getAttribute("data-index")}]  x ${parseFloat(selected.style.left).toFixed(1)}%  y ${parseFloat(selected.style.top).toFixed(1)}%  w ${parseFloat(selected.style.width).toFixed(1)}%  h ${parseFloat(selected.style.height).toFixed(1)}%`
        : "Select a token to see its box on the label.";
    }
  }
  if (strips) new MutationObserver(paintRegions).observe(strips, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-selected"] });
  paintRegions();
  if (preview.complete && !preview.hidden && preview.naturalWidth) report(); else clear();
}

// The OCR engine drawer starts closed; open it when something there needs attention (an error).
const errorBox = $("error");
const engine = $("engine-drawer");
if (errorBox && engine) new MutationObserver(() => { if (!errorBox.hidden) engine.open = true; }).observe(errorBox, { attributes: true, attributeFilter: ["hidden"] });
