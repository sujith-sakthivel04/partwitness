// Tests for the runtime wiring (outbox/runtime-core.js) with every Firebase call faked: the
// listeners, the timer, the online trigger and cleanup. Closes the M-E2 gap that this wiring was
// only ever exercised by hand.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime, TIMER_MS } from "./runtime-core.js";
import { hints } from "./hints.js";
import { createMemoryBackend, createOutbox } from "./store.js";
import { createSession, describeListenerError } from "../session.js";

const flush = () => new Promise(setImmediate);
const unconfigured = Object.freeze({ state: { kind: "unconfigured" }, describe: () => ({ text: "Sync is not configured.", buttons: [] }) });

function fakes({ unconfigured: noConfig = false, useEmulators = false, openFails = null, workerRun } = {}) {
  const log = {
    emulators: 0, appChecks: 0, signIns: 0, runs: 0, workerOptions: null, intervals: [], cleared: [],
    handlers: new Map(), removed: [], snapshots: [], authCallbacks: [], sets: [], updates: [], changes: 0, hintWrites: [],
  };
  const auth = { currentUser: null };
  const firebase = {
    useEmulators,
    app: () => { if (noConfig) throw new Error("Firebase is not configured."); return { name: "app" }; },
    auth: () => auth,
    firestore: () => ({ name: "db" }),
    connectEmulators: () => { log.emulators++; },
    initAppCheck: () => { log.appChecks++; },
    signInAnonymously: async () => { log.signIns++; },
    onAuthStateChanged: (_auth, callback) => {
      const entry = { callback, stopped: false };
      log.authCallbacks.push(entry);
      return () => { entry.stopped = true; };
    },
    onSnapshot: (ref, onNext, onError) => {
      const entry = { ref, onNext, onError, stopped: false };
      log.snapshots.push(entry);
      return () => { entry.stopped = true; };
    },
    doc: (_db, path) => ({ path }),
    collection: (_db, path) => ({ path, collection: true }),
    setDoc: async (ref, data) => { log.sets.push([ref.path, data]); },
    updateDoc: async (ref, data) => { log.updates.push([ref.path, data]); },
  };
  const deps = {
    openStorage: async () => { if (openFails) throw openFails; return createMemoryBackend(); },
    createOutbox,
    createSyncWorker: options => {
      log.workerOptions = options;
      return { run: async () => { log.runs++; return workerRun?.(); } };
    },
    createTransport: db => ({ db }),
    createSession, describeListenerError,
    firebase, workspaceId: "demo", isAppCheckRejection: () => false, appCheckMessage: "app check",
    hints: { read: () => undefined, write: (uid, member) => log.hintWrites.push([uid, member]) },
    unconfiguredSession: unconfigured,
    timers: { setInterval: (fn, ms) => { log.intervals.push({ fn, ms }); return log.intervals.length; }, clearInterval: id => log.cleared.push(id) },
    events: {
      add: (name, fn) => log.handlers.set(name, fn),
      remove: (name, fn) => { if (log.handlers.get(name) === fn) log.handlers.delete(name); log.removed.push(name); },
    },
  };
  const start = () => createRuntime({ onChange: () => { log.changes++; }, deps });
  const find = path => log.snapshots.filter(s => s.ref.path === path && !s.stopped).at(-1);
  const signIn = uid => { auth.currentUser = uid ? { uid } : null; for (const entry of log.authCallbacks.filter(e => !e.stopped)) entry.callback(auth.currentUser); };
  // Become a reviewer or technician member of the open demo.
  const joinAs = async (uid, role = "technician") => {
    signIn(uid);
    const meta = { fromCache: false };
    find(`workspaces/demo/members/${uid}`).onNext({ exists: () => true, data: () => ({ active: true, role }), metadata: meta });
    find("config/demo").onNext({ exists: () => true, data: () => ({ joinOpen: true }), metadata: meta });
    await flush();
  };
  return { log, auth, firebase, deps, start, find, signIn, joinAs };
}

