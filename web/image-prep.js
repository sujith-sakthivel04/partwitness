// How big the label image is for each job. Pure numbers in, numbers out, so a test can check them without a browser.
//   labelImageSize: the image the page keeps (preview, evidence crop, token boxes). Never larger than the original.
//   ocrImageSize:   what the OCR engine is given. Token boxes come back in these pixels and are mapped to the kept image
//                   with rescaleTokens, so the preview and the evidence crop always use the kept image.
export const LABEL_MAX_EDGE = 1600;

export function labelImageSize(width, height) {
  const scale = Math.min(1, LABEL_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function ocrImageSize(width, height) {
  return { width, height, scale: 1 };
}

// Token boxes measured on the OCR image, expressed in the kept image's pixels. Returns new objects; the input is untouched.
export function rescaleTokens(tokens, scale) {
  if (!Number.isFinite(scale) || scale <= 0 || scale === 1) return tokens;
  return tokens.map(token => (token.bbox ? {
    ...token,
    bbox: { x0: token.bbox.x0 / scale, y0: token.bbox.y0 / scale, x1: token.bbox.x1 / scale, y1: token.bbox.y1 / scale },
  } : token));
}
