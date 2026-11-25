// Layer 2 of the landing page's backdrop: a full-screen canvas with soft out-of-focus lens bokeh (amber, orange and cool
// cyan orbs on three depth planes, drifting slowly and shifting with the pointer and the scroll), and a flashlight: a
// 280px optical spotlight that lights hidden ruler ticks, degree marks (0, 45, 90) and hairline crosshairs, like a lamp
// held over an engraved blueprint. Presentation only. Reduced motion gets one still frame with no tracking and no loop;
// the loop pauses when the tab is hidden. Bokeh sprites are rendered once, so each frame is a handful of drawImage calls.
import { follow } from "./kinetic-math.js";

const canvas = document.getElementById("ambient-rig");
const ctx = canvas?.getContext?.("2d");
if (canvas && ctx) {
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const fine = globalThis.matchMedia?.("(hover: hover) and (pointer: fine)");

  const FIELD = 280;       // the radius the flashlight lights
  const MINOR = 20;        // ruler tick spacing in px; a major tick every fifth
  const MAJOR_EVERY = 5;
  const DEGREES = ["0°", "45°", "90°"];

  // ---- bokeh sprites: one soft disc per colour, rendered once ----------------------------------------------------
  function sprite(r, g, b) {
    const size = 256;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const x = c.getContext("2d");
    const grad = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.85)`);
    grad.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.5)`);
    grad.addColorStop(0.9, `rgba(${r}, ${g}, ${b}, 0.7)`);   // the faint bright rim a real lens disc has
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    x.fillStyle = grad;
    x.fillRect(0, 0, size, size);
    return c;
  }
  const sprites = { amber: sprite(245, 158, 11), orange: sprite(255, 77, 0), cyan: sprite(34, 211, 238) };
  const colours = ["amber", "orange", "cyan", "orange", "amber", "cyan"];
  // three depth planes: far (big, soft, slow), mid, near (small, brighter, more parallax)
  const planes = [{ depth: 0.25, size: 230, alpha: 0.05 }, { depth: 0.6, size: 150, alpha: 0.07 }, { depth: 1, size: 90, alpha: 0.09 }];
  // Phones get half the orbs and a smaller buffer, so the page stays cool and smooth on a small GPU.
  const compact = () => innerWidth < 768;
  let orbs = [];
  let built = null;
  function buildOrbs() {
    let seed = 11;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    orbs = [];
    const each = compact() ? 3 : 6;
    planes.forEach((plane, p) => {
      for (let i = 0; i < each; i++) {
        orbs.push({ plane, colour: colours[(i + p) % colours.length], x: rand(), y: rand(), speed: 0.05 + rand() * 0.07, phase: rand() * Math.PI * 2, radius: plane.size * (0.7 + rand() * 0.6) });
      }
    });
    built = compact();
  }
  buildOrbs();

  let width = 0, height = 0, cursor = null;
  let light = { x: innerWidth * 0.6, y: innerHeight * 0.4 };    // the flashlight, lagging the pointer
  let frame = 0;
  
  function resize() {
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    width = innerWidth; height = innerHeight;
    if (built !== compact()) { buildOrbs(); SCALE = compact() ? 1 / 4 : 1 / 3; }
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    buffer.width = Math.max(1, Math.round(width * SCALE));
    buffer.height = Math.max(1, Math.round(height * SCALE));
    paint(performance.now());
  }

  // Bokeh is deliberately soft, so it is drawn into a buffer a third of the size and scaled up: a third of the pixels to fill
  // each frame, and the blur costs nothing.
  let SCALE = compact() ? 1 / 4 : 1 / 3;
  const buffer = document.createElement("canvas");
  const bctx = buffer.getContext("2d");

  function drawBokeh(t) {
    const g = bctx;
    g.clearRect(0, 0, buffer.width, buffer.height);
    g.globalCompositeOperation = "lighter";
    const pointer = cursor ? { x: (cursor.x / width - 0.5), y: (cursor.y / height - 0.5) } : { x: 0, y: 0 };
    const scrolled = reduced?.matches ? 0 : scrollY;
    for (const orb of orbs) {
      const { depth, alpha } = orb.plane;
      const drift = reduced?.matches ? 0 : t / 1000;
      const x = orb.x * width + Math.sin(drift * orb.speed * 6 + orb.phase) * 46 * depth - pointer.x * 60 * depth;
      const y = orb.y * height + Math.cos(drift * orb.speed * 5 + orb.phase) * 38 * depth - pointer.y * 48 * depth - scrolled * 0.06 * depth;
      const wrapped = ((y % (height + orb.radius * 2)) + height + orb.radius * 2) % (height + orb.radius * 2) - orb.radius;
      g.globalAlpha = alpha;
      g.drawImage(sprites[orb.colour], (x - orb.radius) * SCALE, (wrapped - orb.radius) * SCALE, orb.radius * 2 * SCALE, orb.radius * 2 * SCALE);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    ctx.drawImage(buffer, 0, 0, width, height);
  }

  // The flashlight: a warm cone of light, and the engraved blueprint it reveals.
  const cone = document.createElement("canvas");
  cone.width = cone.height = FIELD * 2;
  {
    const c = cone.getContext("2d");
    const g = c.createRadialGradient(FIELD, FIELD, 0, FIELD, FIELD, FIELD);
    g.addColorStop(0, "rgba(255, 190, 120, 0.12)");
    g.addColorStop(0.55, "rgba(255, 120, 40, 0.05)");
    g.addColorStop(1, "rgba(255, 77, 0, 0)");
    c.fillStyle = g;
    c.fillRect(0, 0, FIELD * 2, FIELD * 2);
  }

  function drawBlueprint() {
    if (!cursor) return;
    ctx.drawImage(cone, light.x - FIELD, light.y - FIELD, FIELD * 2, FIELD * 2);
    const x0 = Math.max(0, Math.floor((light.x - FIELD) / MINOR));
    const x1 = Math.ceil((light.x + FIELD) / MINOR);
    const y0 = Math.max(0, Math.floor((light.y - FIELD) / MINOR));
    const y1 = Math.ceil((light.y + FIELD) / MINOR);
    // ticks are batched into a few alpha bands so each band is a single stroke
    const BANDS = 6;
    const bands = Array.from({ length: BANDS }, () => new Path2D());
    const marks = [];
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const x = i * MINOR, y = j * MINOR;
        const d = Math.hypot(x - light.x, y - light.y);
        if (d > FIELD) continue;
        const band = Math.min(BANDS - 1, Math.floor((1 - d / FIELD) * BANDS));
        const major = i % MAJOR_EVERY === 0 && j % MAJOR_EVERY === 0;
        const path = bands[band];
        if (j % MAJOR_EVERY === 0) { path.moveTo(x, y); path.lineTo(x, y - (i % MAJOR_EVERY === 0 ? 10 : 5)); }     // ruler ticks along the horizontal lines
        if (i % MAJOR_EVERY === 0) { path.moveTo(x, y); path.lineTo(x - (j % MAJOR_EVERY === 0 ? 10 : 5), y); }     // and along the vertical ones
        if (major) { path.moveTo(x - 7, y); path.lineTo(x + 7, y); path.moveTo(x, y - 7); path.lineTo(x, y + 7); marks.push({ x, y, d, label: DEGREES[(i / MAJOR_EVERY + j / MAJOR_EVERY) % 3 | 0] ?? DEGREES[0] }); }
      }
    }
    ctx.lineWidth = 1;
    bands.forEach((path, index) => {
      ctx.strokeStyle = `rgba(255, 176, 110, ${0.1 + (index / (BANDS - 1)) * 0.5})`;
      ctx.stroke(path);
    });
    ctx.font = "500 10px 'JetBrains Mono', ui-monospace, monospace";
    for (const mark of marks) {
      ctx.fillStyle = `rgba(255, 190, 130, ${0.25 + (1 - mark.d / FIELD) * 0.6})`;
      ctx.fillText(mark.label, mark.x + 6, mark.y - 5);
    }
  }

  function paint(now) {
    ctx.clearRect(0, 0, width, height);
    light = { x: follow(light.x, cursor ? cursor.x : light.x, 0.14), y: follow(light.y, cursor ? cursor.y : light.y, 0.14) };
    drawBokeh(now);
    drawBlueprint();
  }

  function tick(now) {
    frame = 0;
    if (document.hidden) return;
    paint(now);
    frame = requestAnimationFrame(tick);
  }
  function start() {
    if (reduced?.matches || document.hidden || frame) return;
    canvas.dataset.running = "true";
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    canvas.dataset.running = "false";
  }

  addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else start(); });
  resize();

  if (reduced?.matches) {
    stop();                         // a single still frame: bokeh in place, no flashlight, no loop
  } else {
    if (fine?.matches) {
      addEventListener("pointermove", event => {
        if (event.pointerType === "touch") return;
        if (!cursor) light = { x: event.clientX, y: event.clientY };
        cursor = { x: event.clientX, y: event.clientY };
      }, { passive: true });
      document.documentElement.addEventListener("pointerleave", () => { cursor = null; });
    }
    reduced?.addEventListener?.("change", event => { if (event.matches) { cursor = null; stop(); paint(performance.now()); } else start(); });
    start();
  }
}
