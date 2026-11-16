import { IDBFactory } from "fake-indexeddb";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createIdbBackend, createMemoryBackend, createOutbox } from "./store.js";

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
