// Builds the label plate and drives it. Every glyph is a real element, the glyphs that belong to a
// confusable group are buttons, and the status line is computed by the real matcher (plate.js).
// createElement and textContent only.
import { SAMPLES, groupOf, nextInGroup, plateStatus, plateTokens, redactionView } from "./plate.js";

const LINES = [
  { key: "manufacturer", label: "" },
  { key: "partNumber", label: "P/N" },
  { key: "revision", label: "REV" },
];

const el = (doc, tag, className, text) => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

// A real element answers getAttribute; its .attributes is a NamedNodeMap, not a plain object.
const attr = (node, name) => node.getAttribute(name);

export function mountPlate(doc, root, { reduceMotion = () => false, onChange = () => {} } = {}) {
  const state = { sampleIndex: 0, chars: {}, showRedaction: false };
  let plate;
  let statusLine;
  let candidates;
  let serialText;
  let serialLine;
  let glyphButtons = [];
  const textNodes = {};

  const sample = () => SAMPLES[state.sampleIndex];
  const fields = () => Object.fromEntries(LINES.map(({ key }) => [key, state.chars[key].join("")]));

  function describeGlyph(char) {
    const others = groupOf(char).filter(other => other !== char);
    return `${char}. It can look like ${others.join(", ")}. Press to change it.`;
  }

  function render() {
    glyphButtons = [];
    for (const { key } of LINES) {
      const holder = textNodes[key];
      const original = [...sample().lines[key]];
      holder.replaceChildren(...state.chars[key].map((char, index) => {
        if (!groupOf(char)) return el(doc, "span", "glyph", char);
        const button = el(doc, "button", `glyph look-alike${char !== original[index] ? " changed" : ""}`, char);
        button.type = "button";
        button.setAttribute("aria-label", describeGlyph(char));
        button.setAttribute("data-line", key);
        button.setAttribute("data-index", String(index));
        button.addEventListener("click", () => cycle(key, index, 1));
        button.addEventListener("keydown", event => navigate(event, button));
        glyphButtons.push(button);
        return button;
      }));
    }
    serialText.replaceChildren(el(doc, "span", "glyph", sample().serial));
    serialLine.setAttribute("data-removed", state.showRedaction ? "true" : "false");
    status();
  }

  function status() {
    const result = plateStatus(fields());
    statusLine.textContent = result.text;
    statusLine.setAttribute("data-kind", result.kind);
    candidates.replaceChildren(...result.candidates.map(row => el(doc, "li", "data", `${row.manufacturer} ${row.partNumber} revision ${row.revision}`)));
    onChange({ fields: fields(), status: result, redaction: redactionView(plateTokens(fields(), sample().serial)) });
    return result;
  }

  function cycle(key, index, step = 1) {
    const chars = state.chars[key];
    if (!groupOf(chars[index])) return false;
    chars[index] = nextInGroup(chars[index], step);
    const at = glyphButtons.find(button => attr(button, "data-line") === key && attr(button, "data-index") === String(index));
    const hadFocus = Boolean(at) && doc.activeElement === at;
    render();
    // The button was rebuilt, so put the keyboard back on its replacement.
    const again = glyphButtons.find(button => attr(button, "data-line") === key && attr(button, "data-index") === String(index));
    if (hadFocus && again) again.focus();
    return true;
  }

  function navigate(event, button) {
    const at = glyphButtons.indexOf(button);
    const target = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: glyphButtons.length - 1 }[event.key];
    if (target === undefined || !glyphButtons[target]) return;
    event.preventDefault?.();
    glyphButtons[target].focus?.();
  }

  function play() {
    if (reduceMotion()) return;
    plate.setAttribute("data-play", "false");
    void plate.offsetWidth; // restart the CSS animations
    plate.setAttribute("data-play", "true");
  }

  function setSample(index) {
    state.sampleIndex = ((index % SAMPLES.length) + SAMPLES.length) % SAMPLES.length;
    for (const { key } of LINES) state.chars[key] = [...sample().lines[key]];
    render();
  }

  // ---- build ----
  plate = el(doc, "div", "plate");
  plate.id = "plate";
  plate.setAttribute("role", "group");
  plate.setAttribute("aria-label", "A sample label plate. The characters that can be mistaken for others are buttons.");
  plate.setAttribute("data-play", reduceMotion() ? "false" : "true");
  for (const where of ["tl", "tr", "bl", "br"]) {
    const rivet = el(doc, "span", `rivet rivet-${where}`);
    rivet.setAttribute("aria-hidden", "true");
    plate.append(rivet);
  }
  const scan = el(doc, "span", "scan");
  scan.setAttribute("aria-hidden", "true");
  plate.append(scan);
  for (const { key, label } of LINES) {
    const line = el(doc, "div", `plate-line picked line-${key}`);
    line.setAttribute("data-line", key);
    line.append(el(doc, "span", "plate-key", label));
    textNodes[key] = el(doc, "span", "plate-text data");
    line.append(textNodes[key]);
    plate.append(line);
  }
  serialLine = el(doc, "div", "plate-line line-serial");
  serialLine.append(el(doc, "span", "plate-key", "S/N"));
  serialText = el(doc, "span", "plate-text data");
  serialLine.append(serialText);
  const bar = el(doc, "span", "redact-bar", "removed");
  serialLine.append(bar);
  plate.append(serialLine);

  statusLine = el(doc, "p", "plate-status");
  statusLine.id = "plate-status";
  statusLine.setAttribute("role", "status");
  candidates = el(doc, "ul", "plate-candidates");
  candidates.id = "plate-candidates";
  root.replaceChildren(plate, statusLine, candidates);
  setSample(0);

  return {
    state, plate, fields, status, play, setSample,
    cycleGlyph: cycle,
    nextSample: () => { setSample(state.sampleIndex + 1); play(); return sample(); },
    toggleRedaction: force => {
      state.showRedaction = force ?? !state.showRedaction;
      render();
      return state.showRedaction;
    },
    redaction: () => redactionView(plateTokens(fields(), sample().serial)),
    glyphButtons: () => glyphButtons.slice(),
  };
}
