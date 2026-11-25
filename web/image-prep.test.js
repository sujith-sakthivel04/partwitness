import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { matchCatalog } from "./catalog.js";
import { LABEL_MAX_EDGE, labelImageSize, ocrImageSize, rescaleTokens, unrotateBox } from "./image-prep.js";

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

describe("unrotateBox", () => {
  const W = 1600;
  const H = 1200;
  const turn = (box, radians) => {
    // what Tesseract does to a point when it deskews: turn it about the image centre
    const cx = W / 2;
    const cy = H / 2;
    const pts = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]].map(([x, y]) => [
      cx + (x - cx) * Math.cos(radians) - (y - cy) * Math.sin(radians), cy + (x - cx) * Math.sin(radians) + (y - cy) * Math.cos(radians)]);
    return { x0: Math.min(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), x1: Math.max(...pts.map(p => p[0])), y1: Math.max(...pts.map(p => p[1])) };
  };

  test("a box turned by an angle and turned back comes back to (at least) where it was, with only a few pixels of slack", () => {
    const box = { x0: 631, y0: 486, x1: 720, y1: 513 };
    for (const radians of [0.05, -0.05, 0.1]) {
      const back = unrotateBox(turn(box, radians), -radians, W, H);
      assert.ok(back.x0 <= box.x0 && back.y0 <= box.y0 && back.x1 >= box.x1 && back.y1 >= box.y1, "never smaller than the original");
      assert.ok(box.x0 - back.x0 <= 12 && box.y0 - back.y0 <= 12 && back.x1 - box.x1 <= 12 && back.y1 - box.y1 <= 12, "slack is small");
    }
  });

  test("a zero angle leaves a box where it is", () => {
    assert.deepEqual(unrotateBox({ x0: 10.2, y0: 20.7, x1: 30, y1: 40 }, 0, W, H), { x0: 10, y0: 20, x1: 30, y1: 40 });
  });

  test("a box that cannot be mapped comes back as null, never as a guess", () => {
    assert.equal(unrotateBox(null, 0.1, W, H), null);
    assert.equal(unrotateBox({ x0: 1, y0: 1, x1: NaN, y1: 3 }, 0.1, W, H), null);
    assert.equal(unrotateBox({ x0: 1, y0: 1, x1: 2, y1: 3 }, NaN, W, H), null);
    assert.equal(unrotateBox({ x0: 1, y0: 1, x1: 2, y1: 3 }, 0.1, 0 / 0, H), null);
  });
});
