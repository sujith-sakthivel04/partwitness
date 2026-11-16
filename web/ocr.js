import { createWorker, OEM, PSM } from "tesseract.js";

export async function readLabel(image) {
  const assets = new URL("./ocr/", location.href);
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: new URL("worker.min.js", assets).href,
    corePath: new URL("tesseract-core-lstm.wasm.js", assets).href,
    langPath: assets.href,
    workerBlobURL: false,
    cacheMethod: "none",
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
    return (data.blocks ?? [])
      .flatMap(block => block.paragraphs)
      .flatMap(paragraph => paragraph.lines)
      .flatMap((line, lineIndex) => line.words
        .filter(word => word.text.trim())
        .map(({ text, bbox, confidence }) => ({ text, bbox, confidence, lineIndex })));
  } finally {
    await worker.terminate();
  }
}