describe("runtime wiring", () => {
  test("not configured: the page still works, saving stays on the device, nothing else starts", async () => {
    const f = fakes({ unconfigured: true });
    const runtime = await f.start();
    assert.equal(runtime.syncAvailable, false);
    assert.equal(runtime.db, null);
    assert.equal(runtime.uid(), null);
    assert.equal(runtime.session.state.kind, "unconfigured");
    assert.equal(runtime.itemsError(), null);
    assert.equal(f.log.intervals.length, 0);
    assert.equal(f.log.handlers.size, 0);
    await runtime.outbox.enqueue({ opId: "o", wid: "demo", itemId: "i", observation: { actorUid: "u" }, payloadHash: "h" });
    assert.equal((await runtime.outbox.list()).length, 1);
    assert.doesNotThrow(() => runtime.dispose());
  });

  test("storage that cannot open rejects, so the page can say observations cannot be saved here", async () => {
    const failure = Object.assign(new Error("denied"), { name: "SecurityError" });
    await assert.rejects(fakes({ openFails: failure }).start(), error => error === failure);
  });

  test("real mode starts App Check and does not touch the emulators; emulator mode is the reverse", async () => {
    const real = fakes();
    await real.start();
    assert.deepEqual([real.log.appChecks, real.log.emulators], [1, 0]);
    const emulated = fakes({ useEmulators: true });
    await emulated.start();
    assert.deepEqual([emulated.log.appChecks, emulated.log.emulators], [0, 1]);
  });

  test("the sync worker gets the transport and the live signed-in uid", async () => {
    const f = fakes();
    const runtime = await f.start();
    assert.deepEqual(f.log.workerOptions.transport, { db: { name: "db" } });
    assert.equal(f.log.workerOptions.getUid(), null);
    f.signIn("u1");
    assert.equal(f.log.workerOptions.getUid(), "u1");
    assert.equal(runtime.uid(), "u1");
    f.signIn(null);
    assert.equal(f.log.workerOptions.getUid(), null);
  });

  test("signing in starts the member and config/demo listeners for that uid, and nothing else yet", async () => {
    const f = fakes();
    await f.start();
    f.signIn("u1");
    assert.deepEqual(f.log.snapshots.map(s => s.ref.path).sort(), ["config/demo", "workspaces/demo/members/u1"]);
  });

  test("the items listener starts only once the user is a member, on the workspace's items", async () => {
    const f = fakes();
    await f.start();
    await f.joinAs("u1");
    const items = f.find("workspaces/demo/items");
    assert.ok(items?.ref.collection);
  });

  test("an items snapshot from the cache is ignored; a server snapshot fills the cache; an error is shown and then cleared", async () => {
    const f = fakes();
    const runtime = await f.start();
    await f.joinAs("u1");
    const items = f.find("workspaces/demo/items");
    const snapshot = (docs, fromCache) => ({ metadata: { fromCache }, docs: docs.map(([id, data]) => ({ id, data: () => data })) });
    items.onNext(snapshot([["item-1", { revision: 7, catalogVersion: "v1" }]], true));
    assert.deepEqual(await runtime.outbox.listItems(), []);
    items.onNext(snapshot([["item-1", { revision: 7, catalogVersion: "v1", partId: "p1" }], ["item-2", { revision: 3, catalogVersion: "v1" }]], false));
    await flush();
    assert.deepEqual((await runtime.outbox.listItems()).map(i => [i.itemId, i.revision, i.partId]), [["item-1", 7, "p1"], ["item-2", 3, null]]);

    const before = f.log.changes;
    items.onError({ code: "resource-exhausted" });
    assert.equal(runtime.itemsError(), "The free daily limit was reached. Try again tomorrow.");
    assert.ok(f.log.changes > before, "the page is told, so it can show the error");
    items.onNext(snapshot([["item-1", { revision: 8, catalogVersion: "v1" }]], false));
    assert.equal(runtime.itemsError(), null);
  });

  test("member and demo snapshots carry fromCache through to the session", async () => {
    const f = fakes();
    const runtime = await f.start();
    f.signIn("u1");
    f.find("workspaces/demo/members/u1").onNext({ exists: () => false, data: () => undefined, metadata: { fromCache: true } });
    assert.equal(runtime.session.state.kind, "loading", "an empty cache snapshot proves nothing");
    f.find("workspaces/demo/members/u1").onNext({ exists: () => false, data: () => undefined, metadata: { fromCache: false } });
    f.find("config/demo").onNext({ exists: () => true, data: () => ({ joinOpen: true }), metadata: { fromCache: false } });
    assert.equal(runtime.session.state.kind, "noMembership");
  });

  test("a join is a setDoc and a role switch is an updateDoc on the uid's member doc", async () => {
    const f = fakes();
    const runtime = await f.start();
    f.signIn("u1");
    f.find("workspaces/demo/members/u1").onNext({ exists: () => false, data: () => undefined, metadata: { fromCache: false } });
    f.find("config/demo").onNext({ exists: () => true, data: () => ({ joinOpen: true }), metadata: { fromCache: false } });
    await runtime.session.join("technician");
    assert.deepEqual(f.log.sets, [["workspaces/demo/members/u1", { active: true, role: "technician", source: "self-join" }]]);
    f.find("workspaces/demo/members/u1").onNext({ exists: () => true, data: () => ({ active: true, role: "technician" }), metadata: { fromCache: false } });
    await runtime.session.join("reviewer");
    assert.deepEqual(f.log.updates, [["workspaces/demo/members/u1", { role: "reviewer" }]]);
    assert.equal(f.log.sets.length, 1, "a switch never creates");
    f.signIn(null); // signed out: Try the demo calls anonymous sign-in, and only on a click
    assert.equal(f.log.signIns, 0);
    await runtime.session.signIn();
    assert.equal(f.log.signIns, 1);
  });
});

