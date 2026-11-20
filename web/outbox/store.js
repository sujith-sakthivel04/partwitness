// Outbox and item cache storage. The backend interface is a named store with
// get/put/list/delete plus update(key, fn), an atomic read-modify-write that
// the sync lease relies on. Two backends: IndexedDB, and in-memory for tests.

export const OUTBOX = "outbox";
export const ITEMS_CACHE = "itemsCache";
const KEY_PATHS = { [OUTBOX]: "opId", [ITEMS_CACHE]: "itemId" };

export function createMemoryBackend(data = { [OUTBOX]: new Map(), [ITEMS_CACHE]: new Map() }) {
  const clone = value => (value === undefined ? undefined : structuredClone(value));
  return {
    store(name) {
      const rows = data[name];
      const keyPath = KEY_PATHS[name];
      return {
        async get(key) { return clone(rows.get(key)); },
        async put(value) { rows.set(value[keyPath], clone(value)); },
        async list() { return [...rows.values()].map(clone); },
        async delete(key) { rows.delete(key); },
        // fn runs synchronously, so no other call can interleave.
        async update(key, fn) {
          const next = fn(clone(rows.get(key)));
          if (next !== undefined) rows.set(key, clone(next));
          return clone(next);
        },
      };
    },
    close() {},
  };
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finished(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted."));
  });
}

export async function createIdbBackend({ name = "partwitness", idb = globalThis.indexedDB, openTimeoutMs = 8000 } = {}) {
  const db = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("Opening the database timed out."), { name: "TimeoutError" })), openTimeoutMs);
    let done = false;
    const settle = fn => value => { done = true; clearTimeout(timer); fn(value); };
    resolve = settle(resolve);
    reject = settle(reject);
    const open = idb.open(name, 1);
    open.onblocked = () => reject(Object.assign(new Error("The database is blocked by another tab."), { name: "BlockedError" }));
    open.onupgradeneeded = () => {
      for (const [store, keyPath] of Object.entries(KEY_PATHS)) open.result.createObjectStore(store, { keyPath });
    };
    // An open that finishes after we gave up must not leave a connection behind.
    open.onsuccess = () => { if (done) open.result.close(); else resolve(open.result); };
    open.onerror = () => reject(open.error);
  });
  return {
    store(storeName) {
      const run = async (mode, work) => {
        const tx = db.transaction(storeName, mode);
        const done = finished(tx);
        const result = await work(tx.objectStore(storeName));
        await done;
        return result;
      };
      return {
        get: key => run("readonly", store => request(store.get(key))),
        put: value => run("readwrite", store => request(store.put(value))).then(() => undefined),
        list: () => run("readonly", store => request(store.getAll())),
        delete: key => run("readwrite", store => request(store.delete(key))).then(() => undefined),
        // One readwrite transaction. The put happens inside the get's success
        // callback, so the read-modify-write is serialized against other tabs.
        update: (key, fn) => run("readwrite", store => new Promise((resolve, reject) => {
          const read = store.get(key);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            try {
              const next = fn(read.result);
              if (next !== undefined) store.put(next);
              resolve(next);
            } catch (error) {
              reject(error);
              try { read.transaction.abort(); } catch { /* already finished */ }
            }
          };
        })),
      };
    },
    close() { db.close(); },
  };
}

// A device clock can jump. A retry time further ahead than this is treated as due now, and a lease
// further ahead than a lease can last is treated as expired, so a wrong clock never stalls sync.
export const MAX_SKEW_MS = 5 * 60_000;
export const LEASE_MAX_MS = 60_000;

// What to tell the user when saving to the device fails. Never raw text from the browser.
const STORAGE_FAILURES = new Set(["InvalidStateError", "SecurityError", "UnknownError", "NotFoundError", "AbortError",
  "TransactionInactiveError", "DataError", "ConstraintError", "ReadOnlyError", "VersionError", "DataCloneError", "TimeoutError", "BlockedError"]);

export function describeStoreError(error) {
  if (error?.name === "QuotaExceededError") return "this device is out of storage space.";
  if (STORAGE_FAILURES.has(error?.name)) return "this browser could not write to its storage.";
  return String(error?.message ?? "unknown error"); // our own refusals (a limit, no item) already read as sentences
}

