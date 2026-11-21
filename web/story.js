// The scroll story: Capture, Read, Verify, Witness. A sticky scene shows one specimen changing form as
// the step beside it scrolls into view: the label's bars, then the text read from it, then the ringed
// look-alikes, then the ledger row. Only `data-step` changes; the CSS moves opacity and transform.
import { GROUPS, groupOf } from "./plate.js";

export const STORY_TEXT = "PSU-0X4F-750";

// Bar widths come from the characters of the part number, so the drawn bars are not random:
// the same text always gives the same bars. They are decoration, and the page never claims a barcode is read.
export function barWidths(text) {
  return [...text].map(char => 1 + (char.codePointAt(0) % 4));
}

// The step whose box covers the middle of the viewport. `rects` are bounding boxes, `viewport` the height.
export function stepAt(rects, viewport) {
  const middle = viewport / 2;
  let chosen = 0;
  rects.forEach((rect, index) => { if (rect.top <= middle) chosen = index; });
  return chosen + 1;
}

export function mountStory(doc, scene, steps, { onStep } = {}) {
  const bars = scene.querySelector(".sc-bars");
  for (const width of barWidths(STORY_TEXT)) {
    const bar = doc.createElement("span");
    bar.className = "bar";
    bar.style.width = `${width * 3}px`;
    bars.append(bar);
  }
  const text = scene.querySelector(".sc-text");
  for (const char of STORY_TEXT) {
    const glyph = doc.createElement("span");
    glyph.textContent = char;
    if (groupOf(char)) glyph.className = "look";
    text.append(glyph);
  }
  const set = step => { scene.setAttribute("data-step", String(step)); onStep?.(step); };
  set(1);
  let frame = 0;
  const update = () => {
    frame = 0;
    set(stepAt(steps.map(node => node.getBoundingClientRect()), globalThis.innerHeight));
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
  return { groups: GROUPS.length };
}
