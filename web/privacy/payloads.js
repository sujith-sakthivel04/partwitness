import { redactTokens } from "./redact.js";
import { makeRedactedCrop } from "./crop.js";

const access = Symbol("payload construction");

/** @typedef {{text: string, confidence?: number, lineIndex?: number, bbox?: {x0: number, y0: number, x1: number, y1: number}}} Token */

function snapshotTokens(tokens) {
  return Object.freeze(tokens.map(({ text, confidence, lineIndex, bbox }) => Object.freeze({
    text, confidence, lineIndex,
    ...(bbox && { bbox: Object.freeze({ x0: bbox.x0, y0: bbox.y0, x1: bbox.x1, y1: bbox.y1 }) }),
  })));
}

export class PrivatePayload {
  #brand;

  /** @private */
  constructor(key, image, tokens) {
    if (key !== access) throw new TypeError("Use makePrivatePayload.");
    this.image = image;
    this.tokens = snapshotTokens(tokens);
    Object.freeze(this);
  }

  static has(value) {
    return value !== null && typeof value === "object" && #brand in value;
  }
}

export class ShareablePayload {
  #brand;

  /** @private */
  constructor(key, tokens, crop, removed) {
    if (key !== access) throw new TypeError("Use makeShareablePayload.");
    this.tokens = snapshotTokens(tokens);
    this.crop = crop;
    this.removed = Object.freeze(removed.map(entry => Object.freeze(entry)));
    Object.freeze(this);
  }

  static has(value) {
    return value !== null && typeof value === "object" && #brand in value;
  }
}

for (const Payload of [PrivatePayload, ShareablePayload]) {
  Object.freeze(Payload.prototype);
  Object.freeze(Payload);
}

/** @param {Blob} image @param {Token[]} tokens @returns {PrivatePayload} */
export function makePrivatePayload(image, tokens) {
  if (!(image instanceof Blob)) throw new TypeError("A private payload requires an image Blob.");
  return new PrivatePayload(access, image, tokens);
}

/**
 * @param {PrivatePayload} payload
 * @param {{includeCrop?: boolean, serialPattern?: RegExp}} [options]
 * @returns {Promise<ShareablePayload>}
 */
export async function makeShareablePayload(payload, { includeCrop = false, serialPattern } = {}) {
  if (!PrivatePayload.has(payload)) throw new TypeError("Redaction requires a private payload.");
  const { tokens, removed } = redactTokens(payload.tokens, serialPattern);
  const serialBoxes = removed.map(({ index }) => payload.tokens[index].bbox);
  const crop = includeCrop ? await makeRedactedCrop(payload.image, payload.tokens, serialBoxes) : undefined;
  return new ShareablePayload(access, tokens, crop, removed);
}
