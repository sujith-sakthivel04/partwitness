import { createWorker, OEM, PSM } from "tesseract.js";
import { unrotateBox } from "./image-prep.js";

// Reading modes. "sparse" is the normal first pass: a label is a few separate lines of text. The others are for the fallback
// pass (see ocr-fallback.js): "sparse-local" thresholds with a local (Sauvola) window instead of one global value, which helps
// under uneven light; "sparse-rotate" lets Tesseract find the text angle and turn the image before reading; "auto" and
// "auto-rotate" use Tesseract's own page analysis (measured: much worse on labels, kept only so that can be re-measured).
export const READ_MODES = Object.freeze({
  sparse: { psm: PSM.SPARSE_TEXT, recognize: {} },
  "sparse-local": { psm: PSM.SPARSE_TEXT, recognize: {}, parameters: { thresholding_method: "2" } },
  "sparse-rotate": { psm: PSM.SPARSE_TEXT, recognize: { rotateAuto: true } },
  auto: { psm: PSM.AUTO, recognize: {} },
  "auto-rotate": { psm: PSM.AUTO, recognize: { rotateAuto: true } },
});

// Reads a label. `signal` lets the caller stop it: on abort the worker is terminated and the
// promise rejects with an AbortError, so a stuck read can never hold the page.
// Word boxes are always on the image that was given, even when Tesseract turned the image first.
export async function readLabel(image, { signal, mode = "sparse" } = {}) {
  const chosen = READ_MODES[mode];
  if (!chosen) throw new TypeError("Unknown OCR reading mode.");
  const assets = new URL("./ocr/", location.href);
  const aborted = new Promise((_, reject) => {
    const fail = () => reject(Object.assign(new Error("Reading was stopped."), { name: "AbortError" }));
    if (signal?.aborted) fail();
    else signal?.addEventListener("abort", fail, { once: true });
  });
  aborted.catch(() => {}); // a rejection nobody is waiting for is not an error
  const guard = promise => (signal ? Promise.race([promise, aborted]) : promise);

  const creating = createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: new URL("worker.min.js", assets).href,
    corePath: new URL("tesseract-core-lstm.wasm.js", assets).href,
    langPath: assets.href,
    workerBlobURL: false,
    cacheMethod: "none",
  });
  // If the read is stopped while the worker is still starting, close it when it arrives.
  creating.then(worker => { if (signal?.aborted) worker.terminate().catch(() => {}); }, () => {});
  const worker = await guard(creating);
  try {
    // A known resolution stops Tesseract printing "Estimating resolution as N" to the console on every read. 300 is the
    // value its LSTM engine is tuned for.
    await guard(worker.setParameters({ tessedit_pageseg_mode: chosen.psm, user_defined_dpi: "300", ...chosen.parameters }));
    const { data } = await guard(worker.recognize(image, chosen.recognize, { blocks: true, text: false }));
    // After a deskew the boxes are on the turned image: put them back on the image we were given.
    let place = box => box;
    if (chosen.recognize.rotateAuto && Number.isFinite(data.rotateRadians) && data.rotateRadians !== 0) {
      const bitmap = await createImageBitmap(image);
      const { width, height } = bitmap;
      bitmap.close();
      place = box => unrotateBox(box, -data.rotateRadians, width, height);
    }
    return (data.blocks ?? [])
      .flatMap(block => block.paragraphs)
      .flatMap(paragraph => paragraph.lines)
      .flatMap((line, lineIndex) => line.words
        .filter(word => word.text.trim())
        .map(({ text, bbox, confidence }) => ({ text, bbox: place(bbox), confidence, lineIndex })));
  } finally {
    worker.terminate().catch(() => {}); // not awaited: a worker that will not stop must not hold the page
  }
}
