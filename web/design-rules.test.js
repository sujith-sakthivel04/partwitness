// The design's hard rules, as tests. Amended for the Scanline theme (FRONTEND-THEME-PLAN.md section 11;
// docs/design-plan.md, "Scanline theme"). Every changed rule is listed there: old rule, new rule.
// Unchanged and still enforced: no blue, purple, teal or green; AA contrast; nothing loaded from
// outside; motion that switches off; tabular numerals on data; no emoji.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL(".", import.meta.url));
const read = file => readFileSync(join(web, file), "utf8");
const tokensCss = read("tokens.css");
const styleCss = read("style.css");
const css = `${tokensCss}\n${styleCss}`;
const htmlFiles = readdirSync(web).filter(file => file.endsWith(".html"));
const shippedJs = [...readdirSync(web), ...readdirSync(join(web, "outbox")).map(f => `outbox/${f}`), ...readdirSync(join(web, "privacy")).map(f => `privacy/${f}`)]
  .filter(file => file.endsWith(".js") && !file.endsWith(".test.js") && !file.endsWith("config.js"));
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, "");

export const tokens = Object.fromEntries([...tokensCss.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)].map(([, name, value]) => [name, value.toLowerCase()]));
const rgbaTokens = [...tokensCss.matchAll(/--([a-z0-9-]+):\s*(rgba?\([^)]*\))\s*;/gi)].map(([, name, value]) => ({ name, value }));

