// How big the label image is for each job. Pure numbers in, numbers out, so a test can check them without a browser.
//   labelImageSize: the image the page keeps (preview, evidence crop, token boxes). Never larger than the original.
//   ocrImageSize:   what the OCR engine is given. Token boxes come back in these pixels and are mapped to the kept image
//                   with rescaleTokens, so the preview and the evidence crop always use the kept image.
export const LABEL_MAX_EDGE = 1600;

export function labelImageSize(width, height) {
  const scale = Math.min(1, LABEL_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// A label photo that is small gives the OCR engine text only a few pixels tall, so the engine is handed an enlarged copy.
// Only images under OCR_UPSCALE_BELOW are enlarged, to OCR_TARGET_EDGE on the long edge, by at most OCR_MAX_UPSCALE times.
// (Enlarging the 880 pixel sample labels as well changed the OCR result of one of the 20 baseline fixtures, so they are left alone.)
export const OCR_UPSCALE_BELOW = 800;
export const OCR_TARGET_EDGE = 1000;
export const OCR_MAX_UPSCALE = 4;

export function ocrImageSize(width, height) {
  const longEdge = Math.max(width, height);
  const scale = longEdge >= OCR_UPSCALE_BELOW ? 1 : Math.min(OCR_MAX_UPSCALE, OCR_TARGET_EDGE / longEdge);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

// Token boxes measured on the OCR image, expressed in the kept image's pixels. Returns new objects; the input is untouched.
export function rescaleTokens(tokens, scale) {
  if (!Number.isFinite(scale) || scale <= 0 || scale === 1) return tokens;
  return tokens.map(token => (token.bbox ? {
    ...token,
    bbox: { x0: token.bbox.x0 / scale, y0: token.bbox.y0 / scale, x1: token.bbox.x1 / scale, y1: token.bbox.y1 / scale },
  } : token));
}
