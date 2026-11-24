// Scroll maths for the sticky optical-pipeline section: how far through the section the visitor is, which of the three
// phases that is, how much of each layer should show while the phases cross-fade, and the tilt of the stage. Pure.

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// 0 when the section's top reaches the top of the viewport, 1 when its bottom reaches the bottom: the section is taller
// than the viewport, and the stage stays pinned for the difference.
export function progressThrough(rect, viewportHeight) {
  const travel = rect.height - viewportHeight;
  return travel > 0 ? clamp(-rect.top / travel, 0, 1) : 0;
}

// Phase 1 for 0% to 33%, phase 2 for 33% to 66%, phase 3 for 66% to 100%.
export const phaseFor = progress => (progress < 1 / 3 ? 1 : progress < 2 / 3 ? 2 : 3);

// Visibility 0..1 of each phase layer. Inside a phase its layer is fully visible; within `blend` of a boundary the two
// neighbouring layers cross-fade, so the stage morphs instead of snapping.
export function layerOpacities(progress, blend = 0.05) {
  const edges = [1 / 3, 2 / 3];
  const out = [1, 0, 0];
  const mix = (index, edge) => clamp((progress - (edge - blend)) / (2 * blend), 0, 1);
  const a = mix(0, edges[0]);
  const b = mix(1, edges[1]);
  out[0] = 1 - a;
  out[1] = a * (1 - b);
  out[2] = b;
  return out.map(value => +value.toFixed(3));
}

// Progress within the current phase, 0..1: drives the callout lines drawing and the stamp landing.
export function phaseProgress(progress) {
  const phase = phaseFor(progress);
  const start = (phase - 1) / 3;
  return +clamp((progress - start) * 3, 0, 1).toFixed(3);
}

// The stage's 3D tilt in degrees: it rotates gently as the visitor scrolls through, and a pointer inside the section nudges it.
export function stageTilt(progress, pointer = { x: 0, y: 0 }, { scroll = 8, nudge = 2.5 } = {}) {
  return {
    rx: +(6 - progress * scroll + clamp(pointer.y, -1, 1) * -nudge).toFixed(2),
    ry: +((progress - 0.5) * scroll * 1.6 + clamp(pointer.x, -1, 1) * nudge).toFixed(2),
  };
}
