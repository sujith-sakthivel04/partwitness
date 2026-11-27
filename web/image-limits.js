// Checks a picked image before it is decoded, so a wrong file, an empty file, a huge file or a
// decompression bomb gets a plain message instead of freezing the page. Pure: bytes in, verdict out.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_SIDE = 16_384;
export const MAX_PIXELS = 40_000_000;
const HEAD_BYTES = 1024 * 1024; // enough to find a JPEG's size marker behind large metadata

export class ImageProblem extends Error {
  constructor(message) {
    super(message);
    this.name = "ImageProblem";
  }
}

export const IMAGE_MESSAGES = Object.freeze({
  type: "Choose a PNG or JPEG label.",
  empty: "This file is empty. Choose a PNG or JPEG label.",
  tooBig: "This image is larger than 10 MB. Choose a smaller photo.",
  notImage: "This file is not a PNG or JPEG image.",
  gif: "This looks like a GIF, not a PNG or JPEG. Choose a PNG or JPEG label.",
  heic: "This looks like a HEIC photo (the iPhone default). Export it as JPEG or PNG, or set the camera to Most Compatible, then choose it again.",
  damaged: "This image looks damaged: its size could not be read.",
  undecodable: "This image could not be read. It may be damaged.",
  dimensions: (width, height) => `This image is too large to read safely (${width} × ${height} pixels). Use a photo under 40 megapixels.`,
});

const startsWith = (bytes, signature) => signature.every((value, index) => bytes[index] === value);

export function sniffImage(bytes) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  // ISO base media "ftyp" box with a HEIF brand: the iPhone default photo format, which browsers cannot decode here.
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp" && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(String.fromCharCode(...bytes.slice(8, 12)))) return "heic";
  return null;
}

const u16 = (bytes, at) => (bytes[at] << 8) | bytes[at + 1];
const u32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

// Width and height from the file header, or null when it cannot be found.
export function imageSize(bytes, kind) {
  if (kind === "png") {
    if (bytes.length < 24 || String.fromCharCode(...bytes.slice(12, 16)) !== "IHDR") return null;
    return { width: u32(bytes, 16), height: u32(bytes, 20) };
  }
  if (kind === "jpeg") {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) { at++; continue; }
      const marker = bytes[at + 1];
      if (marker === 0xff) { at++; continue; }
      if (SOF.has(marker)) return { height: u16(bytes, at + 5), width: u16(bytes, at + 7) };
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
      const length = u16(bytes, at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

export async function inspectImage(blob) {
  if (/^image\/(heic|heif)/.test(blob.type)) throw new ImageProblem(IMAGE_MESSAGES.heic);
  if (!["image/png", "image/jpeg"].includes(blob.type)) throw new ImageProblem(IMAGE_MESSAGES.type);
  if (blob.size === 0) throw new ImageProblem(IMAGE_MESSAGES.empty);
  if (blob.size > MAX_IMAGE_BYTES) throw new ImageProblem(IMAGE_MESSAGES.tooBig);
  const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
  const kind = sniffImage(head);
  if (kind === "gif") throw new ImageProblem(IMAGE_MESSAGES.gif);
  if (kind === "heic") throw new ImageProblem(IMAGE_MESSAGES.heic);
  if (!kind) throw new ImageProblem(IMAGE_MESSAGES.notImage);
  const size = imageSize(head, kind);
  if (!size || !size.width || !size.height) throw new ImageProblem(IMAGE_MESSAGES.damaged);
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) {
    throw new ImageProblem(IMAGE_MESSAGES.dimensions(size.width, size.height));
  }
  return { kind, ...size };
}
