// The reviewer desk's data model: plain objects in, rows out, no Firebase. Everything here
// tolerates partial or malformed input, because the rows come straight from live listeners.
import { candidatesFor } from "./catalog.js";

export const REASONS = Object.freeze({
  noItem: "Item not found.",
  own: "You saved this observation; a different reviewer must approve it.",
  decided: "Already decided.",
});

// A field from a document can be any type. Objects and arrays must not turn into "[object Object]".
const text = value => (typeof value === "string" ? value : value == null ? "" : typeof value === "object" || typeof value === "function" || typeof value === "symbol" ? `⟨${typeof value}⟩` : String(value));

// A Firestore Timestamp, a Date, a number, or nothing (a write whose server time is still pending).
export function millisOf(value) {
  if (value && typeof value.toMillis === "function") {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const isList = value => (Array.isArray(value) ? value.filter(entry => entry && typeof entry === "object") : []);

// Newest first. An observation without a server time yet is the newest, since it was just written.
function newestFirst(a, b) {
  const left = millisOf(a.receivedAt) ?? Infinity;
  const right = millisOf(b.receivedAt) ?? Infinity;
  if (left !== right) return right - left;
  return text(a.opId) < text(b.opId) ? -1 : text(a.opId) > text(b.opId) ? 1 : 0;
}

export function buildReviewModel({ item, observations, decisions, parts, uid } = {}) {
  const itemOk = item && typeof item === "object";
  const decisionByOp = new Map();
  for (const decision of isList(decisions)) if (typeof decision.opId === "string") decisionByOp.set(decision.opId, decision);
  const partRows = isList(parts);

  return isList(observations).slice().sort(newestFirst).map(observation => {
    const fields = {
      manufacturer: text(observation.manufacturer),
      partNumber: text(observation.partNumber),
      revision: text(observation.revision),
    };
    const decision = decisionByOp.get(observation.opId);
    const own = typeof uid === "string" && uid !== "" && observation.actorUid === uid;
    const stale = Boolean(itemOk) && Number.isFinite(observation.baseRevision) && Number.isFinite(item.revision) &&
      observation.baseRevision < item.revision;
    let reason = null;
    if (!itemOk) reason = REASONS.noItem;
    else if (own) reason = REASONS.own;
    else if (decision) reason = REASONS.decided;
    return {
      observation,
      opId: text(observation.opId),
      fields,
      status: decision ? "decided" : "pending",
      decision: decision ?? null,
      stale,
      own,
      catalogChanged: Boolean(itemOk) && typeof observation.catalogVersion === "string" && observation.catalogVersion !== item.catalogVersion,
      candidates: candidatesFor(fields, partRows),
      canApprove: reason === null,
      reason,
    };
  });
}
