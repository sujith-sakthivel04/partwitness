// The raking-light control on the label stage. Turn it on and a light skims the label at the chosen elevation (15 degrees by
// default); move the pointer around the stage and the light swings to that side. The relief is inferred from the label's own
// pixels (raking-math.js), so the scratch over the B throws a lit edge and a short shadow. The loupe shows the same light.
// This is a simulation from brightness, labelled as such in the control; it measures nothing about the real surface.
import { azimuthFromPointer, heightFromRgba, lightVector, normalsFromHeight, shadeGrey } from "./raking-math.js";

const $ = selector => document.querySelector(selector);
const toggle = $("#rake-toggle");
const slider = $("#rake-elevation");
const angleText = $("#rake-angle");
const photo = $(".sample-photo");
const image = photo?.querySelector("img");
const overlay = $("#rake-canvas");
const lensCanvas = $("#loupe-rake");
const stage = $(".ivory-stage");
const original = $(".sample-original");

if (toggle && slider && overlay && image && original) {
  const NATIVE = { width: 880, height: 400 };
  const HALF = { width: 440, height: 200 };       // the overlay is drawn at half resolution and scaled up
  let maps = null;
  let mapsAt = 0;                                 // the relief strength the normals were built with
  let heights = null;
  let building = null;
  let azimuth = 315;
  let on = false;
  let pending = 0;
  let lensAt = null;                              // { sx, sy, pxPerSource }

  function build() {
    if (building) return building;
    building = new Promise(resolve => {
      const make = () => {
        const off = document.createElement("canvas");
        off.width = NATIVE.width; off.height = NATIVE.height;
        const c = off.getContext("2d", { willReadFrequently: true });
        c.drawImage(image, 0, 0, NATIVE.width, NATIVE.height);
        heights = heightFromRgba(c.getImageData(0, 0, NATIVE.width, NATIVE.height).data, NATIVE.width, NATIVE.height);
        maps = normalsFromHeight(heights, NATIVE.width, NATIVE.height, strength());
        mapsAt = strength();
        resolve();
      };
      // decode() settles once the image's current source is ready, including right after a specimen swapped it
      image.decode().then(make, () => image.addEventListener("load", make, { once: true }));
    });
    return building;
  }

  // The slider is how far the light is swung from overhead toward skimming the surface: 0 is flat, diffuse light from
  // straight on (no relief), 45 is a light about 9 degrees above the label, so every edge throws a long lit side and shadow.
  const amount = () => Number(slider.value) / 45;
  const elevation = () => 90 - Number(slider.value) * 1.8;
  const light = () => lightVector(azimuth, elevation());
  const shade = () => ({ gain: 220 + amount() * 640, specular: 0.5 + amount() * 0.9 });
  // the steeper the light, the more the relief is exaggerated, so higher angles dig the scratch out of the label
  const strength = () => Math.round(4 + amount() * 12);
  function paintVars() {
    angleText.textContent = slider.value;
    original.style.setProperty("--light-intensity", amount().toFixed(3));
    original.style.setProperty("--light-angle", String((azimuth + 90) % 360));
    original.style.setProperty("--rake-az", String(azimuth));
  }

  function paintOverlay() {
    overlay.width = HALF.width; overlay.height = HALF.height;
    const c = overlay.getContext("2d");
    const data = c.createImageData(HALF.width, HALF.height);
    const l = light();
    const opts = shade();
    for (let y = 0; y < HALF.height; y++) {
      for (let x = 0; x < HALF.width; x++) {
        const grey = shadeGrey(maps, heights, x * 2, y * 2, l, opts);
        const o = (y * HALF.width + x) * 4;
        data.data[o] = data.data[o + 1] = data.data[o + 2] = grey;
        data.data[o + 3] = 255;
      }
    }
    c.putImageData(data, 0, 0);
  }

  function paintLens() {
    if (!lensAt || !lensCanvas) return;
    const SIZE = 85;                               // computed at half the lens size, scaled up by CSS
    lensCanvas.width = lensCanvas.height = SIZE;
    const c = lensCanvas.getContext("2d");
    const data = c.createImageData(SIZE, SIZE);
    const l = light();
    const opts = shade();
    const perPx = (lensAt.pxPerSource * 2) || 1;   // lens pixels per source pixel, at half resolution
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const sx = Math.round(lensAt.sx + (x - SIZE / 2) / perPx);
        const sy = Math.round(lensAt.sy + (y - SIZE / 2) / perPx);
        const grey = shadeGrey(maps, heights, sx, sy, l, opts);
        const o = (y * SIZE + x) * 4;
        data.data[o] = data.data[o + 1] = data.data[o + 2] = grey;
        data.data[o + 3] = 255;
      }
    }
    c.putImageData(data, 0, 0);
  }

  function schedule() {
    if (!on || !maps || pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      if (mapsAt !== strength()) { maps = normalsFromHeight(heights, NATIVE.width, NATIVE.height, strength()); mapsAt = strength(); }
      paintOverlay(); paintLens();
    });
  }

  async function setOn(next) {
    on = next;
    toggle.setAttribute("aria-pressed", String(on));
    original.setAttribute("data-raking", String(on));
    if (on) { await build(); schedule(); }
  }

  // The toggle is a shortcut for the slider: on starts at 15 degrees, off returns to flat light.
  toggle.addEventListener("click", () => {
    if (on) slider.value = "0"; else if (Number(slider.value) === 0) slider.value = "15";
    paintVars();
    setOn(Number(slider.value) > 0);
  });
  // moving the slider is the control: any angle above 0 turns the raking light on, and 0 puts the label back in flat light
  slider.addEventListener("input", () => {
    paintVars();
    const wanted = Number(slider.value) > 0;
    if (wanted !== on) setOn(wanted); else schedule();
  });
  paintVars();
  // the light swings toward the pointer's side of the stage
  stage?.addEventListener("pointermove", event => {
    if (!on || event.pointerType === "touch") return;
    azimuth = azimuthFromPointer(stage.getBoundingClientRect(), { x: event.clientX, y: event.clientY });
    paintVars();
    schedule();
  });
  // a new specimen is a new picture: the relief has to be rebuilt from its pixels
  document.addEventListener("pw:specimen-loaded", () => {
    building = null; maps = null; heights = null;
    if (on) build().then(schedule);
  });
  // the loupe tells us which part of the label it is magnifying
  document.addEventListener("pw:loupe", event => {
    lensAt = event.detail;
    schedule();
  });
}
