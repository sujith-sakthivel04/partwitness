import { createWorker, OEM, PSM } from "tesseract.js";

// Reads a label. `signal` lets the caller stop it: on abort the worker is terminated and the
// promise rejects with an AbortError, so a stuck read can never hold the page.
export async function readLabel(image, { signal } = {}) {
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
    await guard(worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: "300" }));
    const { data } = await guard(worker.recognize(image, {}, { blocks: true, text: false }));
    return (data.blocks ?? [])
      .flatMap(block => block.paragraphs)
      .flatMap(paragraph => paragraph.lines)
      .flatMap((line, lineIndex) => line.words
        .filter(word => word.text.trim())
        .map(({ text, bbox, confidence }) => ({ text, bbox, confidence, lineIndex })));
  } finally {
    worker.terminate().catch(() => {}); // not awaited: a worker that will not stop must not hold the page
  }
}
