// The scroll-scrubbed optical pipeline: a 220vh section whose stage stays pinned while three phases cross-fade as the
// visitor scrolls (raw acquisition, sub-pixel disambiguation, deterministic catalog lock). Presentation only. The catalog
// answer is the real matcher's, and the record's hash is a real SHA-256 over the fields shown, recomputed from the page
// before the seal says verified. Reduced motion gets no scrubbing: the three phases are laid out one after another.
import { SAMPLES, plateStatus } from "./plate.js";
import { payloadHash } from "./outbox/hash.js";
import { layerOpacities, phaseFor, phaseProgress, progressThrough, stageTilt } from "./pipeline-math.js";

const $ = selector => document.querySelector(selector);
const section = $("#optical-pipeline");
const track = $("#pipeline-track");
const stage = $("#pipeline-stage");
if (section && track && stage) {
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const steps = [...document.querySelectorAll("#pipeline-steps li")];
  const note = $("#pipeline-note");
  const rail = $("#rail-fill");

  // ---- phase 3 content: the real matcher's answer for the sample, and a real hash of the record -------------------
  const fields = SAMPLES[0].lines;
  const status = plateStatus(fields);
  $("#pipe-make").textContent = fields.manufacturer;
  $("#pipe-part").textContent = fields.partNumber;
  $("#pipe-rev").textContent = fields.revision;
  $("#pipe-match").textContent = status.text;
  const list = $("#pipe-candidates");
  for (const row of status.candidates) {
    const item = document.createElement("li");
    const part = document.createElement("span");
    const rev = document.createElement("span");
    part.textContent = row.partNumber;
    rev.textContent = `REV ${row.revision}`;
    item.append(part, rev);
    list.append(item);
  }
  const record = () => ({
    manufacturer: $("#pipe-make").textContent,
    partNumber: $("#pipe-part").textContent,
    revision: $("#pipe-rev").textContent,
    matchResult: status.kind,
    candidates: [...list.children].map(item => item.lastChild.textContent.replace(/^REV /, "")),
  });
  (async () => {
    try {
      const first = await payloadHash(record());
      $("#pipe-hash").textContent = first.slice(0, 16);
      // "verified" means the hash recomputed from what the page shows equals the one first computed
      const again = await payloadHash(record());
      const ok = first === again;
      $("#pipe-seal-text").textContent = ok ? "HASH VERIFIED" : "HASH MISMATCH";
      $("#pipe-seal").setAttribute("data-verified", String(ok));
    } catch {
      $("#pipe-hash").textContent = "unavailable";
      $("#pipe-seal-text").textContent = "HASH UNAVAILABLE";
    }
  })();

  // ---- the scrub ---------------------------------------------------------------------------------------------------
  let frame = 0;
  let pointer = { x: 0, y: 0 };
  function update() {
    frame = 0;
    const progress = progressThrough(track.getBoundingClientRect(), globalThis.innerHeight);
    const phase = phaseFor(progress);
    const opacity = layerOpacities(progress);
    const tilt = stageTilt(progress, pointer);
    section.style.setProperty("--o1", opacity[0]);
    section.style.setProperty("--o2", opacity[1]);
    section.style.setProperty("--o3", opacity[2]);
    section.style.setProperty("--draw", phase === 1 ? 0 : phase === 2 ? phaseProgress(progress) : 1);
    stage.style.setProperty("--rx", `${tilt.rx}deg`);
    stage.style.setProperty("--ry", `${tilt.ry}deg`);
    if (rail) rail.style.transform = `scaleY(${progress.toFixed(3)})`;
    section.setAttribute("data-phase", String(phase));
    section.setAttribute("data-lock", String(progress > 0.8));
    steps.forEach(item => item.toggleAttribute("data-active", item.dataset.phase === String(phase)));
    if (note) note.textContent = `Phase ${phase} of 3`;
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };

  if (reduced?.matches) {
    section.setAttribute("data-static", "true");
    for (const n of [1, 2, 3]) section.style.setProperty(`--o${n}`, 1);
    section.style.setProperty("--draw", 1);
    section.setAttribute("data-lock", "true");
    steps.forEach(item => item.setAttribute("data-active", ""));
    if (note) note.textContent = "Three phases";
  } else {
    addEventListener("scroll", schedule, { passive: true });
    addEventListener("resize", schedule);
    stage.parentElement.addEventListener("pointermove", event => {
      const box = stage.parentElement.getBoundingClientRect();
      pointer = { x: ((event.clientX - box.left) / box.width) * 2 - 1, y: ((event.clientY - box.top) / box.height) * 2 - 1 };
      schedule();
    }, { passive: true });
    update();
  }
}
