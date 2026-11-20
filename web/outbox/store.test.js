import { IDBFactory } from "fake-indexeddb";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { LEASE_MAX_MS, MAX_SKEW_MS, createIdbBackend, createMemoryBackend, createOutbox, describeStoreError } from "./store.js";

const base = (opId, extra = {}) => ({
  opId, wid: "demo", itemId: "item-1", observation: { opId, manufacturer: "ACME" },
  cropBytes: null, payloadHash: "a".repeat(64), ...extra,
});

const backends = {
  memory: async () => ({ backend: createMemoryBackend() }),
  indexeddb: async () => {
    const idb = new IDBFactory();
    return { backend: await createIdbBackend({ name: "t", idb }), reopen: () => createIdbBackend({ name: "t", idb }) };
  },
};

for (const [name, make] of Object.entries(backends)) {
  describe(`outbox on ${name}`, () => {
    test("enqueue stores a PENDING row and lists in createdAt order", async () => {
      const { backend } = await make();
      let t = 100;
      const outbox = createOutbox(backend, { now: () => t });
      await outbox.enqueue(base("b"));
      t = 50;
      await outbox.enqueue(base("a"));
      const rows = await outbox.list();
      assert.deepEqual(rows.map(row => row.opId), ["a", "b"]);
      assert.equal(rows[0].state, "PENDING");
      assert.equal(rows[0].attempts, 0);
      await assert.rejects(outbox.enqueue(base("a")), /Duplicate/);
    });

    test("claim is atomic: only one of two concurrent claims wins", async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 1000 });
      await outbox.enqueue(base("a"));
      const results = await Promise.all([outbox.claim("a", 30_000), outbox.claim("a", 30_000)]);
      assert.equal(results.filter(Boolean).length, 1);
      const row = await outbox.get("a");
      assert.equal(row.state, "SYNCING");
      assert.equal(row.leaseUntil, 31_000);
    });

    test("claim respects nextAttemptAt", async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 1000 });
      await outbox.enqueue(base("a"));
      await outbox.claim("a", 1000);
      await outbox.markRetry("a", 5000);
      assert.equal(await outbox.claim("a", 1000, 4999), null);
      assert.ok(await outbox.claim("a", 1000, 5000));
      assert.equal((await outbox.get("a")).attempts, 1);
    });

    test("recoverExpired returns only expired leases to PENDING", async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 0 });
      await outbox.enqueue(base("a"));
      await outbox.enqueue(base("b"));
      await outbox.claim("a", 100);
      await outbox.claim("b", 500);
      assert.equal(await outbox.recoverExpired(200), 1);
      assert.equal((await outbox.get("a")).state, "PENDING");
      assert.equal((await outbox.get("b")).state, "SYNCING");
    });

    test("SYNCED is final; REJECTED can be retried", async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 0 });
      await outbox.enqueue(base("a"));
      await outbox.claim("a", 100);
      await outbox.markSynced("a");
      assert.equal(await outbox.markRejected("a", "x"), null);
      assert.equal(await outbox.markRetry("a", 9), null);
      assert.equal((await outbox.get("a")).state, "SYNCED");

      await outbox.enqueue(base("b"));
      await outbox.claim("b", 100);
      await outbox.markRejected("b", "access removed");
      assert.equal((await outbox.get("b")).reason, "access removed");
      await outbox.retryNow("b");
      const row = await outbox.get("b");
      assert.equal(row.state, "PENDING");
      assert.equal(row.reason, null);
    });

    test("replaceItems keeps the latest snapshot only", async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 42 });
      await outbox.replaceItems([{ itemId: "i1", revision: 7, catalogVersion: "v1" }, { itemId: "i2", revision: 3, catalogVersion: "v1", partId: "p1" }]);
      await outbox.replaceItems([{ itemId: "i2", revision: 4, catalogVersion: "v1", partId: "p1" }]);
      assert.deepEqual(await outbox.listItems(), [{ itemId: "i2", revision: 4, catalogVersion: "v1", partId: "p1", seenAt: 42 }]);
    });
  });
}

test("indexeddb: rows and crop bytes survive closing and reopening the store", async () => {
  const { backend, reopen } = await backends.indexeddb();
  const outbox = createOutbox(backend);
  await outbox.enqueue(base("a", { cropBytes: new Uint8Array([1, 2, 3]) }));
  backend.close();
  const row = await createOutbox(await reopen()).get("a");
  assert.equal(row.state, "PENDING");
  assert.deepEqual([...row.cropBytes], [1, 2, 3]);
});

