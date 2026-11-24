// Presentation-only sample. No session, observation, persistence or approval APIs.
import { mountNav } from "./nav.js";
import { mountPlate } from "./plate-view.js";
import { SPECIMENS, matchSpecimen } from "./specimens.js";
import { drawLabel } from "./label-art.js";

const byId = id => document.getElementById(id);
mountNav(document, byId("app-nav"), "landing").setRole({ kind: "signedOut" });

const evidence = ["sample-hotspot", "sample-magnifier", "sample-token"].map(byId);
const choiceButtons = [];
const catalogRows = [];
let inspecting = false;
let sceneLocked = false;
const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const sceneButtons = [...document.querySelectorAll("[data-beat-button]")];
const beatNames = { original: "Original label", inspect: "Inspect the disputed revision", compare: "Compare the catalog candidates" };
function setBeat(beat, { manual = true } = {}) {
  if (!manual && sceneLocked) return;
  if (manual) sceneLocked = true;
  inspecting = beat !== "original";
  byId("sample-workbench").setAttribute("data-beat", beat);
  byId("sample-workbench").classList.toggle("is-inspecting", inspecting);
  byId("scene-status").textContent = beatNames[beat];
  for (const control of evidence) control.setAttribute("aria-pressed", String(inspecting));
  for (const button of sceneButtons) button.setAttribute("aria-pressed", String(button.dataset.beatButton === beat));
}
for (const button of sceneButtons) button.addEventListener("click", () => setBeat(button.dataset.beatButton));
for (const control of evidence) control.addEventListener("click", () => setBeat(inspecting ? "original" : "inspect"));
byId("try-sample").addEventListener("click", () => {
  setBeat("compare");
  byId("sample-hotspot").focus({ preventScroll: true });
  byId("sample-workbench").scrollIntoView({ behavior: "auto", block: "nearest" });
});
// The three beats are tabs in one panel above the fold: pressing one shows that state. Nothing is driven by scroll.
// ---- specimens: the workbench shows one of four presets (specimens.js). Loading one rebuilds the label, the OCR card, the
// decision buttons and the catalog rows from that specimen; the matcher's answer, not a flag, decides the candidates.
const choiceHost = document.querySelector(".sample-choices");
const catalogHost = byId("sample-catalog");
const images = [document.querySelector(".sample-photo img"), document.querySelector("#sample-loupe img"), document.querySelector("#sample-magnifier img")];
const artCache = new Map();
function loadSpecimen(id) {
  const spec = SPECIMENS[id] ?? SPECIMENS.B8;
  const art = spec.real ? { url: spec.image, focus: { x: 230, y: 236 } } : (artCache.get(spec.id) ?? artCache.set(spec.id, drawLabel(spec)).get(spec.id));
  for (const image of images) { if (image) { image.src = art.url; if (image === images[0]) image.alt = spec.alt; } }
  byId("sample-magnifier").style.setProperty("--fx", String(art.focus.x));
  byId("sample-magnifier").style.setProperty("--fy", String(art.focus.y));
  const result = matchSpecimen(spec);
  byId("sample-part").textContent = spec.part;
  byId("sample-make").textContent = spec.make;
  byId("sample-serial").textContent = spec.serial;
  byId("sample-field").textContent = spec.field;
  byId("sample-workbench").dataset.cause = spec.cause;
  const token = byId("sample-token");
  token.textContent = spec.value;
  token.dataset.value = spec.value;
  token.setAttribute("aria-label", `Inspect OCR sample ${spec.field.toLowerCase()} ${spec.value}`);
  byId("sample-hotspot").setAttribute("aria-label", `Inspect the disputed ${spec.field.toLowerCase()} ${spec.value} on the sample label`);
  byId("sample-confidence").textContent = `${spec.confidence.toFixed(1)}% · AMBIGUOUS GLYPH`;
  byId("sample-match-count").textContent = `${result.candidates.length} possible matches`;
  byId("sample-magnifier").setAttribute("aria-label", `Inspect the enlarged ${spec.field.toLowerCase()} ${spec.value}`);
  byId("macro-glyph").textContent = spec.pair.join(" vs ");
  byId("catalog-note").textContent = spec.real ? "Sample catalog. Notes are sample data." : "Sample catalog and notes: illustration, not real parts.";
  byId("specimen-kind").textContent = `${spec.real ? "Real label" : "Illustration"}: ${spec.wear}`;
  byId("sample-selection").textContent = "Neither selected. Check the evidence.";
  catalogHost.removeAttribute("data-chosen");
  choiceButtons.length = 0; catalogRows.length = 0;
  choiceHost.replaceChildren(); catalogHost.replaceChildren();
  for (const candidate of result.candidates) {
    const value = candidate.revision;
    const char = value[spec.at];
    const choice = document.createElement("button");
    choice.type = "button";
    choice.textContent = `${spec.word} ${char}`;
    choice.dataset.rev = value;
    choice.dataset.key = char;
    choice.setAttribute("aria-pressed", "false");
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "cat-name";
    name.textContent = `${candidate.partNumber} · ${spec.field} ${value}`;
    const note = document.createElement("span");
    note.className = "cat-note";
    note.textContent = spec.notes[value] ? `(${spec.notes[value]})` : "";
    row.append(name, note);
    choice.addEventListener("click", () => {
      setBeat("compare");
      choiceButtons.forEach(button => button.setAttribute("aria-pressed", String(button === choice)));
      catalogRows.forEach(other => other.classList.toggle("is-selected", other === row));
      catalogHost.dataset.chosen = "true";
      byId("sample-selection").textContent = `${spec.word} ${value} selected for comparison. Not approved.`;
    });
    choiceButtons.push(choice); catalogRows.push(row);
    choiceHost.append(choice); catalogHost.append(row);
  }
  document.dispatchEvent(new CustomEvent("pw:specimen-loaded", { detail: { id: spec.id, focus: art.focus } }));
}
loadSpecimen("B8");
// a specimen card asks for its preset; the page scrolls up and the beam runs from specimen-lab.js
document.addEventListener("pw:specimen", event => { loadSpecimen(event.detail?.id); setBeat("inspect"); });

// Keep the existing character and redaction exploration as a local disclosure.
const plate = mountPlate(document, byId("plate-root"), {
  reduceMotion: () => Boolean(reduced?.matches),
  onChange: ({ redaction }) => {
    byId("leave-list").replaceChildren(...redaction.map(({ text, kept, reason }) => {
      const item = document.createElement("li");
      item.className = kept ? "kept data" : "removed";
      item.textContent = kept ? text : `Removed: ${reason === "serial-like" ? "serial number" : "not a catalog part"}`;
      return item;
    }));
  },
});
byId("plate-replay").addEventListener("click", () => plate.play());
byId("plate-sample").addEventListener("click", () => plate.nextSample());
byId("leave-toggle").addEventListener("click", () => {
  const on = plate.toggleRedaction();
  byId("leave-toggle").setAttribute("aria-pressed", String(on));
  byId("leave-toggle").textContent = on ? "Hide what leaves the device" : "Show what leaves the device";
  byId("leave-list").hidden = !on;
});
