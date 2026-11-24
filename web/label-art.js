// Draws the three illustrated workbench labels (everything except the real B/8 fixture) on a canvas, in the same layout
// as the real sample label so the hotspot and the macro window land on the disputed character. Each carries its own wear:
// stamp wear over the 0, a laser-etch fade over the top of the 1, a worn silkscreen top bar on the 5. These are drawings,
// not photographs, and the page labels them "Illustration". Browser only (needs a canvas).
const W = 880, H = 400;
const INK = "#1a1813", PAPER = "#e9e9dd";
const FONT = "700 54px Arial, Helvetica, sans-serif";

// seeded so every load of a specimen is the same picture
function rng(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

const WEAR = {
  // a ring of rubbed-off ink with a smudge across it: the 0 reads as an O
  "0O": (g, box, rand) => {
    g.save();
    g.strokeStyle = "rgba(233,233,221,0.88)"; g.lineWidth = 7;
    g.beginPath(); g.ellipse(box.cx, box.cy, 21, 27, 0, Math.PI * 0.15, Math.PI * 1.6); g.stroke();
    g.fillStyle = "rgba(26,24,19,0.22)";
    g.beginPath(); g.ellipse(box.cx + 3, box.cy + 2, 19, 25, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(233,233,221,0.8)";
    for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(box.cx + (rand() - 0.5) * 44, box.cy + (rand() - 0.5) * 56, 1 + rand() * 1.8, 0, 7); g.fill(); }
    g.restore();
  },
  // the etch fades from the top: the serif and the upper stem go pale
  "1I": (g, box, rand) => {
    g.save();
    const fade = g.createLinearGradient(0, box.top - 4, 0, box.top + box.h * 0.62);
    fade.addColorStop(0, "rgba(233,233,221,0.97)"); fade.addColorStop(1, "rgba(233,233,221,0)");
    g.fillStyle = fade; g.fillRect(box.cx - 22, box.top - 4, 44, box.h * 0.66);
    g.strokeStyle = "rgba(26,24,19,0.07)"; g.lineWidth = 1;
    for (let y = box.top; y < box.top + box.h; y += 4) { g.beginPath(); g.moveTo(box.cx - 22, y); g.lineTo(box.cx + 22, y); g.stroke(); }
    g.restore();
    void rand;
  },
  // the silkscreen has worn off the top bar and its corner: the 5 rounds toward an S
  "5S": (g, box, rand) => {
    g.save();
    g.fillStyle = "rgba(233,233,221,0.93)";
    g.beginPath(); g.moveTo(box.cx - 2, box.top - 3); g.lineTo(box.cx + 24, box.top - 3); g.lineTo(box.cx + 24, box.top + 14); g.lineTo(box.cx + 6, box.top + 12); g.closePath(); g.fill();
    for (let i = 0; i < 34; i++) { g.beginPath(); g.arc(box.cx + (rand() - 0.5) * 40, box.top + rand() * box.h * 0.5, 0.8 + rand() * 1.6, 0, 7); g.fill(); }
    g.restore();
  },
};

// Returns { url, focus: { x, y } } where focus is the centre of the disputed character in label pixels.
export function drawLabel(spec) {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  const rand = rng(spec.id.charCodeAt(0) * 131 + spec.id.charCodeAt(1));

  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  g.strokeStyle = "#2b2b26"; g.lineWidth = 4;
  g.beginPath(); g.roundRect(10, 10, W - 20, H - 20, 14); g.stroke();

  g.font = FONT; g.fillStyle = INK; g.textBaseline = "alphabetic";
  g.fillText(spec.make, 48, 78);
  g.fillText("P/N:", 48, 168); g.fillText(spec.part, 192, 168);
  g.fillText(`${spec.field}:`, 48, 256); g.fillText(spec.value, 214, 256);
  g.fillText("S/N:", 48, 342); g.fillText(spec.serial, 192, 342);

  // where the disputed character sits
  const disputedAt = 214 + g.measureText(spec.value.slice(0, spec.at)).width;
  const glyphW = g.measureText(spec.value[spec.at]).width;
  const box = { cx: disputedAt + glyphW / 2, top: 256 - 39, h: 39, cy: 256 - 19.5 };
  WEAR[spec.id]?.(g, box, rand);

  // the same kind of fine scratches the real label has, kept clear of the disputed character
  g.strokeStyle = "rgba(120,120,105,0.55)"; g.lineWidth = 1.2;
  for (const [x1, y1, x2, y2] of [[90, 174, 196, 166], [668, 110, 794, 98]]) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
  return { url: canvas.toDataURL("image/png"), focus: { x: Math.round(box.cx), y: 236 } };
}
