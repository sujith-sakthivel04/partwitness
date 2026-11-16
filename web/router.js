import { PrivatePayload, ShareablePayload } from "./privacy/payloads.js";

/**
 * @param {PrivatePayload | ShareablePayload} payload
 * @param {{nanoReady: boolean, online: boolean, reviewerAskedSecondOpinion?: boolean}} ctx
 */
export function route(payload, ctx) {
  if (PrivatePayload.has(payload)) return ctx.nanoReady ? "localOnly" : "MANUAL";
  if (!ShareablePayload.has(payload)) throw new TypeError("Unknown payload type.");
  if (payload.crop !== null) throw new TypeError("Reviewer crops cannot be routed to a model.");
  return ctx.reviewerAskedSecondOpinion && ctx.online ? "cloudFirst" : "hybridLocalFirst";
}
