import { buildShareableTokens, normalizeTokens } from "./redact.js";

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
    this.tokens = snapshotTokens(normalizeTokens(tokens));
    Object.freeze(this);
  }

  static has(value) {
    return value !== null && typeof value === "object" && #brand in value;
  }
}

export class ShareablePayload {
  #brand;

  /** @private */
  constructor(key, tokens, removed) {
    if (key !== access) throw new TypeError("Use makeShareablePayload.");
    this.tokens = snapshotTokens(tokens);
    this.crop = null;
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
 * @returns {ShareablePayload}
 */
export function makeShareablePayload(payload) {
  if (!PrivatePayload.has(payload)) throw new TypeError("Redaction requires a private payload.");
  const { tokens, removed } = buildShareableTokens(payload.tokens);
  return new ShareablePayload(access, tokens, removed);
}
