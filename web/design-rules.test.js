// The design's hard rules, as tests. Two design systems live in the app:
//   - the Scanline theme (tokens.css + style.css + booth.css) on the capture and review pages, and
//   - the "metrology lab" system (home.css, Tailwind) on the landing page, which replaced the old colour bans.
// Colour bans (no blue, purple, teal or green; warm-only tokens) were retired for the landing page by the owner's redesign
// brief, so they are no longer tested. Still enforced everywhere: AA contrast, nothing loaded from outside, self-hosted fonts
// with licences, motion that switches off, only transform and opacity moving, tabular numerals on data, no emoji.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL(".", import.meta.url));
const read = file => readFileSync(join(web, file), "utf8");
const tokensCss = read("tokens.css");
const styleCss = read("style.css");
const homeCss = read("home.css");
const css = `${tokensCss}\n${styleCss}\n${homeCss}`;
const htmlFiles = readdirSync(web).filter(file => file.endsWith(".html"));
const shippedJs = [...readdirSync(web), ...readdirSync(join(web, "outbox")).map(f => `outbox/${f}`), ...readdirSync(join(web, "privacy")).map(f => `privacy/${f}`)]
  .filter(file => file.endsWith(".js") && !file.endsWith(".test.js") && !file.endsWith("config.js"));
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, "");

const hexTokens = (text, prefix) => Object.fromEntries([...text.matchAll(new RegExp(`--${prefix}([a-z0-9-]+):\\s*(#[0-9a-f]{3,8})\\s*;`, "gi"))].map(([, name, value]) => [name, value.toLowerCase()]));
export const tokens = hexTokens(tokensCss, "");
const lab = hexTokens(strip(homeCss), "color-");

