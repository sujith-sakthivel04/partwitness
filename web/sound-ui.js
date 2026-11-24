// Wires the synthesized sound effects to the page: a keyswitch click on the primary buttons, the secondary button, the
// Rev B / Rev 8 buttons and the specimen buttons, and a lock chime when a revision check comes back verified. The
// speaker toggle in the top bar turns it all off. Presentation only; nothing here changes what the page does.
import { createSoundFx } from "./sound-fx.js";

const fx = createSoundFx({ enabled: true });
const toggle = document.getElementById("sfx-toggle");
const label = document.getElementById("sfx-label");

function paint() {
  if (!toggle) return;
  toggle.setAttribute("aria-pressed", String(fx.enabled));
  if (label) label.textContent = fx.enabled ? "SFX ON" : "SFX OFF";
  toggle.classList.toggle("is-off", !fx.enabled);
  toggle.disabled = !fx.supported;
  if (!fx.supported && label) label.textContent = "SFX N/A";
}
toggle?.addEventListener("click", () => {
  fx.setEnabled(!fx.enabled);
  paint();
  if (fx.enabled) fx.click();             // the click that confirms it is on
});
paint();

// A click is heard on the click event itself, so the B and 8 keys (which press the buttons) are heard too.
const SOUNDED = ".btn-primary, .btn-secondary, .sample-choices button, .specimen-open";
document.addEventListener("click", event => {
  if (event.target.closest?.(SOUNDED)) fx.click();
}, true);

// the laser scan that a specimen load starts gets its own click as the beam leaves
document.addEventListener("pw:scan", () => fx.click());

// The chime: when the workbench turns to "verified" after a choice.
const workbench = document.getElementById("sample-workbench");
if (workbench) {
  let last = workbench.dataset.compare;
  new MutationObserver(() => {
    const now = workbench.dataset.compare;
    if (now !== last && now === "verified") fx.chime();
    last = now;
  }).observe(workbench, { attributes: true, attributeFilter: ["data-compare"] });
}
