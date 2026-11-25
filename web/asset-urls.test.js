// Regression: a root-absolute asset string in shipped JS ("/fixtures/..", "/ocr/..", "/fonts/..") works under `vite dev`
// but 404s in a built app, because Vite only copies public/ and hashes imported assets. Every such string must resolve
// under public/ (served as is). Dev-only roots like /fixtures fail this check on purpose.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("./", import.meta.url));
const SKIP_DIRS = new Set(["node_modules", "dist", "public", "test", "fixtures", "privacy"]);
const ROOT_ASSET = /["'`](\/(?:fixtures|ocr|fonts)(?:\/[^"'`\s)]*)?)["'`]/g;

function shippedJs(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) shippedJs(join(dir, entry.name), out); continue; }
    if (/\.(js|mjs)$/.test(entry.name) && !/\.test\.js$/.test(entry.name) && entry.name !== "vite.config.js") out.push(join(dir, entry.name));
  }
  return out;
}

export function rootAssetStrings(text) {
  return [...text.matchAll(ROOT_ASSET)].map(match => match[1]);
}

describe("root-absolute asset strings", () => {
  test("the scanner finds the strings it is meant to catch", () => {
    assert.deepEqual(rootAssetStrings(`a("/fixtures/worn.png"); b('/ocr/x.gz'); c(\`/fonts/y.woff2\`); d("/api/z")`),
      ["/fixtures/worn.png", "/ocr/x.gz", "/fonts/y.woff2"]);
  });

  test("every one in shipped source resolves under public/", () => {
    const missing = [];
    for (const file of shippedJs(web)) {
      for (const url of rootAssetStrings(readFileSync(file, "utf8"))) {
        if (!existsSync(join(web, "public", url))) missing.push(`${file.slice(web.length)}: ${url}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  test("every one in the built bundle resolves under dist/ (checked when dist/ exists)", { skip: !existsSync(join(web, "dist", "assets")) && "no dist/ yet" }, () => {
    const dist = join(web, "dist");
    const missing = [];
    for (const name of readdirSync(join(dist, "assets")).filter(n => n.endsWith(".js"))) {
      for (const url of rootAssetStrings(readFileSync(join(dist, "assets", name), "utf8"))) {
        if (!existsSync(join(dist, url))) missing.push(`assets/${name}: ${url}`);
      }
    }
    assert.deepEqual(missing, []);
  });
});
