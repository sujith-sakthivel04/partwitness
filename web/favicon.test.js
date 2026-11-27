import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = name => readFileSync(new URL(name, import.meta.url));
const pngSize = bytes => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

test("the icon files exist: an SVG in the header logo's colours, a 32 px PNG and a 180 px touch icon", () => {
  const svg = read("./public/favicon.svg").toString("utf8");
  for (const colour of ["#09090b", "#ff4d00", "#f5f2eb"]) assert.ok(svg.includes(colour), colour);
  assert.deepEqual(pngSize(read("./public/favicon-32.png")), { width: 32, height: 32 });
  assert.deepEqual(pngSize(read("./public/apple-touch-icon.png")), { width: 180, height: 180 });
});

test("every page links all three icons", () => {
  for (const page of ["index.html", "capture.html", "review.html", "proof.html"]) {
    const html = read(`./${page}`).toString("utf8");
    assert.match(html, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml">/, page);
    assert.match(html, /<link rel="icon" href="\/favicon-32\.png" sizes="32x32" type="image\/png">/, page);
    assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" sizes="180x180">/, page);
  }
});
