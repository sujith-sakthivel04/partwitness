import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { IMAGE_MESSAGES, ImageProblem, MAX_IMAGE_BYTES, imageSize, inspectImage, sniffImage } from "./image-limits.js";
import { CROP_QUALITIES, CROP_SCALES, fitBlob } from "./privacy/crop.js";

const png = (width, height) => {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
};

// SOI, one APP segment of `padding` bytes, then SOF0 with the size.
const jpeg = (width, height, padding = 0) => {
  const app = [0xff, 0xe1, (padding + 2) >> 8, (padding + 2) & 255, ...new Array(padding).fill(0)];
  const sof = [0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app, ...sof, 0xff, 0xd9]);
};
const blobOf = (bytes, type = "image/png") => new Blob([bytes], { type });
const refuses = async (blob, message) => {
  await assert.rejects(inspectImage(blob), error => error instanceof ImageProblem && error.message === message);
};

describe("inspectImage", () => {
  test("accepts a PNG and a JPEG within the limits and reports their size", async () => {
    assert.deepEqual(await inspectImage(blobOf(png(1600, 1200))), { kind: "png", width: 1600, height: 1200 });
    assert.deepEqual(await inspectImage(blobOf(jpeg(4000, 3000), "image/jpeg")), { kind: "jpeg", width: 4000, height: 3000 });
  });

  test("finds a JPEG's size behind 100 KB of metadata", async () => {
    assert.deepEqual(await inspectImage(blobOf(jpeg(640, 480, 100_000), "image/jpeg")), { kind: "jpeg", width: 640, height: 480 });
  });

  test("wrong type, empty, and over 10 MB each get their own message", async () => {
    await refuses(blobOf(new TextEncoder().encode("hi"), "text/plain"), IMAGE_MESSAGES.type);
    await refuses(blobOf(new Uint8Array(0)), IMAGE_MESSAGES.empty);
    await refuses(blobOf(new Uint8Array(MAX_IMAGE_BYTES + 1)), IMAGE_MESSAGES.tooBig);
  });

  test("text, GIF and other bytes behind an image type are not images", async () => {
    await refuses(blobOf(new TextEncoder().encode("just some text here")), IMAGE_MESSAGES.notImage);
    await refuses(blobOf(new TextEncoder().encode("GIF89a....")), IMAGE_MESSAGES.gif);
    await refuses(blobOf(new TextEncoder().encode("GIF87a....")), IMAGE_MESSAGES.gif);
    await refuses(blobOf(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), IMAGE_MESSAGES.notImage);
  });

  test("a decompression bomb is refused from the header alone", async () => {
    await refuses(blobOf(png(20_000, 20_000)), IMAGE_MESSAGES.dimensions(20_000, 20_000));
    await refuses(blobOf(png(8000, 8000)), IMAGE_MESSAGES.dimensions(8000, 8000));
    await refuses(blobOf(png(16_385, 10)), IMAGE_MESSAGES.dimensions(16_385, 10));
    await refuses(blobOf(png(4_294_967_295, 4_294_967_295)), IMAGE_MESSAGES.dimensions(4_294_967_295, 4_294_967_295));
    await refuses(blobOf(jpeg(30_000, 30_000), "image/jpeg"), IMAGE_MESSAGES.dimensions(30_000, 30_000));
    assert.ok((await inspectImage(blobOf(png(6000, 6000)))).width === 6000, "36 megapixels is allowed");
  });

  test("a header with no readable size is reported as damaged", async () => {
    await refuses(blobOf(png(0, 0)), IMAGE_MESSAGES.damaged);
    await refuses(blobOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0])), IMAGE_MESSAGES.damaged);
    const brokenPng = png(10, 10);
    brokenPng.set([0x58, 0x58, 0x58, 0x58], 12);
    await refuses(blobOf(brokenPng), IMAGE_MESSAGES.damaged);
  });

  test("random bytes behind an image type never throw anything but ImageProblem", async () => {
    let seed = 12345;
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
    for (let i = 0; i < 400; i++) {
      const bytes = new Uint8Array(next() % 80);
      for (let j = 0; j < bytes.length; j++) bytes[j] = next() & 255;
      if (i % 3 === 0) bytes.set([0xff, 0xd8, 0xff], 0);
      if (i % 5 === 0) bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      try {
        await inspectImage(blobOf(bytes, i % 2 ? "image/png" : "image/jpeg"));
      } catch (error) {
        assert.ok(error instanceof ImageProblem, `case ${i}: ${error}`);
      }
    }
  });

  test("sniffImage and imageSize read headers only", () => {
    assert.equal(sniffImage(png(1, 1)), "png");
    assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff])), "jpeg");
    assert.equal(sniffImage(new Uint8Array([])), null);
    assert.equal(imageSize(new Uint8Array([]), "png"), null);
    assert.equal(imageSize(new Uint8Array(30), "gif"), null);
  });
});

describe("fitBlob (the evidence crop encoder)", () => {
  const jpegOf = size => ({ type: "image/jpeg", size });

  test("returns the first encoding under the limit, trying quality before size", async () => {
    const tried = [];
    const blob = await fitBlob(async (scale, quality) => { tried.push([scale, quality]); return jpegOf(scale === 1 && quality <= 0.6 ? 100 : 500_000); });
    assert.equal(blob.size, 100);
    assert.deepEqual(tried.at(-1), [1, 0.6]);
    assert.deepEqual(tried.map(([scale]) => scale), [1, 1, 1]);
  });

  test("falls back to a smaller size when no quality fits", async () => {
    const blob = await fitBlob(async scale => jpegOf(scale <= 0.5 ? 150_000 : 900_000));
    assert.equal(blob.size, 150_000);
  });

  test("returns null when nothing fits, instead of an oversized crop", async () => {
    let tries = 0;
    assert.equal(await fitBlob(async () => { tries++; return jpegOf(1_000_000); }), null);
    assert.equal(tries, CROP_QUALITIES.length * CROP_SCALES.length);
  });

  test("ignores a result that is not a JPEG, a missing result, and a size exactly at the limit", async () => {
    assert.equal(await fitBlob(async () => ({ type: "image/png", size: 10 })), null);
    assert.equal(await fitBlob(async () => null), null);
    assert.equal(await fitBlob(async () => jpegOf(200_000)), null, "the limit is exclusive");
    assert.equal((await fitBlob(async () => jpegOf(199_999)))?.size, 199_999);
  });

  test("the default limit is below the rules' 204,800 bytes", async () => {
    assert.equal((await fitBlob(async () => jpegOf(204_799))), null);
  });
});

describe("HEIC photos", () => {
  const heic = brand => new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, ...[...brand].map(char => char.charCodeAt(0)), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  test("a HEIC file is named as HEIC, whatever type the browser reports", async () => {
    for (const type of ["image/heic", "image/heif", "image/jpeg", "image/png"]) {
      await assert.rejects(inspectImage(blobOf(heic("heic"), type)), error => error instanceof ImageProblem && error.message === IMAGE_MESSAGES.heic, type);
    }
    assert.equal(sniffImage(heic("mif1")), "heic");
    assert.equal(sniffImage(heic("isom")), null, "an ordinary MP4 is not HEIC");
  });
});
