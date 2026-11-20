// The design's hard rules, as tests: no blue, purple, teal or green; contrast that passes AA;
// nothing loaded from outside; motion that switches off. See docs/design-plan.md.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL(".", import.meta.url));
const read = file => readFileSync(join(web, file), "utf8");
const css = read("style.css");
const htmlFiles = readdirSync(web).filter(file => file.endsWith(".html"));
const shippedJs = [...readdirSync(web), ...readdirSync(join(web, "outbox")).map(f => `outbox/${f}`), ...readdirSync(join(web, "privacy")).map(f => `privacy/${f}`)]
  .filter(file => file.endsWith(".js") && !file.endsWith(".test.js") && !file.endsWith("config.js"));

export const tokens = Object.fromEntries([...css.matchAll(/--([a-z]+):\s*(#[0-9a-f]{3,8})\s*;/gi)].map(([, name, value]) => [name, value.toLowerCase()]));

function toRgb(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map(c => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function hsl(hex) {
  const [r, g, b] = toRgb(hex).map(v => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: s * 100, l: l * 100 };
}
const luminance = hex => toRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Every text-on-background pair the tokens define, with the ratio each must reach.
export const PAIRS = [
  ["ink", "concrete", 4.5, "body text on the page"],
  ["ink", "paper", 4.5, "text in fields and on paper"],
  ["steel", "concrete", 4.5, "secondary text on the page"],
  ["steel", "paper", 4.5, "secondary text on paper"],
  ["ink", "hl", 4.5, "text on the highlighter"],
  ["ink", "orange", 4.5, "text on safety orange (ambiguity)"],
  ["paper", "oxblood", 4.5, "text on the oxblood stamp"],
  ["concrete", "oxblood", 4.5, "text on oxblood"],
  ["oxblood", "concrete", 4.5, "oxblood text on the page (errors)"],
  ["oxblood", "paper", 4.5, "oxblood text on paper"],
  ["concrete", "ink", 4.5, "text on the rail and on plates"],
  ["hl", "ink", 3, "the highlighter on ink: focus ring, active link"],
  ["ink", "concrete", 3, "ink borders and rules on the page"],
  ["steel", "concrete", 3, "steel rules on the page"],
  ["hl", "concrete", 1, "highlighter beside the page (decoration only, never text)"],
];

describe("colour rules", () => {
  test("the palette tokens are all defined", () => {
    assert.deepEqual(Object.keys(tokens).sort(), ["concrete", "hl", "ink", "oxblood", "orange", "paper", "steel"].sort());
  });

  test("no literal colour in CSS, HTML or inline styles has a hue from 75 to 290 degrees above 12 percent saturation", () => {
    const sources = [["style.css", css], ...htmlFiles.map(file => [file, read(file)])];
    let checked = 0;
    for (const [file, text] of sources) {
      for (const [hex] of text.matchAll(/#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
        const { h, s } = hsl(hex.length === 9 ? hex.slice(0, 7) : hex);
        assert.ok(!(h >= 75 && h <= 290 && s > 12), `${file}: ${hex} has hue ${h.toFixed(0)} at ${s.toFixed(0)}% saturation (green, teal, blue or purple)`);
        checked++;
      }
    }
    assert.ok(checked >= 7);
  });

  test("the palette itself: neutrals stay below 12 percent saturation or sit in the yellow, orange and red families", () => {
    for (const [name, hex] of Object.entries(tokens)) {
      const { h, s } = hsl(hex);
      assert.ok(s <= 12 || h < 75 || h > 290, `${name} ${hex}: hue ${h.toFixed(0)}, saturation ${s.toFixed(0)}`);
    }
  });

  test("only palette colours are used: no rgb(), hsl(), color-mix(), named colours or gradient washes of other colours", () => {
    assert.doesNotMatch(css, /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(/i);
    const named = "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(" ");
    const declarations = [...css.matchAll(/(?:^|[;{])\s*(?!--)([a-z-]+)\s*:\s*([^;}]+)/g)].filter(([, property]) => /color|background|border|outline|shadow|fill|stroke/.test(property));
    for (const [, property, value] of declarations) {
      for (const word of value.toLowerCase().replace(/var([^)]*)/g, "").match(/[a-z]+/g) ?? []) {
        assert.ok(!named.includes(word), `${property}: ${value.trim()} uses the named colour ${word}`);
      }
    }
  });
});

describe("contrast", () => {
  for (const [fg, bg, need, what] of PAIRS) {
    test(`${fg} on ${bg} reaches ${need}:1 (${what})`, () => {
      const ratio = contrast(tokens[fg], tokens[bg]);
      assert.ok(ratio >= need, `${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} is ${ratio.toFixed(2)}:1, needs ${need}:1`);
    });
  }

  test("safety orange is a fill or a ring, never text; as a ring it clears 3:1 on concrete and paper", () => {
    assert.ok(contrast(tokens.orange, tokens.concrete) >= 3);
    assert.ok(contrast(tokens.orange, tokens.paper) >= 3);
    assert.doesNotMatch(css, /(^|[;{\s])color:\s*var\(--orange\)/);
  });
});

describe("nothing is loaded from outside", () => {
  test("no external URL in any HTML or CSS, and no @import or CDN font", () => {
    const external = /\bhttps?:\/\/(?!127\.0\.0\.1|localhost)[^\s"')]+/i;
    for (const file of htmlFiles) {
      const text = read(file).replace(/<a\b[^>]*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
      assert.doesNotMatch(text, external, file);
    }
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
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

  test("every font is a local woff2 with its license file beside it, under 250 KB in all", () => {
    const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1]);
    assert.ok(urls.length >= 5);
    let total = 0;
    for (const url of urls) {
      assert.ok(url.startsWith("/fonts/") && url.endsWith(".woff2"), url);
      total += readFileSync(join(web, "public", url)).length;
    }
    assert.ok(total < 250 * 1024, `fonts weigh ${total} bytes`);
    const files = readdirSync(join(web, "public", "fonts"));
    for (const family of ["big-shoulders-display", "public-sans", "atkinson-hyperlegible-mono"]) {
      assert.ok(files.includes(`OFL-${family}.txt`), `${family} has no license file`);
      assert.match(readFileSync(join(web, "public", "fonts", `OFL-${family}.txt`), "utf8"), /SIL OPEN FONT LICENSE/);
    }
  });
});

describe("motion", () => {
  const block = (() => {
    const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
    if (start < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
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
    const outside = css.replace(block, "");
    for (const [, name] of css.matchAll(/@keyframes\s+([\w-]+)/g)) {
      assert.match(outside, new RegExp(`animation:[^;]*\\b${name}\\b`), `${name} is never used`);
    }
    assert.doesNotMatch(block, /@keyframes/);
  });
});