export const STATES = Object.freeze(["PENDING", "SYNCING", "SYNCED", "REJECTED"]);

const isDue = (row, at) => row.nextAttemptAt <= at || row.nextAttemptAt - at > MAX_SKEW_MS;
const leaseExpired = (row, at) => row.leaseUntil <= at || row.leaseUntil - at > LEASE_MAX_MS + MAX_SKEW_MS;

export function createOutbox(backend, { now = () => Date.now() } = {}) {
  const outbox = backend.store(OUTBOX);
  const items = backend.store(ITEMS_CACHE);
  const listeners = new Set();
  const changed = () => { for (const listener of listeners) listener(); };

  // Applies `change` to the row only when `allowed(row)` holds. Returns the new row or null.
  async function transition(opId, allowed, change) {
    const next = await outbox.update(opId, row => (row && allowed(row) ? { ...row, ...change(row) } : undefined));
    if (next) changed();
    return next ?? null;
  }

  return {
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async enqueue({ opId, wid, itemId, observation, cropBytes = null, payloadHash }) {
      const row = {
        opId, wid, itemId, observation, cropBytes, payloadHash,
        state: "PENDING", reason: null, attempts: 0, nextAttemptAt: 0, leaseUntil: null, createdAt: now(),
      };
      if ([opId, wid, itemId, observation, payloadHash].some(value => value === undefined)) {
        throw new TypeError("Incomplete outbox row.");
      }
      if (await outbox.get(opId)) throw new Error("Duplicate opId in outbox.");
      await outbox.put(row);
      changed();
      return row;
    },

    get: opId => outbox.get(opId),

    async list() {
      return (await outbox.list()).sort((a, b) => a.createdAt - b.createdAt || (a.opId < b.opId ? -1 : 1));
    },

    async due(at = now()) {
      return (await this.list()).filter(row => row.state === "PENDING" && isDue(row, at));
    },

    // Atomic lease. Returns the leased row, or null when someone else holds it or it is not due.
    claim(opId, leaseMs, at = now()) {
      return transition(opId,
        row => row.state === "PENDING" && isDue(row, at),
        () => ({ state: "SYNCING", leaseUntil: at + leaseMs }));
    },

    // SYNCING rows whose lease ran out go back to PENDING. Returns how many.
    async recoverExpired(at = now()) {
      let count = 0;
      for (const row of await outbox.list()) {
        if (row.state !== "SYNCING" || !leaseExpired(row, at)) continue;
        const next = await transition(row.opId,
          current => current.state === "SYNCING" && leaseExpired(current, at),
          () => ({ state: "PENDING", leaseUntil: null }));
        if (next) count++;
      }
      return count;
    },

    // SYNCED is final. Other results only apply to a row that is still SYNCING or PENDING.
    markSynced: opId => transition(opId, row => row.state !== "SYNCED",
      () => ({ state: "SYNCED", reason: null, leaseUntil: null })),
    // With a lease token, the change applies only while that exact lease is still held.
    markRejected: (opId, reason, lease) => transition(opId,
      row => (row.state === "SYNCING" || row.state === "PENDING") && (lease === undefined || row.leaseUntil === lease),
      () => ({ state: "REJECTED", reason, leaseUntil: null })),
    markRetry: (opId, nextAttemptAt, lease) => transition(opId,
      row => row.state === "SYNCING" && (lease === undefined || row.leaseUntil === lease),
      row => ({ state: "PENDING", attempts: row.attempts + 1, nextAttemptAt, leaseUntil: null })),
    retryNow: opId => transition(opId, row => row.state === "REJECTED",
      () => ({ state: "PENDING", reason: null, attempts: 0, nextAttemptAt: 0, leaseUntil: null })),

    async replaceItems(list, seenAt = now()) {
      const keep = new Set(list.map(item => item.itemId));
      for (const cached of await items.list()) if (!keep.has(cached.itemId)) await items.delete(cached.itemId);
      for (const { itemId, revision, catalogVersion, partId = null } of list) {
        await items.put({ itemId, revision, catalogVersion, partId, seenAt });
      }
      changed();
    },
    getItem: itemId => items.get(itemId),
    async listItems() {
      return (await items.list()).sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
    },
  };
}