function toRgb(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map(c => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hslOfRgb([r, g, b]) {
  [r, g, b] = [r, g, b].map(v => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: s * 100, l: l * 100 };
}
export const hsl = hex => hslOfRgb(toRgb(hex));
const luminance = hex => toRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Flat list of { selector, body } for every rule, nested at-rules included.
const rules = [...strip(styleCss).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
const declarations = [...strip(styleCss).matchAll(/(?:^|[;{])\s*(?!--)([a-z-]+)\s*:\s*([^;}]+)/g)].map(([, property, value]) => ({ property, value: value.trim() }));

// ---------------------------------------------------------------------------------------------------------
describe("Scanline tokens (plan section 4)", () => {
  test("every token of the theme is defined, and the old palette is gone", () => {
    for (const name of ["bg", "surface-1", "surface-2", "surface-3", "text", "text-mute", "text-faint", "laser", "amber", "bone"]) {
      assert.ok(tokens[name], `--${name} is not defined as a hex colour in tokens.css`);
    }
    for (const name of ["line", "line-strong", "laser-soft"]) assert.ok(rgbaTokens.some(token => token.name === name), `--${name}`);
    for (const old of ["#e5e4e1", "#f3f2ef", "#161513", "#5c5b57", "#ffd60a", "#e44a00", "#6b1a22"]) assert.ok(!css.toLowerCase().includes(old), `old colour ${old} is still in the CSS`);
    assert.doesNotMatch(css, /--(concrete|paper|ink|steel|hl|orange|oxblood)\b/);
    for (const file of htmlFiles) assert.doesNotMatch(read(file), /#(e5e4e1|f3f2ef|161513|5c5b57|ffd60a|e44a00|6b1a22)/i, file);
  });
});

describe("colour rules", () => {
  const literals = text => [
    ...[...text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b(?![\w-])/gi)].map(([, hex]) => toRgb(hex)),
    ...[...text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)].map(([, r, g, b]) => [Number(r), Number(g), Number(b)]),
  ];

  test("no colour literal in any CSS, HTML or inline style has a hue from 75 to 290 degrees above 12 percent saturation (no blue, purple, teal or green)", () => {
    for (const [label, text] of [["tokens.css", strip(tokensCss)], ["style.css", strip(styleCss)], ...htmlFiles.map(file => [file, read(file)])]) {
      for (const rgb of literals(text)) {
        const { h, s } = hslOfRgb(rgb);
        assert.ok(!(h >= 75 && h <= 290 && s > 12), `${label}: rgb(${rgb}) has hue ${h.toFixed(0)} and saturation ${s.toFixed(0)}`);
      }
    }
  });

  test("the theme's own tokens sit in the warm families: bone, amber and red, with no cool cast", () => {
    for (const [name, value] of Object.entries(tokens)) {
      const { h } = hslOfRgb(toRgb(value));
      assert.ok(h < 75 || h > 290, `--${name} ${value} has hue ${h.toFixed(0)}`);
    }
  });

  test("no colour literal outside tokens.css: style.css and the HTML use var(--...) only", () => {
    const named = "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(" ");
    for (const { property, value } of declarations.filter(d => /color|background|border|outline|shadow|fill|stroke|filter|mask/.test(d.property))) {
      const bare = value.replace(/var\([^)]*\)/g, "").replace(/url\([^)]*\)/g, "");
      assert.doesNotMatch(bare, /#[0-9a-f]{3,8}\b/i, `${property}: ${value}`);
      assert.doesNotMatch(bare, /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color-mix)\(/i, `${property}: ${value}`);
      for (const word of bare.toLowerCase().split(/[^a-z-]+/)) assert.ok(!named.includes(word), `${property} uses the colour name "${word}": ${value}`);
    }
    for (const file of htmlFiles) {
      const html = read(file);
      for (const [, style] of html.matchAll(/\sstyle="([^"]*)"/gi)) assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, `${file}: inline style ${style}`);
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${file}: inline event handler`);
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
    assert.match(strip(styleCss), /@supports \(backdrop-filter: blur\(12px\)\)\s*\{[^}]*\.landing \.rail/);
    assert.match(strip(styleCss), /@supports \(backdrop-filter: blur\(12px\)\)\s*\{[^}]*\.scrim/);
    assert.doesNotMatch(strip(styleCss), /drop-shadow\(/);
  });

  test("shadows are only lit edges, readout wells and the laser glow: no drop-shadow stacks", () => {
    for (const { property, value } of declarations.filter(d => /(^|-)shadow$/.test(d.property))) {
      assert.ok(value === "none" || /^inset\b/.test(value) || /var\(--(lit|well|glow|laser)/.test(value), `${property}: ${value}`);
    }
    for (const name of ["lit", "well"]) assert.match(tokensCss, new RegExp(`--${name}:\\s*inset`));
  });

  test("capitals only on small mono instrument labels and stamps, tracked", () => {
    for (const { selector, body } of rules.filter(r => /text-transform:\s*uppercase/.test(r.body))) {
      assert.ok([".stamp-mark", ".sc-stamp"].includes(selector), `uppercase on ${selector}`);
      assert.match(body, /var\(--mono\)/, selector);
      assert.match(body, /letter-spacing/, selector);
      const size = Number((body.match(/font:[^;]*?([\d.]+)rem/) ?? [])[1]);
      assert.ok(size >= 0.6875, `${selector} is ${size}rem`);
    }
  });

  test("the ambiguous pill is a bone outline with a laser split glyph, so a dense table does not fill with laser outlines", () => {
    const pill = rules.find(rule => rule.selector === ".pill-attention");
    assert.match(pill.body, /border-color:\s*var\(--bone\)/);
    const glyph = rules.find(rule => rule.selector === ".pill-attention::before");
    assert.match(glyph.body, /content:\s*"\/"/);
    assert.match(glyph.body, /color:\s*var\(--laser\)/);
  });

  test("text from documents is isolated in table cells, the drawer title and the ledger, so a reordering character cannot spread", () => {
    const isolate = rules.find(rule => /unicode-bidi:\s*isolate/.test(rule.body));
    for (const selector of ["table.rows td", ".drawer-title", ".ledger li", ".data"]) assert.ok(isolate.selector.includes(selector), selector);
  });

  test("the faint text colour is decorative only: it is never a text colour", () => {
    assert.doesNotMatch(strip(styleCss), /(^|[;{\s])color:\s*var\(--text-faint\)/);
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

describe("contrast", () => {
  for (const [fg, bg, need, what] of PAIRS) {
    test(`${fg} on ${bg} reaches ${need}:1 (${what})`, () => {
      const ratio = contrast(tokens[fg], tokens[bg]);
      assert.ok(ratio >= need, `${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} is ${ratio.toFixed(2)}:1, needs ${need}:1`);
    });
  }

  test("the faint text colour fails AA on purpose: that is why it is decorative only", () => {
    assert.ok(contrast(tokens["text-faint"], tokens.bg) < 4.5);
  });
});

describe("nothing is loaded from outside", () => {
  test("no external URL in any HTML or CSS, and no @import or CDN font", () => {
    const external = /\bhttps?:\/\/(?!127\.0\.0\.1|localhost)[^\s"')]+/i;
    for (const file of htmlFiles) {
      const text = read(file).replace(/<a\b[^>]*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
      assert.doesNotMatch(text, external, file);
    }
    const stripped = strip(css);
    assert.doesNotMatch(stripped, external);
    assert.doesNotMatch(stripped, /@import/i);
    assert.doesNotMatch(stripped, /url\(\s*['"]?(https?:)?\/\//i);
  });

  test("no external URL in our own shipped JavaScript (loopback emulator addresses are not external)", () => {
    const external = /\bhttps?:\/\/(?!127\.0\.0\.1|localhost)[^\s"'`)]+/i;
    for (const file of shippedJs) {
      const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(code, external, file);
    }
  });

  test("three self-hosted OFL families, every font a local woff2 with its licence beside it, 150 KB in all", () => {
    const urls = [...tokensCss.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1]);
    assert.equal(urls.length, 4);
    let total = 0;
    for (const url of urls) {
      assert.ok(url.startsWith("/fonts/") && url.endsWith(".woff2"), url);
      total += readFileSync(join(web, "public", url)).length;
    }
    assert.ok(total <= 150 * 1024, `fonts weigh ${total} bytes`);
    assert.deepEqual([...tokensCss.matchAll(/font-family:\s*"([^"]+)"/g)].map(m => m[1]).sort(), ["Geist", "Geist Mono", "Instrument Serif", "Instrument Serif"]);
    const files = readdirSync(join(web, "public", "fonts"));
    assert.deepEqual(files.filter(f => f.endsWith(".woff2")).length, 4, "no stray font file");
    for (const family of ["instrument-serif", "geist", "geist-mono"]) {
      assert.ok(files.includes(`OFL-${family}.txt`), `${family} has no licence file`);
      assert.match(read(`public/fonts/OFL-${family}.txt`), /SIL OPEN FONT LICENSE/);
    }
    for (const file of htmlFiles) {
      for (const [, href] of read(file).matchAll(/<link[^>]+rel="preload"[^>]+href="([^"]+)"/g)) assert.ok(href.startsWith("/fonts/"), `${file}: preload ${href}`);
      assert.match(read(file), /href="\/tokens\.css"/, `${file} does not load the tokens`);
    }
  });

  test("the sans, serif and mono roles are set from the tokens", () => {
    assert.match(tokensCss, /--sans:\s*"Geist"/);
    assert.match(tokensCss, /--serif:\s*"Instrument Serif"/);
    assert.match(tokensCss, /--mono:\s*"Geist Mono"/);
  });
});

