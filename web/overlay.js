// Where an OCR word sits on the label image, as percentages, so a highlighter strip can be drawn
// over the picture at any size. Pure: a bounding box and the image's pixel size in, a box out.
export function stripBox(bbox, size) {
  if (!bbox || !size) return null;
  const { x0, y0, x1, y1 } = bbox;
  const { width, height } = size;
  if (![x0, y0, x1, y1, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || x1 <= x0 || y1 <= y0) return null;
  const clamp = value => Math.min(100, Math.max(0, value));
  const left = clamp((x0 / width) * 100);
  const top = clamp((y0 / height) * 100);
  const right = clamp((x1 / width) * 100);
  const bottom = clamp((y1 / height) * 100);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}
