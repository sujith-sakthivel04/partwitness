import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { matchCatalog } from "./catalog.js";
import { LABEL_MAX_EDGE, labelImageSize, ocrImageSize, rescaleTokens } from "./image-prep.js";

describe("image sizes", () => {
  test("the kept label image is never larger than the original and never over 1600 on its long edge", () => {
    assert.deepEqual(labelImageSize(880, 400), { width: 880, height: 400 });
    assert.deepEqual(labelImageSize(320, 145), { width: 320, height: 145 });
    assert.deepEqual(labelImageSize(4000, 3000), { width: 1600, height: 1200 });
    assert.deepEqual(labelImageSize(3000, 4000), { width: 1200, height: 1600 });
    assert.equal(LABEL_MAX_EDGE, 1600);
    assert.deepEqual(labelImageSize(1, 1), { width: 1, height: 1 });
  });

  test("rescaleTokens maps boxes back to the kept image and never changes its input", () => {
    const tokens = [{ text: "A", bbox: { x0: 10, y0: 20, x1: 30, y1: 40 } }, { text: "B" }];
    const frozen = JSON.stringify(tokens);
    const back = rescaleTokens(tokens, 2);
    assert.deepEqual(back[0].bbox, { x0: 5, y0: 10, x1: 15, y1: 20 });
    assert.equal(back[1].text, "B");
    assert.equal(JSON.stringify(tokens), frozen);
    assert.equal(rescaleTokens(tokens, 1), tokens);
    assert.equal(rescaleTokens(tokens, 0), tokens);
    assert.equal(rescaleTokens(tokens, NaN), tokens);
  });

  test("ocrImageSize always returns a positive size and a finite scale", () => {
    for (const [w, h] of [[1, 1], [320, 145], [880, 400], [1600, 1200], [16384, 100], [100, 16384]]) {
      const size = ocrImageSize(w, h);
      assert.ok(size.width >= 1 && size.height >= 1 && Number.isFinite(size.scale) && size.scale > 0, `${w}x${h}`);
    }
  });
});

describe("stress fixtures", () => {
  const dir = new URL("./test/fixtures/stress/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8"));

  test("17 images, each under the app's 10 MB limit, with truth the real matcher agrees with", () => {
    assert.equal(manifest.length, 17);
    for (const entry of manifest) {
      const bytes = readFileSync(new URL(entry.file, dir));
      assert.ok(bytes.length > 0 && bytes.length < 10 * 1024 * 1024, entry.file);
      assert.equal(matchCatalog(entry).kind, entry.expectedKind, entry.file);
    }
  });

  test("the two EXIF files carry orientation 6 and 3", () => {
    const orientation = file => {
      const bytes = readFileSync(new URL(file, dir));
      const at = bytes.indexOf(Buffer.from("Exif\0\0"));
      const tiff = at + 6;
      const little = bytes.toString("latin1", tiff, tiff + 2) === "II";
      const u16 = offset => (little ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset));
      const u32 = offset => (little ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset));
      const entries = u16(tiff + u32(tiff + 4));
      for (let i = 0; i < entries; i++) {
        const entry = tiff + u32(tiff + 4) + 2 + i * 12;
        if (u16(entry) === 0x0112) return u16(entry + 8);
      }
      return null;
    };
    assert.equal(orientation("d-exif6.jpg"), 6);
    assert.equal(orientation("d-exif3.jpg"), 3);
  });
});