describe("the timer and the online trigger", () => {
  test("the timer runs every 5 seconds", async () => {
    const f = fakes();
    await f.start();
    assert.equal(f.log.intervals.length, 1);
    assert.equal(f.log.intervals[0].ms, TIMER_MS);
    assert.equal(TIMER_MS, 5000);
    assert.ok(f.log.handlers.has("online"));
  });

  test("nothing syncs before the user has joined, whatever fires", async () => {
    const f = fakes();
    await f.start();
    f.log.intervals[0].fn();
    f.log.handlers.get("online")();
    f.signIn("u1");
    f.log.intervals[0].fn();
    await flush();
    assert.equal(f.log.runs, 0);
  });

  test("once a member, the timer and the online event each run the worker", async () => {
    const f = fakes();
    await f.start();
    await f.joinAs("u1");
    const before = f.log.runs; // entering member triggers one run
    assert.equal(before, 1);
    await f.log.intervals[0].fn();
    assert.equal(f.log.runs, before + 1);
    await f.log.handlers.get("online")();
    assert.equal(f.log.runs, before + 2);
  });

  test("an inactive member still syncs, so a queued row ends REJECTED with a clear reason", async () => {
    const f = fakes();
    await f.start();
    f.signIn("u1");
    f.find("workspaces/demo/members/u1").onNext({ exists: () => true, data: () => ({ active: false, role: "technician" }), metadata: { fromCache: false } });
    await f.log.intervals[0].fn();
    assert.equal(f.log.runs, 1);
  });

  test("triggers while a run is in progress never overlap: they collapse into one more run", async () => {
    let release;
    let running = 0;
    let maxRunning = 0;
    const f = fakes({ workerRun: () => new Promise(resolve => {
      running++; maxRunning = Math.max(maxRunning, running);
      release = () => { running--; resolve(); };
    }) });
    await f.start();
    await f.joinAs("u1"); // run 1 starts and waits
    const tick = f.log.intervals[0].fn;
    tick(); tick(); tick(); f.log.handlers.get("online")();
    await flush();
    assert.equal(f.log.runs, 1);
    release();
    await flush();
    assert.equal(f.log.runs, 2, "exactly one follow-up run");
    release();
    await flush();
    assert.equal(maxRunning, 1);
    assert.equal(f.log.runs, 2);
  });

  test("a worker that throws does not stop later triggers, and the page is told", async () => {
    let fail = true;
    const f = fakes({ workerRun: () => { if (fail) throw new Error("boom"); } });
    await f.start();
    await f.joinAs("u1");
    const changes = f.log.changes;
    fail = false;
    await f.log.intervals[0].fn();
    assert.ok(f.log.runs >= 2);
    assert.ok(f.log.changes > changes);
  });
});