describe("a wrong device clock never stalls the outbox", () => {
  for (const [name, make] of Object.entries(backends)) {
    test(`${name}: a retry time far in the future is due now; a near one still waits`, async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 1000 });
      await outbox.enqueue(base("far"));
      await outbox.claim("far", 1000);
      await outbox.markRetry("far", 1000 + 365 * 24 * 3600 * 1000); // set while the clock was a year ahead
      assert.deepEqual((await outbox.due(1000)).map(row => row.opId), ["far"]);
      assert.ok(await outbox.claim("far", 1000, 1000), "and it can be claimed");

      await outbox.markRetry("far", 1000 + 30_000);
      assert.deepEqual(await outbox.due(1000), [], "a normal backoff still waits");
      assert.deepEqual((await outbox.due(1000 + MAX_SKEW_MS + 31_000)).map(row => row.opId), ["far"]);
      await outbox.claim("far", 1000, 1000 + 30_000);
      await outbox.markRetry("far", 1000 + MAX_SKEW_MS + 1000);
      assert.equal((await outbox.due(1000)).length, 1, "a retry just past the skew allowance is due");
    });

    test(`${name}: a lease written by a clock that jumped is recovered, a live one is not`, async () => {
      const { backend } = await make();
      const outbox = createOutbox(backend, { now: () => 0 });
      await outbox.enqueue(base("jumped"));
      await outbox.enqueue(base("live"));
      await outbox.claim("jumped", 30_000, 10 * 365 * 24 * 3600 * 1000); // claimed with the clock ten years ahead
      await outbox.claim("live", 30_000, 0);
      assert.equal(await outbox.recoverExpired(1000), 1);
      assert.equal((await outbox.get("jumped")).state, "PENDING");
      assert.equal((await outbox.get("live")).state, "SYNCING");
      assert.equal(LEASE_MAX_MS >= 30_000, true, "a normal 30 s lease is never mistaken for a jumped one");
    });
  }
});

describe("storage faults", () => {
  test("a failing write leaves no ghost row, and reopening the database shows none", async () => {
    const idb = new IDBFactory();
    const real = await createIdbBackend({ name: "q", idb });
    const quota = Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
    const failing = { store: name => ({ ...real.store(name), put: async () => { throw quota; } }), close() {} };
    const outbox = createOutbox(failing, { now: () => 1 });
    await assert.rejects(outbox.enqueue(base("a", { cropBytes: new Uint8Array(1000) })), error => error === quota);
    assert.deepEqual(await outbox.list(), []);
    real.close();
    const reopened = createOutbox(await createIdbBackend({ name: "q", idb }));
    assert.deepEqual(await reopened.list(), [], "no ghost row after a reload");
  });

  test("a rejected enqueue does not notify listeners as if something was saved", async () => {
    const failing = { store: name => ({ ...createMemoryBackend().store(name), put: async () => { throw new Error("x"); } }), close() {} };
    const outbox = createOutbox(failing);
    let notified = 0;
    outbox.onChange(() => notified++);
    await assert.rejects(outbox.enqueue(base("a")));
    assert.equal(notified, 0);
  });

  test("opening fails fast when IndexedDB does not exist, is blocked, or never answers", async () => {
    await assert.rejects(createIdbBackend({ idb: undefined }), TypeError);
    const never = { open: () => ({}) }; // a request that never fires anything
    const started = Date.now();
    await assert.rejects(createIdbBackend({ idb: never, openTimeoutMs: 30 }), error => error.name === "TimeoutError");
    assert.ok(Date.now() - started < 1000);
    const blocked = { open: () => { const request = {}; setTimeout(() => request.onblocked?.(), 5); return request; } };
    await assert.rejects(createIdbBackend({ idb: blocked }), error => error.name === "BlockedError");
    const throwing = { open: () => { throw Object.assign(new Error("denied"), { name: "SecurityError" }); } };
    await assert.rejects(createIdbBackend({ idb: throwing }), error => error.name === "SecurityError");
  });

  test("a database that opens after the timeout is closed again, not leaked", async () => {
    let closed = 0;
    const request = {};
    const late = { open: () => request };
    await assert.rejects(createIdbBackend({ idb: late, openTimeoutMs: 10 }), error => error.name === "TimeoutError");
    request.result = { close: () => { closed++; } };
    request.onsuccess();
    assert.equal(closed, 1);
  });

  test("describeStoreError gives the user a sentence and never raw browser text", () => {
    assert.equal(describeStoreError(Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" })), "this device is out of storage space.");
    assert.equal(describeStoreError(Object.assign(new Error("secret internals"), { name: "InvalidStateError" })), "this browser could not write to its storage.");
    assert.equal(describeStoreError(Object.assign(new Error("x"), { name: "SecurityError" })), "this browser could not write to its storage.");
    assert.equal(describeStoreError(new RangeError("manufacturer must be text of at most 60 characters.")), "manufacturer must be text of at most 60 characters.");
    assert.equal(describeStoreError(new Error("Choose an item first.")), "Choose an item first.");
    assert.equal(describeStoreError(undefined), "unknown error");
  });
});
