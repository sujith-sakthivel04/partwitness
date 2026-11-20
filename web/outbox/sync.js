// Sync worker. The transport is injected so tests can inject faults:
//   transport.getObservation({ wid, itemId, opId }) -> { exists, payloadHash? }   (must read from the server)
//   transport.commit(row)                            -> resolves when the batch is committed
// Observation contents are never logged. Events carry opIds and codes only.
import { payloadHash } from "./hash.js";

export const LEASE_MS = 30_000;
export const COMMIT_TIMEOUT_MS = 15_000;
export const BACKOFF_CAP_MS = 60_000;
export const LOCK_NAME = "partwitness-sync";

export const REASONS = Object.freeze({
  collision: "opId collision",
  accessRemoved: "access removed",
  rules: "the server rejected this observation",
  integrity: "the saved copy failed its integrity check",
  quota: "the free daily limit was reached",
  otherIdentity: "it was captured under a different demo identity",
});

const TRANSIENT = new Set(["unavailable", "deadline-exceeded", "timeout", "network-request-failed"]);
export const isTransient = error => TRANSIENT.has(error?.code) || error?.name === "TimeoutError";
const isDenied = error => error?.code === "permission-denied";

// The text for an error that is neither transient nor a permission failure. Codes only.
const reasonFor = error => (error?.code === "resource-exhausted" ? REASONS.quota : String(error?.code ?? "unknown"));

export function backoffDelay(attempts, random = Math.random) {
  const ceiling = Math.min(BACKOFF_CAP_MS, 1000 * 2 ** attempts);
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

const passThroughLocks = { request: (_name, _options, callback) => callback({}) };

function withTimeout(promise, ms, setTimer, clearTimer) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimer(() => reject(Object.assign(new Error("Commit timed out."), { code: "timeout" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimer(timer));
}

export function createSyncWorker({
  outbox,
  transport,
  isOnline = () => globalThis.navigator?.onLine !== false,
  locks = globalThis.navigator?.locks ?? passThroughLocks,
  now = () => Date.now(),
  random = Math.random,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onEvent = () => {},
  getUid, // optional: the signed-in uid, or null when signed out
  leaseMs = LEASE_MS,
  commitTimeoutMs = COMMIT_TIMEOUT_MS,
}) {
  async function settleExisting(row, remote) {
    if (remote.payloadHash === row.payloadHash) {
      await outbox.markSynced(row.opId);
      return "SYNCED";
    }
    await outbox.markRejected(row.opId, REASONS.collision);
    return "REJECTED";
  }

  async function retryLater(row, lease) {
    const next = await outbox.markRetry(row.opId, now() + backoffDelay(row.attempts, random), lease);
    return next ? "PENDING" : "SKIPPED";
  }

  async function reject(row, reason, lease) {
    return (await outbox.markRejected(row.opId, reason, lease)) ? "REJECTED" : "SKIPPED";
  }

  // A permission-denied commit may mean a lost ack plus a duplicate create, a revoked
  // member, or a rules failure. Read the document back to tell them apart.
  async function afterDenied(row, lease) {
    let remote;
    try {
      remote = await transport.getObservation(row);
    } catch (error) {
      if (isTransient(error)) return retryLater(row, lease);
      if (isDenied(error)) return reject(row, REASONS.accessRemoved, lease);
      return reject(row, reasonFor(error), lease);
    }
    if (remote.exists) return settleExisting(row, remote);
    return reject(row, REASONS.rules, lease);
  }

  async function process(row) {
    const lease = row.leaseUntil;
    // The rules require actorUid to be the signed-in user. A row captured under an earlier
    // anonymous identity can never be written by this one: say so, keep it, never loop on it.
    if (getUid && row.observation?.actorUid !== getUid()) return reject(row, REASONS.otherIdentity, lease);
    if ((await payloadHash(row.observation)) !== row.payloadHash) return reject(row, REASONS.integrity, lease);
    try {
      const remote = await transport.getObservation(row);
      if (remote.exists) return await settleExisting(row, remote);
      await withTimeout(transport.commit(row), commitTimeoutMs, setTimer, clearTimer);
      await outbox.markSynced(row.opId);
      return "SYNCED";
    } catch (error) {
      if (isTransient(error)) return retryLater(row, lease);
      if (isDenied(error)) return afterDenied(row, lease);
      return reject(row, reasonFor(error), lease);
    }
  }

  async function pass() {
    const summary = { synced: 0, rejected: 0, retried: 0, skipped: 0, recovered: await outbox.recoverExpired(now()) };
    for (const due of await outbox.due(now())) {
      const row = await outbox.claim(due.opId, leaseMs, now());
      if (!row) { summary.skipped++; continue; }
      const outcome = await process(row);
      onEvent({ opId: row.opId, outcome });
      if (outcome === "SYNCED") summary.synced++;
      else if (outcome === "REJECTED") summary.rejected++;
      else if (outcome === "PENDING") {
        summary.retried++;
        break; // The network is likely down. Wait for the backoff instead of hammering it.
      } else summary.skipped++;
    }
    return summary;
  }

  return {
    // Runs one pass when online, holding the cross-tab lock. Returns null when it did not run.
    async run() {
      if (!isOnline()) return null;
      if (getUid && getUid() == null) return null; // signed out: rows wait on the device
      return locks.request(LOCK_NAME, { ifAvailable: true }, lock => (lock ? pass() : null));
    },
  };
}
