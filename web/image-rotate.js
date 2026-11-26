// A turned copy of the OCR image, for the tilt fallback passes (see ocr-fallback.js). The kept image is never replaced: this copy
// is for OCR only, and word boxes are mapped back onto the image that was given, as the small-image enlargement does.
//
// Angles are in degrees, positive turning the picture clockwise on screen. The turned copy is big enough to hold the whole
// picture (corners are not cut), filled with white.

export function rotatedSize(width, height, degrees) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  // the 1e-9 keeps 90 degrees (where cos is 6e-17, not 0) from adding a pixel
  return { width: Math.max(1, Math.ceil(width * cos + height * sin - 1e-9)), height: Math.max(1, Math.ceil(width * sin + height * cos - 1e-9)) };
}

// A box on the turned copy, as a box on the original: its four corners are turned back about the two centres, and the box that
// encloses them is clipped to the original. Returns null for anything that cannot be mapped or that ends up outside the image.
export function mapBackBox(box, degrees, original, turned) {
  if (!box || ![box.x0, box.y0, box.x1, box.y1, degrees, original?.width, original?.height, turned?.width, turned?.height].every(Number.isFinite)) return null;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const xs = [];
  const ys = [];
  for (const [x, y] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
    const dx = x - turned.width / 2;
    const dy = y - turned.height / 2;
    xs.push(original.width / 2 + dx * cos + dy * sin);   // the inverse of a clockwise turn
    ys.push(original.height / 2 - dx * sin + dy * cos);
  }
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(original.width, Math.ceil(Math.max(...xs)));
  const y1 = Math.min(original.height, Math.ceil(Math.max(...ys)));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

// Turns an image blob. Returns { blob, original, turned } where `original` and `turned` are { width, height }.
export async function rotateImage(blob, degrees) {
  const bitmap = await createImageBitmap(blob);
  try {
    const original = { width: bitmap.width, height: bitmap.height };
    const turned = rotatedSize(original.width, original.height, degrees);
    const canvas = new OffscreenCanvas(turned.width, turned.height);
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, turned.width, turned.height);
    context.translate(turned.width / 2, turned.height / 2);
    context.rotate((degrees * Math.PI) / 180);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, -original.width / 2, -original.height / 2);
    return { blob: await canvas.convertToBlob({ type: "image/png" }), original, turned };
  } finally {
    bitmap.close();
  }
}