describe("motion", () => {
  const block = (() => {
    const start = styleCss.indexOf("@media (prefers-reduced-motion: reduce)");
    if (start < 0) return "";
    let depth = 0;
    for (let i = styleCss.indexOf("{", start); i < styleCss.length; i++) {
      if (styleCss[i] === "{") depth++;
      if (styleCss[i] === "}" && --depth === 0) return styleCss.slice(start, i + 1);
    }
    return "";
  })();

  test("prefers-reduced-motion has a block that turns off every animation and transition", () => {
    assert.ok(block, "no reduced-motion block");
    assert.match(block, /\*,\s*\*::before,\s*\*::after/);
    assert.match(block, /animation:\s*none\s*!important/);
    assert.match(block, /transition:\s*none\s*!important/);
  });

  test("every keyframe animation lives outside the reduced-motion rule, so that rule alone switches them all off", () => {
    const outside = styleCss.replace(block, "");
    for (const [, name] of styleCss.matchAll(/@keyframes\s+([\w-]+)/g)) {
      assert.match(outside, new RegExp(`animation:[^;]*\\b${name}\\b`), `${name} is never used`);
    }
    assert.doesNotMatch(block, /@keyframes/);
  });

  test("only transform and opacity move: no keyframe or transition touches width, height, top or left", () => {
    for (const [, name, body] of strip(styleCss).matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
      assert.doesNotMatch(body, /\b(width|height|top|left|right|bottom|margin|padding|inset)\s*:/, `keyframes ${name}`);
    }
    for (const { property, value } of declarations.filter(d => d.property === "transition" || d.property === "transition-property")) {
      assert.doesNotMatch(value, /\b(width|height|top|left|right|bottom|margin|padding|all)\b/, `${property}: ${value}`);
    }
  });

  test("UI transitions run 120 to 180 ms; the one longer motion is the hero sweep, at most 0.9 s", () => {
    assert.match(tokensCss, /--t-ui:\s*160ms/);
    const sweep = styleCss.match(/\.plate\[data-play="true"\] \.scan \{ animation: scan-sweep ([\d.]+)s/);
    assert.ok(sweep && Number(sweep[1]) <= 0.9, "the sweep is longer than 0.9 s");
    assert.doesNotMatch(styleCss, /animation:[^;]*\binfinite\b/, "nothing loops");
  });
});

describe("unchanged rules that still hold", () => {
  test("data uses tabular numerals", () => {
    assert.match(styleCss, /\.count, \.kpi dd, \.ledger[^{]*\{ font-variant-numeric: tabular-nums; \}/);
  });
  test("no emoji in the pages or the styles", () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const file of htmlFiles) assert.doesNotMatch(read(file), emoji, file);
    assert.doesNotMatch(css, emoji);
  });
});
