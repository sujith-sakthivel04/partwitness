// Approval as one transaction. The rules are the enforcement point (see firestore.rules):
// this module only makes the writes the rules will accept, and turns failures into messages.
// The decision doc is the receipt, and its id is the deterministic commandId, so a retry after
// a lost acknowledgement finds its own decision and writes nothing.
import { doc, getDoc, runTransaction, serverTimestamp } from "firebase/firestore";
import { canonicalJson, sha256Hex } from "./outbox/hash.js";
import { backoffDelay } from "./outbox/sync.js";
import { MESSAGES } from "./session.js";
import { visibleText } from "./visible-text.js";

export const MAX_RETRIES = 3;
const TRANSIENT = new Set(["unavailable", "deadline-exceeded"]);

export const APPROVE_MESSAGES = Object.freeze({
  approved: "Approved.",
  offline: "Approving needs a connection",
  self: "You saved this observation; a different reviewer must approve it.",
  denied: "Only reviewers can approve.",
});

// These quote revision numbers from documents, so a hostile value shows as visible markers, capped.
const num = value => visibleText(value, { max: 12 });
export const revisionMessage = current => `Item changed to version ${num(current)}. Review again?`;
export const staleMessage = (base, current) => `Based on version ${num(base)}, current is ${num(current)}. Confirm against the current version.`;

export class ApproveError extends Error {
  constructor(reason, details = {}) {
    super(reason);
    this.name = "ApproveError";
    this.reason = reason;
    Object.assign(this, details);
  }
}

// First 32 hex characters of SHA-256 over the canonical JSON of the command.
export async function commandIdFor({ wid, itemId, opId, decidedPartId, expectedItemRevision }) {
  const hex = await sha256Hex(canonicalJson({ wid, itemId, opId, decidedPartId, expectedItemRevision }));
  return hex.slice(0, 32);
}

// A result from approve(), or an error it threw, as text for the reviewer.
export function approveMessage(outcome) {
  if (!(outcome instanceof Error)) return APPROVE_MESSAGES.approved;
  if (outcome.reason === "revision") return revisionMessage(outcome.currentRevision);
  if (outcome.reason === "stale") return staleMessage(outcome.baseRevision, outcome.currentRevision);
  if (outcome.reason === "self") return APPROVE_MESSAGES.self;
  if (outcome.reason === "offline") return APPROVE_MESSAGES.offline;
  if (outcome.code === "resource-exhausted") return MESSAGES.quota;
  if (outcome.code === "permission-denied") return APPROVE_MESSAGES.denied;
  if (outcome.reason === "already-exists") return "This approval was already made with different values.";
  return `Could not approve: ${typeof outcome.code === "string" ? outcome.code : outcome.reason ?? "unknown"}`;
}

const sleepFor = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function approve(
  { db, uid, wid, itemId, opId, decidedPartId, expectedItemRevision, confirmStale = false },
  {
    run = runTransaction, docRef = doc, read = getDoc, now = serverTimestamp, sleep = sleepFor, random = Math.random,
    isOnline = () => globalThis.navigator?.onLine !== false,
  } = {},
) {
  if (!isOnline()) throw new ApproveError("offline");
  const decisionId = await commandIdFor({ wid, itemId, opId, decidedPartId, expectedItemRevision });
  const itemPath = `workspaces/${wid}/items/${itemId}`;

  const decisionRef = docRef(db, `${itemPath}/decisions/${decisionId}`);
  const itemRef = docRef(db, itemPath);
  const obsRef = docRef(db, `${itemPath}/observations/${opId}`);

  // A decision under our commandId. Ours: it is the receipt. Different values: the id is taken.
  function receiptFrom(decision) {
    if (decision.opId !== opId || decision.decidedPartId !== decidedPartId || decision.fromRevision !== expectedItemRevision) {
      throw new ApproveError("already-exists");
    }
    // The same choice, made by someone else first, means the item has moved on for this reviewer.
    if (decision.actorUid !== uid) throw new ApproveError("revision", { currentRevision: decision.toRevision });
    return { decisionId, decision, receipt: true };
  }

  const attempt = () => run(db, async tx => {
    // 1. Lost ack or double click: our own decision is already there. Write nothing.
    const existing = await tx.get(decisionRef);
    if (existing.exists()) return receiptFrom(existing.data());

    // 2. The reviewer decided against a specific revision.
    const itemSnap = await tx.get(itemRef);
    if (!itemSnap.exists()) throw new ApproveError("not-found");
    const item = itemSnap.data();
    if (item.revision !== expectedItemRevision) throw new ApproveError("revision", { currentRevision: item.revision });

    // 3. No self-approval, and a stale observation needs an explicit confirmation from the UI.
    const obsSnap = await tx.get(obsRef);
    if (!obsSnap.exists()) throw new ApproveError("not-found");
    const observation = obsSnap.data();
    if (observation.actorUid === uid) throw new ApproveError("self");
    const stale = observation.baseRevision < item.revision;
    if (stale && !confirmStale) {
      throw new ApproveError("stale", { baseRevision: observation.baseRevision, currentRevision: item.revision });
    }

    // 4. The decision and the item move together or not at all.
    const decision = {
      opId, decidedPartId, catalogVersion: item.catalogVersion,
      fromRevision: item.revision, toRevision: item.revision + 1,
      actorUid: uid, observationActorUid: observation.actorUid, stale,
    };
    tx.set(decisionRef, { ...decision, decidedAt: now() });
    tx.update(itemRef, { revision: item.revision + 1, partId: decidedPartId, lastDecisionId: decisionId, state: "DECIDED" });
    return { decisionId, decision, receipt: false };
  });

  // The rules judge a write at commit time. When another reviewer commits first, our commit is
  // denied (the item is no longer at the revision we read) instead of being retried. Read back
  // to tell that apart from a real permission failure. This is a diagnosis, never a retry.
  async function diagnoseDenied(error) {
    try {
      const decision = await read(decisionRef);
      if (decision.exists()) return receiptFrom(decision.data());
      const item = await read(itemRef);
      if (item.exists() && item.data().revision !== expectedItemRevision) {
        throw new ApproveError("revision", { currentRevision: item.data().revision });
      }
    } catch (diagnosis) {
      if (diagnosis instanceof ApproveError) throw diagnosis;
    }
    throw error;
  }

  for (let tries = 0; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (error?.code === "permission-denied") return diagnoseDenied(error);
      // Only transient network errors are retried, with the same commandId. Permission failures
      // and the reasons above are final.
      if (!TRANSIENT.has(error?.code) || tries >= MAX_RETRIES) throw error;
      await sleep(backoffDelay(tries, random));
    }
  }
}
