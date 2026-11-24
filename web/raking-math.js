// A raking-light simulation, from the label's own pixels. Ink is treated as raised: the darker a pixel, the higher it
// is, so a scratch across the ink reads as a trench. From that height map we derive surface normals, then light the
// surface with a distant light at a chosen azimuth and elevation. A light at 15 degrees skims the surface, so every
// edge of the scratch picks up a bright side and a dark side, and a short march toward the light adds the cast shadow.
// This is a simulation inferred from brightness, not a measurement of the real surface, and the page says so.
// Pure functions over typed arrays: no DOM, no canvas.

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Height 0..1 from RGBA bytes: dark ink is high, bare label is low.
export function heightFromRgba(rgba, width, height) {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    out[i] = 1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }
  return out;
}

// Unit surface normals from a height map with a 3x3 Sobel gradient. `strength` scales how steep the relief looks.
export function normalsFromHeight(heights, width, height, strength = 3) {
  const nx = new Float32Array(heights.length);
  const ny = new Float32Array(heights.length);
  const nz = new Float32Array(heights.length);
  const at = (x, y) => heights[clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1)];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      const gx = -dx * strength / 8;
      const gy = -dy * strength / 8;
      const length = Math.hypot(gx, gy, 1);
      const i = y * width + x;
      nx[i] = gx / length; ny[i] = gy / length; nz[i] = 1 / length;
    }
  }
  return { nx, ny, nz, width, height };
}

// The unit vector pointing from the surface toward the light. Azimuth is measured clockwise from the top of the
// image; elevation is the angle above the surface (90 is straight on, 0 skims it).
export function lightVector(azimuthDeg, elevationDeg) {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (clamp(elevationDeg, 0, 90) * Math.PI) / 180;
  return { x: Math.sin(az) * Math.cos(el), y: -Math.cos(az) * Math.cos(el), z: Math.sin(el) };
}

// The share of the light that reaches a pixel, 0 (in shadow) to 1: march toward the light along the height map and see
// whether the surface rises above the ray.
export function castShadow(heights, width, height, x, y, light, { scale = 6, steps = 8, stepPx = 1.5 } = {}) {
  const planar = Math.hypot(light.x, light.y);
  if (planar < 1e-6) return 1;
  const slope = light.z / planar;           // rise of the light ray per pixel travelled toward it
  const dirX = light.x / planar;
  const dirY = light.y / planar;
  const h0 = heights[y * width + x] * scale;
  for (let s = 1; s <= steps; s++) {
    const px = Math.round(x + dirX * s * stepPx);
    const py = Math.round(y + dirY * s * stepPx);
    if (px < 0 || py < 0 || px >= width || py >= height) break;
    const rise = heights[py * width + px] * scale - h0;
    if (rise > slope * s * stepPx) return 0.35;   // a soft, not a black, shadow
  }
  return 1;
}

// Grey level 0..255 for one pixel: 128 where the light falls on flat label, lighter on lit edges, darker in shadow.
// Meant to be laid over the label with a soft-light or overlay blend.
export function shadeGrey(maps, heights, x, y, light, { gain = 360, specular = 0.5 } = {}) {
  const i = clamp(y, 0, maps.height - 1) * maps.width + clamp(x, 0, maps.width - 1);
  const nx = maps.nx[i], ny = maps.ny[i], nz = maps.nz[i];
  const lambert = Math.max(0, nx * light.x + ny * light.y + nz * light.z);
  const flat = light.z;
  const hx = light.x, hy = light.y, hz = light.z + 1;
  const hl = Math.hypot(hx, hy, hz) || 1;
  const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hl), 28);
  const shadow = castShadow(heights, maps.width, maps.height, clamp(x, 0, maps.width - 1), clamp(y, 0, maps.height - 1), light);
  const value = 128 + (lambert - flat) * gain * 0.5 + spec * specular * 90 - (1 - shadow) * 46;
  return clamp(Math.round(value), 0, 255);
}

// Fill an RGBA buffer (width x height) with the shading of the whole map. Returns the buffer.
export function shadeImage(maps, heights, light, out = new Uint8ClampedArray(maps.width * maps.height * 4), options) {
  for (let y = 0; y < maps.height; y++) {
    for (let x = 0; x < maps.width; x++) {
      const grey = shadeGrey(maps, heights, x, y, light, options);
      const o = (y * maps.width + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = grey;
      out[o + 3] = 255;
    }
  }
  return out;
}

// The light direction implied by a pointer inside a box: the light comes from the side the pointer is on.
export function azimuthFromPointer(rect, pointer, fallback = 315) {
  if (!rect.width || !rect.height) return fallback;
  const dx = pointer.x - (rect.left + rect.width / 2);
  const dy = pointer.y - (rect.top + rect.height / 2);
  if (!dx && !dy) return fallback;
  return (Math.round((Math.atan2(dx, -dy) * 180) / Math.PI) + 360) % 360;
}
