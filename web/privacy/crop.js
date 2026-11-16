export const MAX_CROP_EDGE = 512;
export const MAX_CROP_BYTES = 200_000;
const PADDING = 8;

function clipBox(box, width, height) {
  if (!box || ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ||
      box.x1 <= box.x0 || box.y1 <= box.y0) return null;
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(width, Math.ceil(box.x1));
  const y1 = Math.min(height, Math.ceil(box.y1));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

function expand({ x0, y0, x1, y1 }) {
  return { x0: x0 - PADDING, y0: y0 - PADDING, x1: x1 + PADDING, y1: y1 + PADDING };
}

export function cropGeometry(width, height, tokens, serialBoxes) {
  const words = tokens.map(token => clipBox(token.bbox, width, height)).filter(Boolean);
  if (!words.length) throw new Error("OCR bounds are required for a shareable crop.");
  const serials = serialBoxes.map(box => {
    const clipped = clipBox(box, width, height);
    if (!clipped) throw new Error("A detected serial is missing usable crop bounds.");
    return clipBox(expand(clipped), width, height);
  });
  const boxes = [...words, ...serials];
  const bounds = clipBox(expand({
    x0: Math.min(...boxes.map(box => box.x0)), y0: Math.min(...boxes.map(box => box.y0)),
    x1: Math.max(...boxes.map(box => box.x1)), y1: Math.max(...boxes.map(box => box.y1)),
  }), width, height);
  const cropWidth = bounds.x1 - bounds.x0;
  const cropHeight = bounds.y1 - bounds.y0;
  const scale = Math.min(1, MAX_CROP_EDGE / Math.max(cropWidth, cropHeight));
  const outputWidth = Math.max(1, Math.round(cropWidth * scale));
  const outputHeight = Math.max(1, Math.round(cropHeight * scale));
  const toX = x => (x - bounds.x0) * outputWidth / cropWidth;
  const toY = y => (y - bounds.y0) * outputHeight / cropHeight;
  const blurRects = serials.map(box => ({
    x: Math.floor(toX(box.x0)), y: Math.floor(toY(box.y0)),
    width: Math.ceil(toX(box.x1)) - Math.floor(toX(box.x0)),
    height: Math.ceil(toY(box.y1)) - Math.floor(toY(box.y0)),
  }));
  return { bounds, scale, width: outputWidth, height: outputHeight, blurRects };
}

function canvas(width, height) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return element;
}

export async function makeRedactedCrop(image, tokens, serialBoxes) {
  const bitmap = await createImageBitmap(image);
  try {
    const { bounds, width, height, blurRects } = cropGeometry(bitmap.width, bitmap.height, tokens, serialBoxes);
    const clean = canvas(width, height);
    const context = clean.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, bounds.x0, bounds.y0, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0, 0, 0, width, height);
    const frame = context.getImageData(0, 0, width, height);
    for (let i = 0; i < frame.data.length; i += 4) {
      const gray = Math.round(0.299 * frame.data[i] + 0.587 * frame.data[i + 1] + 0.114 * frame.data[i + 2]);
      frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = gray;
    }
    context.putImageData(frame, 0, 0);

    // Replace the glyph pixels before blurring so the blur cannot retain readable serials.
    context.fillStyle = "#bdbdbd";
    for (const { x, y, width, height } of blurRects) context.fillRect(x, y, width, height);
    const output = canvas(width, height);
    const rendered = output.getContext("2d");
    rendered.drawImage(clean, 0, 0);
    if (blurRects.length) {
      rendered.beginPath();
      for (const { x, y, width, height } of blurRects) rendered.rect(x, y, width, height);
      rendered.clip();
      rendered.filter = "blur(4px)";
      rendered.drawImage(clean, 0, 0);
    }
    for (const quality of [0.9, 0.75, 0.6, 0.45, 0.3, 0.15]) {
      const blob = await new Promise(resolve => output.toBlob(resolve, "image/jpeg", quality));
      if (blob?.type === "image/jpeg" && blob.size < MAX_CROP_BYTES) return blob;
    }
    throw new Error("Could not encode a redacted JPEG below 200 KB.");
  } finally {
    bitmap.close();
  }
}
