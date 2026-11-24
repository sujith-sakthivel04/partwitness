// Pure helpers for the inspection workbench's presentation: where the loupe sits, what its readout says, and
// what the comparison feedback shows. No DOM, no state, no data of its own: every figure is derived from what
// the page already holds (the source image size, the OCR token, the catalog candidates counted on screen).

export const LENS = Object.freeze({ size: 170, zoom: 2.4, bezel: 3 });

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// A cursor at (x, y) inside a displayed image of `box` size. Returns the lens translation (centre on the cursor),
// the translation of the magnified copy inside the lens, and the position in the image's own pixels.
export function lensGeometry({ x, y }, box, natural, { size = LENS.size, zoom = LENS.zoom, bezel = LENS.bezel } = {}) {
  const cx = clamp(x, 0, box.width);   // the sampled point stays on the label, even when the cursor is on the stage around it
  const cy = clamp(y, 0, box.height);
  const half = size / 2;
  const inner = half - bezel; // the magnified copy sits inside the bezel, so its centre is a bezel nearer the corner
  return {
    lens: { x: x - half, y: y - half },
    image: { width: box.width * zoom, x: inner - cx * zoom, y: inner - cy * zoom },
    source: { x: Math.round(box.width ? (cx / box.width) * natural.width : 0), y: Math.round(box.height ? (cy / box.height) * natural.height : 0) },
  };
}

export const pad3 = value => String(Math.max(0, Math.min(999, Math.round(value)))).padStart(3, "0");
export const readout = ({ x, y }) => `X: ${pad3(x)}px Y: ${pad3(y)}px`;

// Comparison feedback for a selected revision against the OCR read and the number of candidates on screen.
// "verified" means the choice agrees with what OCR read; "discrepancy" means it differs. Neither is an approval.
export function comparisonState(selected, ocrRevision, candidateCount, word = "REV") {
  if (!selected) return { selected: null, kind: "none", pill: "", candidatesInPlay: candidateCount, share: 1 };
  const agrees = String(selected).toUpperCase() === String(ocrRevision).toUpperCase();
  return {
    selected,
    kind: agrees ? "verified" : "discrepancy",
    pill: `${agrees ? "VERIFIED" : "DISCREPANCY"}: ${String(word).toUpperCase()} ${String(selected).toUpperCase()}`,
    candidatesInPlay: candidateCount > 0 ? 1 : 0,
    share: candidateCount > 0 ? 1 / candidateCount : 0,
  };
}

// The stepper: every step before the current beat is lit as done; the current one is active.
export function stepStates(beat) {
  const order = ["original", "inspect", "compare"];
  const at = Math.max(0, order.indexOf(beat));
  return order.map((name, index) => ({ name, state: index < at ? "done" : index === at ? "active" : "todo" }));
}

export const ambiguityText = ({ candidatesInPlay }, candidateCount, cause = "a scratch crosses the revision") =>
  `OCR ambiguity: ${cause}. Candidates in play: ${candidatesInPlay} of ${candidateCount}.`;

// Keys the workbench answers to, and whether the event came from a place where typing belongs.
export function shortcutFor(event, keys = ["B", "8"]) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return null;
  const target = event.target;
  const tag = String(target?.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return null;
  if (event.key === "Escape") return "reset";
  const pressed = String(event.key).toUpperCase();
  if (pressed.length === 1 && keys.includes(pressed)) return pressed;
  return null;
}
