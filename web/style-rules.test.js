import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./style.css", import.meta.url), "utf8");

test("F5: header links are at least 2.75rem tall (44 px targets)", () => {
  const rule = css.match(/nav#app-nav a\s*\{([^}]*)\}/g)?.[0] ?? "";
  const min = Number((rule.match(/min-height:\s*([\d.]+)rem/) ?? [])[1]);
  assert.ok(min >= 2.75, `min-height was ${min}`);
});

test("F5: the narrow-screen rules exist, so the shell becomes a top bar and buttons are tall enough to tap", () => {
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /@media \(max-width: 720px\)/);
  assert.match(css, /button \{\s*min-height: 2\.75rem;/);
});

test("text from documents is isolated with unicode-bidi", () => {
  assert.match(css, /\.data[^{]*\{ unicode-bidi: isolate; \}/);
});

test("no web font or remote asset is loaded, so the app works offline", () => {
  assert.doesNotMatch(css, /@import|url\(\s*['"]?https?:/i);
});
