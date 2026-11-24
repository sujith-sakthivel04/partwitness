// Pure helpers for the landing page's kinetic layer: the ambient grid, magnetic buttons, card tilt, the glyph
// scramble and the specimen slider. No DOM, no clocks, no globals: every function takes what it needs, so each
// one is tested on its own. Presentation only; nothing here touches the sample's data or logic.

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const lerp = (from, to, t) => from + (to - from) * t;

// Spring-like follow: close `k` of the remaining gap each frame (k near 0.12 reads as a soft lag at 60 fps).
export const follow = (current, target, k = 0.12) => lerp(current, target, clamp(k, 0, 1));

// A grid node at (x, y) pushed away from the cursor inside `radius`. `proximity` is 1 at the cursor and 0 at the
// edge of the field, so the caller can brighten nodes the cursor is near. The push eases out (squared falloff).
export function deflect(node, cursor, { radius = 220, push = 22 } = {}) {
  if (!cursor) return { x: node.x, y: node.y, proximity: 0 };
  const dx = node.x - cursor.x;
  const dy = node.y - cursor.y;
  const distance = Math.hypot(dx, dy);
  if (distance >= radius) return { x: node.x, y: node.y, proximity: 0 };
  const proximity = 1 - distance / radius;
  if (distance === 0) return { x: node.x + push * proximity * proximity, y: node.y, proximity };
  const amount = push * proximity * proximity;
  return { x: node.x + (dx / distance) * amount, y: node.y + (dy / distance) * amount, proximity };
}

// The grid drifts up by a fraction of the scroll, wrapped to one cell so it tiles without a seam.
export const parallaxOffset = (scrollY, factor, cell) => cell > 0 ? (((scrollY * factor) % cell) + cell) % cell : 0;

// A button pulled toward the cursor by at most `max` pixels (5 by default). The offset grows with the cursor's distance from the
// centre (as a share of the half-size), so the pull is gentle near the middle and strongest at the edge.
export function magnet(rect, pointer, max = 5) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const nx = rect.width ? clamp((pointer.x - cx) / (rect.width / 2), -1, 1) : 0;
  const ny = rect.height ? clamp((pointer.y - cy) / (rect.height / 2), -1, 1) : 0;
  return { x: +(nx * max).toFixed(2), y: +(ny * max).toFixed(2) };
}

// Card tilt in degrees toward the cursor, capped at `max`. Moving right tips the right edge away (rotateY positive).
export function tilt(rect, pointer, max = 1.5) {
  const nx = rect.width ? clamp((pointer.x - rect.left) / rect.width, 0, 1) * 2 - 1 : 0;
  const ny = rect.height ? clamp((pointer.y - rect.top) / rect.height, 0, 1) * 2 - 1 : 0;
  return { rx: +(-ny * max).toFixed(3), ry: +(nx * max).toFixed(3) };
}

// The cursor's position inside a card, as the two custom-property values the spotlight reads.
export function spotlight(rect, pointer) {
  return { x: `${Math.round(clamp(pointer.x - rect.left, 0, rect.width))}px`, y: `${Math.round(clamp(pointer.y - rect.top, 0, rect.height))}px` };
}

export const SCRAMBLE_POOL = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

// The text at `progress` (0 to 1) of a glyph scramble: characters lock left to right, the rest are random
// pool characters. Separators and spaces stay put. At progress 1 it is exactly the final text.
export function scramble(finalText, progress, rng = Math.random) {
  const text = String(finalText ?? "");
  const chars = [...text];
  const locked = Math.floor(clamp(progress, 0, 1) * chars.length + (progress >= 1 ? 1 : 0));
  return chars.map((char, index) => {
    if (index < locked || !/[A-Za-z0-9]/.test(char)) return char;
    return SCRAMBLE_POOL[Math.floor(rng() * SCRAMBLE_POOL.length)];
  }).join("");
}

// The share of a split-curtain slider (0 to 100) for a pointer x inside the slider's box, and for an arrow key.
export const splitFromPointer = (x, rect) => rect.width ? Math.round(clamp(((x - rect.left) / rect.width) * 100, 0, 100)) : 50;
export function splitFromKey(current, key, step = 5) {
  if (key === "ArrowLeft" || key === "ArrowDown") return clamp(current - step, 0, 100);
  if (key === "ArrowRight" || key === "ArrowUp") return clamp(current + step, 0, 100);
  if (key === "Home") return 0;
  if (key === "End") return 100;
  return current;
}

// How far a block has travelled through the viewport: 0 when its top enters at the bottom, 1 when its bottom leaves
// at the top. Used for the gentle scroll-linked drift of the lab's cards.
export const travel = (rect, viewportHeight) => clamp((viewportHeight - rect.top) / (viewportHeight + rect.height), 0, 1);
export const drift = (progress, amount = 14) => +((0.5 - progress) * 2 * amount).toFixed(2);
