import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { azimuthFromPointer, castShadow, heightFromRgba, lightVector, normalsFromHeight, shadeGrey, shadeImage } from "./raking-math.js";

// A 9 x 9 flat plate with a raised ridge (a column of height 1) down the middle.
const W = 9, H = 9;
const ridge = () => { const h = new Float32Array(W * H); for (let y = 0; y < H; y++) h[y * W + 4] = 1; return h; };
const flat = () => new Float32Array(W * H);

describe("height and normals", () => {
  test("dark ink is high and bare label is low", () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    const h = heightFromRgba(rgba, 2, 1);
    assert.ok(Math.abs(h[0] - 1) < 1e-9);
    assert.ok(Math.abs(h[1]) < 1e-9);
  });

  test("a flat surface has normals straight up, and every normal is a unit vector", () => {
    const m = normalsFromHeight(flat(), W, H);
    assert.ok([...m.nz].every(v => Math.abs(v - 1) < 1e-6));
    const r = normalsFromHeight(ridge(), W, H);
    for (let i = 0; i < r.nx.length; i++) assert.ok(Math.abs(Math.hypot(r.nx[i], r.ny[i], r.nz[i]) - 1) < 1e-5);
  });

  test("the two sides of a ridge lean opposite ways", () => {
    const r = normalsFromHeight(ridge(), W, H);
    const left = r.nx[4 * W + 3], right = r.nx[4 * W + 5];
    assert.ok(left < 0 && right > 0, `left ${left}, right ${right}`);
  });
});

describe("light and shade", () => {
  test("elevation 90 points straight at the surface and 15 skims it", () => {
    const up = lightVector(0, 90);
    assert.ok(Math.abs(up.z - 1) < 1e-9);
    const low = lightVector(0, 15);
    assert.ok(Math.abs(low.z - Math.sin((15 * Math.PI) / 180)) < 1e-9);
    assert.ok(low.y < 0, "azimuth 0 lights from the top of the image");
    assert.ok(Math.abs(Math.hypot(low.x, low.y, low.z) - 1) < 1e-9);
  });

  test("flat label is mid grey, so the overlay leaves it alone", () => {
    const h = flat();
    const m = normalsFromHeight(h, W, H);
    for (const el of [15, 45, 80]) assert.equal(shadeGrey(m, h, 4, 4, lightVector(315, el), { specular: 0 }), 128);
  });

  test("a ridge lit from the left is bright on its left face and darker on its right face", () => {
    const h = ridge();
    const m = normalsFromHeight(h, W, H);
    const light = lightVector(270, 15);          // from the left, skimming
    const lit = shadeGrey(m, h, 3, 4, light);
    const away = shadeGrey(m, h, 5, 4, light);
    assert.ok(lit > 128, `lit ${lit}`);
    assert.ok(away < lit, `away ${away} lit ${lit}`);
  });

  test("a pixel just behind a raised ridge, on the side away from the light, is in shadow; one in front is not", () => {
    const h = ridge();
    const light = lightVector(270, 15);          // from the left
    assert.ok(castShadow(h, W, H, 6, 4, light, { scale: 6, steps: 8, stepPx: 1 }) < 1, "behind the ridge");
    assert.equal(castShadow(h, W, H, 2, 4, light, { scale: 6, steps: 8, stepPx: 1 }), 1, "in front of the ridge");
  });

  test("shading a whole image fills every pixel opaque and within 0 to 255", () => {
    const h = ridge();
    const out = shadeImage(normalsFromHeight(h, W, H), h, lightVector(315, 15));
    assert.equal(out.length, W * H * 4);
    for (let i = 3; i < out.length; i += 4) assert.equal(out[i], 255);
  });
});

describe("azimuth from the pointer", () => {
  const rect = { left: 0, top: 0, width: 100, height: 100 };
  test("the light comes from the side the pointer is on, clockwise from the top", () => {
    assert.equal(azimuthFromPointer(rect, { x: 50, y: 0 }), 0);
    assert.equal(azimuthFromPointer(rect, { x: 100, y: 50 }), 90);
    assert.equal(azimuthFromPointer(rect, { x: 50, y: 100 }), 180);
    assert.equal(azimuthFromPointer(rect, { x: 0, y: 50 }), 270);
    assert.equal(azimuthFromPointer(rect, { x: 50, y: 50 }), 315);
    assert.equal(azimuthFromPointer({ left: 0, top: 0, width: 0, height: 0 }, { x: 1, y: 1 }), 315);
  });
});