describe("cleanup", () => {
  test("dispose clears the timer, removes the online listener, stops every listener and ends triggering", async () => {
    const f = fakes();
    const runtime = await f.start();
    await f.joinAs("u1");
    const runs = f.log.runs;
    runtime.dispose();
    assert.deepEqual(f.log.cleared, [1]);
    assert.ok(f.log.removed.includes("online"));
    assert.equal(f.log.handlers.has("online"), false);
    assert.ok(f.log.authCallbacks.every(entry => entry.stopped), "auth listener stopped");
    assert.ok(f.log.snapshots.every(entry => entry.stopped), "member, config and items listeners stopped");
    await runtime.trigger();
    assert.equal(f.log.runs, runs, "a trigger after dispose does nothing");
  });

  test("dispose twice is harmless", async () => {
    const f = fakes();
    const runtime = await f.start();
    runtime.dispose();
    assert.doesNotThrow(() => runtime.dispose());
  });
});

describe("blocked browser storage never breaks the member hint", () => {
  const broken = { getItem() { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); }, setItem() { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); } };

  test("reading and writing a hint with throwing storage does nothing and does not throw", () => {
    assert.equal(hints.read("u1", broken), undefined);
    assert.doesNotThrow(() => hints.write("u1", { active: true, role: "technician" }, broken));
    assert.equal(hints.read("u1", undefined), undefined, "no storage at all");
  });

  test("a hint round-trips for the same uid only, and survives garbage", () => {
    const data = new Map();
    const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
    hints.write("u1", { active: true, role: "reviewer" }, storage);
    assert.deepEqual(hints.read("u1", storage), { active: true, role: "reviewer" });
    assert.equal(hints.read("u2", storage), undefined);
    data.set("partwitness-member-hint", "{not json");
    assert.equal(hints.read("u1", storage), undefined);
  });
});

describe("background tabs let go of their connections", () => {
  function withVisibility() {
    const f = fakes();
    const calls = [];
    const timeouts = [];
    let hidden = false;
    f.firebase.disableNetwork = async () => { calls.push("disable"); };
    f.firebase.enableNetwork = async () => { calls.push("enable"); };
    f.deps.isHidden = () => hidden;
    f.deps.timers.setTimeout = (fn, ms) => { timeouts.push({ fn, ms, live: true }); return timeouts.length; };
    f.deps.timers.clearTimeout = id => { timeouts[id - 1].live = false; };
    return { f, calls, timeouts, setHidden: value => { hidden = value; f.log.handlers.get("visibilitychange")(); } };
  }

  test("hidden for 5 s: connections are released; shown again: they come back and sync resumes", async () => {
    const { f, calls, timeouts, setHidden } = withVisibility();
    const runtime = await f.start();
    await f.joinAs("u1");
    setHidden(true);
    assert.equal(timeouts[0].ms, 5000);
    assert.deepEqual(calls, []);
    await timeouts[0].fn();
    await flush();
    assert.deepEqual(calls, ["disable"]);
    const runsBefore = f.log.runs;
    await runtime.trigger();
    assert.equal(f.log.runs, runsBefore, "nothing is written while this tab's network is off");
    setHidden(false);
    await flush();
    assert.deepEqual(calls, ["disable", "enable"]);
    assert.ok(f.log.runs > runsBefore, "sync resumes");
  });

  test("a hidden tab with an observation waiting to sync keeps its connections and looks again later", async () => {
    const { f, calls, timeouts, setHidden } = withVisibility();
    const runtime = await f.start();
    await runtime.outbox.enqueue({ opId: "o", wid: "demo", itemId: "i", observation: { actorUid: "u" }, payloadHash: "h" });
    setHidden(true);
    await timeouts[0].fn();
    await flush();
    assert.deepEqual(calls, [], "something is waiting: nothing is released");
    assert.equal(timeouts.length, 2, "it checks again after another 5 s");
  });

  test("shown again before the 5 s: nothing was released, nothing to restore", async () => {
    const { f, calls, timeouts, setHidden } = withVisibility();
    await f.start();
    setHidden(true);
    setHidden(false);
    assert.equal(timeouts[0].live, false);
    await flush();
    assert.deepEqual(calls, []);
  });

  test("dispose removes the handler and gives the connections back", async () => {
    const { f, calls } = withVisibility();
    const runtime = await f.start();
    runtime.dispose();
    assert.equal(f.log.handlers.has("visibilitychange"), false);
    await flush();
    assert.deepEqual(calls, ["disable"]);
  });
});
