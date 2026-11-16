import { copyFile, mkdir } from "node:fs/promises";

const assets = {
  "worker.min.js": "tesseract.js/dist/worker.min.js",
  "tesseract-core-lstm.wasm.js": "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "eng.traineddata.gz": "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
};
await mkdir(new URL("./public/ocr/", import.meta.url), { recursive: true });
await Promise.all(Object.entries(assets).map(([name, path]) => copyFile(
  new URL(`./node_modules/${path}`, import.meta.url),
  new URL(`./public/ocr/${name}`, import.meta.url),
)));