function toRgb(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map(c => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const luminance = hex => toRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Flat list of { selector, body } for every rule, nested at-rules included.
const rulesOf = text => [...strip(text).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
const rules = rulesOf(styleCss);
const declarations = [...strip(styleCss).matchAll(/(?:^|[;{])\s*(?!--)([a-z-]+)\s*:\s*([^;}]+)/g)].map(([, property, value]) => ({ property, value: value.trim() }));

// ---------------------------------------------------------------------------------------------------------
describe("Scanline tokens (capture and review pages)", () => {
  test("every token of the theme is defined", () => {
    for (const name of ["bg", "surface-1", "surface-2", "surface-3", "text", "text-mute", "text-faint", "laser", "amber", "bone"]) {
      assert.ok(tokens[name], `--${name} is not defined as a hex colour in tokens.css`);
    }
  });

  test("no colour literal outside tokens.css: style.css uses var(--...) only", () => {
    for (const { property, value } of declarations.filter(d => /color|background|border|outline|shadow|fill|stroke|filter|mask/.test(d.property))) {
      const bare = value.replace(/var\([^)]*\)/g, "").replace(/url\([^)]*\)/g, "");
      assert.doesNotMatch(bare, /#[0-9a-f]{3,8}\b/i, `${property}: ${value}`);
      assert.doesNotMatch(bare, /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color-mix)\(/i, `${property}: ${value}`);
    }
  });

  test("gradients are only for the laser (the scan glow, hatched tape) or a mask; none is decorative", () => {
    for (const { property, value } of declarations.filter(d => /gradient\(/.test(d.value))) {
      assert.ok(/mask/.test(property) || /var\(--laser/.test(value), `${property}: ${value}`);
    }
  });

  test("blur and glass only on the floating nav pill, the drawer scrim and the sticky action bar; 12px at most; with a solid fallback", () => {
    const allowed = [".landing .rail", ".scrim", ".actionbar"];
    for (const { selector, body } of rules.filter(r => /backdrop-filter|filter:[^;]*blur/.test(r.body))) {
      assert.ok(allowed.includes(selector), `blur on ${selector}`);
      for (const [, px] of body.matchAll(/blur\(\s*([\d.]+)px/g)) assert.ok(Number(px) <= 12, `${selector} blurs ${px}px`);
    }
    assert.match(strip(styleCss), /@supports \(backdrop-filter: blur\(12px\)\)\s*\{[^}]*\.scrim/);
    assert.doesNotMatch(strip(styleCss), /drop-shadow\(/);
  });

  test("shadows are only lit edges, readout wells and the laser glow: no drop-shadow stacks", () => {
    for (const { property, value } of declarations.filter(d => /(^|-)shadow$/.test(d.property))) {
      assert.ok(value === "none" || /^inset\b/.test(value) || /var\(--(lit|well|glow|laser)/.test(value), `${property}: ${value}`);
    }
  });

  test("capitals only on small mono instrument labels and stamps, tracked", () => {
    for (const { selector, body } of rules.filter(r => /text-transform:\s*uppercase/.test(r.body))) {
      assert.ok([".stamp-mark", ".sc-stamp"].includes(selector), `uppercase on ${selector}`);
      assert.match(body, /var\(--mono\)/, selector);
      assert.match(body, /letter-spacing/, selector);
    }
  });

  test("the faint text colour is decorative only: it is never a text colour", () => {
    assert.doesNotMatch(strip(styleCss), /(^|[;{\s])color:\s*var\(--text-faint\)/);
  });
});

describe("the landing page's design system (home.css, Tailwind)", () => {
  test("the palette is defined as theme tokens: obsidian canvas, graphite panels, ivory stage, safety orange, emerald, amber", () => {
    assert.deepEqual(
      ["obsidian", "graphite", "ivory", "ink", "safety", "verified", "flag", "muted"].map(name => lab[name]),
      ["#09090b", "#121215", "#f5f2eb", "#1a1813", "#ff4d00", "#10b981", "#f59e0b", "#8b8b95"],
    );
  });

  test("the landing, capture and review pages load Tailwind through home.css, and no other page does", () => {
    assert.match(homeCss, /@import "tailwindcss"/);
    for (const file of htmlFiles) {
      const loads = /href="\/home\.css"/.test(read(file));
      assert.equal(loads, ["index.html", "capture.html", "review.html"].includes(file), `${file} ${loads ? "loads" : "does not load"} home.css`);
    }
    for (const other of [tokensCss, styleCss, read("booth.css")]) assert.doesNotMatch(other, /@import "tailwindcss"/);
  });

  test("every id that landing.js and inspect-ui.js look up is present in index.html", () => {
    const html = read("index.html");
    const wanted = new Set([...read("landing.js").matchAll(/byId\("([^"]+)"\)/g)].map(m => m[1]));
    for (const [, id] of read("inspect-ui.js").matchAll(/\$\("#([\w-]+)"\)/g)) wanted.add(id);
    for (const id of ["app-nav", "sample-workbench", "scene-status"]) wanted.add(id);
    for (const id of wanted) assert.match(html, new RegExp(`id="${id}"`), `index.html has no #${id}`);
    for (const selector of ["data-beat-button=\"original\"", "data-beat-button=\"inspect\"", "data-beat-button=\"compare\"", "sample-choices", "sample-photo", "sample-original", "stepper"]) {
      assert.ok(html.includes(selector), `index.html has no ${selector}`);
    }
  });
});

// Every text-on-background pair the tokens define, with the ratio each must reach.
export const PAIRS = [
  ["text", "bg", 4.5, "body text on the page"],
  ["text", "surface-1", 4.5, "text on panels and the table"],
  ["text", "surface-2", 4.5, "text in readout wells and inputs"],
  ["text", "surface-3", 4.5, "text on hover and selected rows"],
  ["text-mute", "bg", 4.5, "secondary text on the page"],
  ["text-mute", "surface-1", 4.5, "secondary text on panels"],
  ["text-mute", "surface-2", 4.5, "secondary text in wells"],
  ["text-mute", "surface-3", 4.5, "secondary text on hover"],
  ["laser", "bg", 4.5, "laser text and alerts on the page"],
  ["laser", "surface-1", 4.5, "laser on panels"],
  ["laser", "surface-2", 4.5, "laser in wells (stamp, underline)"],
  ["laser", "surface-3", 4.5, "laser on hover"],
  ["bg", "laser", 4.5, "dark text on a laser fill (rejected pill)"],
  ["bg", "bone", 4.5, "dark text on bone (primary buttons, matched pill)"],
  ["amber", "bg", 4.5, "needs-review marker on the page"],
  ["amber", "surface-2", 4.5, "needs-review marker in wells"],
  ["laser", "surface-1", 3, "the focus ring against panels (UI component, 3:1)"],
  ["text-mute", "bg", 3, "hairline controls (UI component, 3:1)"],
];

// The landing page's pairs. #f4f4f5 and #a1a1aa are Tailwind's zinc-100 and zinc-400, the two text shades the page uses.
const ZINC_100 = "#f4f4f5";
const ZINC_400 = "#a1a1aa";
const LAB_PAIRS = [
  [ZINC_100, "obsidian", 4.5, "headlines and body on the canvas"],
  [ZINC_100, "graphite", 4.5, "text on instrument panels"],
  [ZINC_400, "obsidian", 4.5, "subtitle and secondary text on the canvas"],
  [ZINC_400, "graphite", 4.5, "secondary text on panels"],
  ["muted", "obsidian", 4.5, "mono labels, hints and the footer on the canvas"],
  ["muted", "graphite", 4.5, "mono labels and hints on panels"],
  ["safety", "obsidian", 4.5, "the eyebrow tag in safety orange"],
  ["safety", "graphite", 4.5, "orange index numerals on panels"],
  ["obsidian", "safety", 4.5, "button text on the safety-orange fill"],
  ["ink", "ivory", 4.5, "label text on the evidence stage"],
  ["flag", "graphite", 4.5, "amber ambiguity flags on panels"],
  ["verified", "graphite", 3, "emerald verified marks on panels (UI component, 3:1)"],
  ["safety", "graphite", 3, "the focus ring and crosshairs against panels (3:1)"],
];

describe("contrast", () => {
  for (const [fg, bg, need, what] of PAIRS) {
    test(`${fg} on ${bg} reaches ${need}:1 (${what})`, () => {
      const ratio = contrast(tokens[fg], tokens[bg]);
      assert.ok(ratio >= need, `${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} is ${ratio.toFixed(2)}:1, needs ${need}:1`);
    });
  }

  for (const [fg, bg, need, what] of LAB_PAIRS) {
    test(`landing: ${fg} on ${bg} reaches ${need}:1 (${what})`, () => {
      const fgHex = fg.startsWith("#") ? fg : lab[fg];
      const ratio = contrast(fgHex, lab[bg]);
      assert.ok(ratio >= need, `${fg} ${fgHex} on ${bg} ${lab[bg]} is ${ratio.toFixed(2)}:1, needs ${need}:1`);
    });
  }

  test("the faint text colour fails AA on purpose: that is why it is decorative only", () => {
    assert.ok(contrast(tokens["text-faint"], tokens.bg) < 4.5);
  });
});

describe("nothing is loaded from outside", () => {
  test("no external URL in any HTML or CSS, and no @import url or CDN font", () => {
    const external = /\bhttps?:\/\/(?!127\.0\.0\.1|localhost|www\.w3\.org\/2000\/svg)[^\s"')]+/i;
    for (const file of htmlFiles) {
      const text = read(file).replace(/<a\b[^>]*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
      assert.doesNotMatch(text, external, file);
      assert.doesNotMatch(text, /fonts\.googleapis|fonts\.gstatic/i, file);
    }
    const stripped = strip(css);
    assert.doesNotMatch(stripped, external);
    assert.doesNotMatch(stripped, /@import\s+url\(/i);
    assert.doesNotMatch(stripped, /url\(\s*['"]?(https?:)?\/\//i);
  });

  test("no external URL in our own shipped JavaScript (loopback emulator addresses are not external)", () => {
    const external = /\bhttps?:\/\/(?!127\.0\.0\.1|localhost)[^\s"'`)]+/i;
    for (const file of shippedJs) {
      const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(code, external, file);
    }
  });

  const fontFiles = text => [...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1]).filter(url => url.endsWith(".woff2"));
  const weigh = urls => urls.reduce((sum, url) => sum + readFileSync(join(web, "public", url)).length, 0);

  test("every font is a self-hosted local woff2 with its OFL licence beside it; each stylesheet stays within 150 KB", () => {
    const scanline = fontFiles(tokensCss);
    const lab3 = fontFiles(homeCss);
    assert.equal(scanline.length, 4);
    assert.equal(lab3.length, 3);
    for (const url of [...scanline, ...lab3]) assert.ok(url.startsWith("/fonts/") && url.endsWith(".woff2"), url);
    assert.ok(weigh(scanline) <= 150 * 1024, `Scanline fonts weigh ${weigh(scanline)} bytes`);
    assert.ok(weigh(lab3) <= 150 * 1024, `landing fonts weigh ${weigh(lab3)} bytes`);
    assert.deepEqual([...tokensCss.matchAll(/font-family:\s*"([^"]+)"/g)].map(m => m[1]).sort(), ["Geist", "Geist Mono", "Instrument Serif", "Instrument Serif"]);
    assert.deepEqual([...homeCss.matchAll(/@font-face\s*\{\s*font-family:\s*"([^"]+)"/g)].map(m => m[1]).sort(), ["Inter", "JetBrains Mono", "Space Grotesk"]);
    const files = readdirSync(join(web, "public", "fonts"));
    assert.equal(files.filter(f => f.endsWith(".woff2")).length, 7, "no stray font file");
    for (const family of ["instrument-serif", "geist", "geist-mono", "space-grotesk", "inter", "jetbrains-mono"]) {
      assert.ok(files.includes(`OFL-${family}.txt`), `${family} has no licence file`);
      assert.match(read(`public/fonts/OFL-${family}.txt`), /SIL OPEN FONT LICENSE/);
    }
    for (const file of htmlFiles) {
      for (const [, href] of read(file).matchAll(/<link[^>]+rel="preload"[^>]+href="([^"]+)"/g)) assert.ok(href.startsWith("/fonts/"), `${file}: preload ${href}`);
      assert.match(read(file), /href="\/(tokens|home)\.css"/, `${file} loads neither the tokens nor the landing styles`);
    }
  });

  test("the font roles are set from the theme tokens", () => {
    assert.match(tokensCss, /--sans:\s*"Geist"/);
    assert.match(tokensCss, /--serif:\s*"Instrument Serif"/);
    assert.match(tokensCss, /--mono:\s*"Geist Mono"/);
    assert.match(homeCss, /--font-display:\s*"Space Grotesk"/);
    assert.match(homeCss, /--font-sans:\s*"Inter"/);
    assert.match(homeCss, /--font-mono:\s*"JetBrains Mono"/);
  });
});

describe("motion", () => {
  const blockOf = text => {
    const start = text.indexOf("@media (prefers-reduced-motion: reduce)");
    if (start < 0) return "";
    let depth = 0;
    for (let i = text.indexOf("{", start); i < text.length; i++) {
      if (text[i] === "{") depth++;
      if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    return "";
  };

  for (const [name, text] of [["style.css", styleCss], ["home.css", homeCss]]) {
    const block = blockOf(text);
    test(`${name}: prefers-reduced-motion has a block that turns off every animation and transition`, () => {
      assert.ok(block, "no reduced-motion block");
      assert.match(block, /\*,\s*\*::before,\s*\*::after/);
      assert.match(block, /animation:\s*none\s*!important/);
      assert.match(block, /transition:\s*none\s*!important/);
    });

    test(`${name}: every keyframe animation lives outside the reduced-motion rule, so that rule alone switches them all off`, () => {
      const outside = text.replace(block, "");
      for (const [, keyframe] of text.matchAll(/@keyframes\s+([\w-]+)/g)) {
        assert.match(outside, new RegExp(`animation:[^;]*\\b${keyframe}\\b`), `${keyframe} is never used`);
      }
      assert.doesNotMatch(block, /@keyframes/);
    });

    test(`${name}: no keyframe or transition touches width, height, top or left, and nothing loops`, () => {
      for (const [, keyframe, body] of strip(text).matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
        assert.doesNotMatch(body, /\b(width|height|top|left|right|bottom|margin|padding|inset)\s*:/, `keyframes ${keyframe}`);
      }
      for (const [, value] of strip(text).matchAll(/(?:^|[;{\s])transition(?:-property)?\s*:\s*([^;}]+)/g)) {
        assert.doesNotMatch(value, /\b(width|height|top|left|right|bottom|margin|padding|all)\b/, `transition: ${value}`);
      }
      assert.doesNotMatch(strip(text), /animation:[^;]*\binfinite\b/);
    });
  }

  test("UI transitions on the landing page run 120 to 200 ms", () => {
    for (const [, value] of strip(homeCss).matchAll(/transition\s*:\s*([^;}]+)/g)) {
      for (const [, amount, unit] of value.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
        const ms = unit === "s" ? Number(amount) * 1000 : Number(amount);
        assert.ok(ms >= 120 && ms <= 200, `transition ${value} has ${ms} ms`);
      }
    }
  });

  test("the Scanline hero sweep is at most 0.9 s, once", () => {
    const sweep = styleCss.match(/\.plate\[data-play="true"\] \.scan \{ animation: scan-sweep ([\d.]+)s/);
    assert.ok(sweep && Number(sweep[1]) <= 0.9, "the sweep is longer than 0.9 s");
  });
});

describe("unchanged rules that still hold", () => {
  test("data uses tabular numerals", () => {
    assert.match(styleCss, /\.count, \.kpi dd, \.ledger[^{]*\{ font-variant-numeric: tabular-nums; \}/);
    assert.match(homeCss, /font-variant-numeric: tabular-nums/);
  });

  test("no emoji in the pages or the styles, and no inline event handlers or inline styles", () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const file of htmlFiles) {
      assert.doesNotMatch(read(file), emoji, file);
      assert.doesNotMatch(read(file), /\son[a-z]+\s*=/i, `${file}: inline event handler`);
      assert.doesNotMatch(read(file), /\sstyle="/i, `${file}: inline style`);
    }
    assert.doesNotMatch(css, emoji);
  });
});
