import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, createSession, describeError, describeListenerError, describeState } from "./session.js";

const flush = () => new Promise(setImmediate);
const APP_CHECK = "This device couldn't verify. Draft saved on this device.";

function harness({ online = true, hint, demo = true } = {}) {
  const h = {
    demoWatchers: [],
    online, states: [], triggers: 0, members: [], itemsOn: 0, itemsOff: 0, hintsWritten: [],
    authCallback: null, signInCalls: 0, joinCalls: [], clock: 0,
    signInResult: () => Promise.resolve(), joinResult: () => Promise.resolve(),
  };
  h.session = createSession({
    wid: "demo",
    signIn: () => { h.signInCalls++; return h.signInResult(); },
    onAuthStateChanged: cb => { h.authCallback = cb; return () => { h.authCallback = null; }; },
    watchMember: (uid, onData, onError) => {
      const watcher = { uid, onData, onError, stopped: false };
      h.members.push(watcher);
      return () => { watcher.stopped = true; };
    },
    watchDemo: (onData, onError) => {
      const watcher = { onData, onError, stopped: false };
      h.demoWatchers.push(watcher);
      if (demo !== "unread") onData({ exists: demo !== "missing", data: { joinOpen: demo === true }, fromCache: false });
      return () => { watcher.stopped = true; };
    },
    watchItems: () => { h.itemsOn++; return () => { h.itemsOff++; }; },
    createMember: role => { h.joinCalls.push({ kind: "create", role }); return h.joinResult(role); },
    switchRole: role => { h.joinCalls.push({ kind: "switch", role }); return h.joinResult(role); },
    trigger: () => { h.triggers++; },
    isOnline: () => h.online,
    now: () => h.clock,
    appCheckMessage: APP_CHECK,
    isAppCheckRejection: error => error?.appCheck === true,
    hints: { read: () => hint, write: (uid, data) => h.hintsWritten.push([uid, data]) },
    onChange: state => h.states.push(state),
  });
  h.user = uid => h.authCallback(uid ? { uid } : null);
  h.member = (data, fromCache = false) => h.members.at(-1).onData({ exists: Boolean(data), data, fromCache });
  h.demo = (data, fromCache = false) => h.demoWatchers.at(-1).onData({ exists: Boolean(data), data, fromCache });
  h.kind = () => h.session.state.kind;
  return h;
}

describe("session states", () => {
  test("loading until the first auth callback, then signedOut", () => {
    const h = harness();
    assert.equal(h.kind(), "loading");
    h.user(null);
    assert.equal(h.kind(), "signedOut");
    assert.deepEqual(h.session.describe(), { text: "Not signed in.", buttons: [{ label: "Try the demo", action: "signIn", disabled: false }] });
  });

  test("signIn goes signedOut → signingIn → noMembership", async () => {
    const h = harness();
    h.user(null);
    let finish;
    h.signInResult = () => new Promise(resolve => { finish = resolve; });
    const pending = h.session.signIn();
    assert.equal(h.kind(), "signingIn");
    assert.equal(h.session.describe().text, "Signing in…");
    assert.equal(h.session.describe().buttons[0].disabled, true);
    finish();
    h.user("u1");
    await pending;
    assert.equal(h.kind(), "loading", "waiting for the first member snapshot");
    h.member(null);
    assert.equal(h.kind(), "noMembership");
    assert.deepEqual(h.session.describe().buttons.map(b => b.label), ["Join as technician", "Join as reviewer"]);
  });

  test("join goes noMembership → joining → member and starts items and sync", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    let finish;
    h.joinResult = () => new Promise(resolve => { finish = resolve; });
    const pending = h.session.join("technician");
    assert.equal(h.kind(), "joining");
    assert.deepEqual(h.session.describe().buttons.map(b => b.disabled), [true, true]);
    assert.equal(h.itemsOn, 0);
    finish();
    await pending;
    h.member({ active: true, role: "technician", source: "joinDemoWorkspace" });
    assert.equal(h.kind(), "member");
    assert.equal(h.session.describe().text, "Demo session: technician, workspace demo");
    assert.deepEqual(h.joinCalls, [{ kind: "create", role: "technician" }]);
    assert.equal(h.itemsOn, 1);
    assert.equal(h.triggers, 1);
  });

  test("role switch goes member → joining → member with the new role", async () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    assert.equal(h.session.describe().buttons[0].label, "Switch to reviewer");
    let finish;
    h.joinResult = () => new Promise(resolve => { finish = resolve; });
    const pending = h.session.join("reviewer");
    assert.equal(h.kind(), "joining");
    assert.equal(h.itemsOff, 1, "items listener stops while not a member");
    finish();
    await pending;
    h.member({ active: true, role: "reviewer" });
    assert.equal(h.kind(), "member");
    assert.equal(h.session.describe().text, "Demo session: reviewer, workspace demo");
    assert.equal(h.session.describe().buttons[0].label, "Switch to technician");
    assert.deepEqual(h.joinCalls, [{ kind: "switch", role: "reviewer" }], "a role switch is an update, not a create");
    assert.deepEqual(h.states.map(s => s.kind).filter(k => k === "joining" || k === "member"), ["member", "joining", "member"]);
  });

  test("revocation moves member → inactive and stops the items listener", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    h.member({ active: false, role: "technician" });
    assert.equal(h.kind(), "inactive");
    assert.deepEqual(h.session.describe(), { text: "Access removed for this session.", buttons: [] });
    assert.equal(h.itemsOff, 1);
    assert.equal(h.triggers, 1);
  });

  test("a member doc without active true is inactive", () => {
    const h = harness();
    h.user("u1");
    h.member({ role: "technician" });
    assert.equal(h.kind(), "inactive");
  });

  test("trigger fires once per entry into member, not on every snapshot", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    h.member({ active: true, role: "technician" });
    h.member({ active: false, role: "technician" });
    h.member({ active: true, role: "technician" });
    assert.equal(h.triggers, 2);
    assert.equal(h.itemsOn, 2);
  });

  test("a uid change unsubscribes the old member and items listeners", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    h.user("u2");
    assert.equal(h.members[0].stopped, true);
    assert.equal(h.itemsOff, 1);
    assert.equal(h.members[1].uid, "u2");
    assert.equal(h.kind(), "loading");
    h.members[0].onData({ exists: true, data: { active: true, role: "reviewer" } });
    assert.equal(h.kind(), "loading", "a late snapshot from the old uid is ignored");
    h.member(null);
    assert.equal(h.kind(), "noMembership");
  });

  test("signing out unsubscribes everything", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    h.user(null);
    assert.equal(h.kind(), "signedOut");
    assert.equal(h.members[0].stopped, true);
    assert.equal(h.itemsOff, 1);
  });

  test("an empty cache snapshot while offline is not a missing membership", () => {
    const h = harness();
    h.user("u1");
    h.member(null, true);
    assert.equal(h.kind(), "loading");
    h.member(null, false);
    assert.equal(h.kind(), "noMembership");
  });

  test("the last known membership lets a signed-in reload save while offline", () => {
    const h = harness({ online: false, hint: { active: true, role: "technician" } });
    h.user("u1");
    h.member(null, true);
    assert.equal(h.kind(), "member");
    assert.equal(h.session.describe().text, "Demo session: technician, workspace demo");
  });

  test("member snapshots are remembered per uid", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "reviewer" });
    assert.deepEqual(h.hintsWritten, [["u1", { active: true, role: "reviewer" }]]);
  });

  test("a second signIn or join while one is in flight does nothing", async () => {
    const h = harness();
    h.user(null);
    let finish;
    h.signInResult = () => new Promise(resolve => { finish = resolve; });
    const first = h.session.signIn();
    await h.session.signIn();
    assert.equal(h.signInCalls, 1);
    finish();
    await first;

    h.user("u1");
    h.member(null);
    h.joinResult = () => new Promise(resolve => { finish = resolve; });
    const join = h.session.join("technician");
    await h.session.join("reviewer");
    await h.session.join("technician");
    assert.equal(h.joinCalls.length, 1);
    finish();
    await join;
  });

  test("join is ignored when not signed in or for an unknown role", async () => {
    const h = harness();
    h.user(null);
    await h.session.join("technician");
    h.user("u1");
    h.member(null);
    await h.session.join("admin");
    assert.equal(h.joinCalls.length, 0);
  });
});

describe("demo kill switch", () => {
  test("a closed demo shows the closed text and no buttons", () => {
    const h = harness({ demo: false });
    h.user("u1");
    h.member(null);
    assert.equal(h.kind(), "closed");
    assert.deepEqual(h.session.describe(), { text: "The demo is closed.", buttons: [] });
  });

  test("a missing config/demo is closed (fails closed)", () => {
    const h = harness({ demo: "missing" });
    h.user("u1");
    h.member(null);
    assert.equal(h.kind(), "closed");
  });

  test("the join buttons wait for config/demo to be read", () => {
    const h = harness({ demo: "unread" });
    h.user("u1");
    h.member(null);
    assert.equal(h.kind(), "loading");
    assert.deepEqual(h.session.describe().buttons, []);
    h.demo({ joinOpen: true });
    assert.equal(h.kind(), "noMembership");
  });

  test("closing and reopening the demo is picked up live", () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    assert.equal(h.kind(), "noMembership");
    h.demo({ joinOpen: false });
    assert.equal(h.kind(), "closed");
    h.demo({ joinOpen: true });
    assert.equal(h.kind(), "noMembership");
  });

  test("an empty cache snapshot while offline does not close the demo", () => {
    const h = harness({ demo: "unread" });
    h.user("u1");
    h.member(null);
    h.demo(null, true);
    assert.equal(h.kind(), "loading");
  });

  test("a member of a closed demo keeps the session text but loses the switch button", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    assert.equal(h.session.describe().buttons.length, 1);
    h.demo({ joinOpen: false });
    assert.equal(h.kind(), "member");
    assert.deepEqual(h.session.describe(), { text: "Demo session: technician, workspace demo", buttons: [] });
  });

  test("a uid change stops the old config/demo listener", () => {
    const h = harness();
    h.user("u1");
    h.user("u2");
    assert.equal(h.demoWatchers[0].stopped, true);
    assert.equal(h.demoWatchers.length, 2);
  });

  test("a join is a create and a role switch is an update", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    await h.session.join("reviewer");
    h.member({ active: true, role: "reviewer" });
    await h.session.join("technician");
    assert.deepEqual(h.joinCalls, [{ kind: "create", role: "reviewer" }, { kind: "switch", role: "technician" }]);
  });

  test("permission-denied on join says the demo could not be joined", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    h.joinResult = () => Promise.reject(Object.assign(new Error("raw"), { code: "permission-denied" }));
    await h.session.join("technician");
    assert.equal(h.session.describe().text, "Could not join the demo.");
  });
});

describe("errors", () => {
  const cases = [
    [{ code: "permission-denied" }, "Could not join the demo."],
    [{ code: "permission-denied", appCheck: true }, APP_CHECK],
    [{ code: "unavailable" }, "Joining needs a connection. Saved observations stay on this device."],
    [{ code: "deadline-exceeded" }, "Joining needs a connection. Saved observations stay on this device."],
    [{ code: "auth/operation-not-allowed" }, "Demo sign-in is not enabled for this project."],
    [{ code: "auth/network-request-failed" }, "Signing in needs a connection."],
    [{ code: "internal", message: "server secret text" }, "Could not join: internal"],
    [{ message: "no code at all" }, "Could not join: unknown"],
  ];
  for (const [error, message] of cases) {
    test(`${error.code ?? "no code"} → ${message}`, () => {
      assert.equal(describeError(error, { appCheckMessage: APP_CHECK, isAppCheckRejection: e => e.appCheck === true }), message);
    });
  }

  test("offline maps to the connection message", () => {
    assert.equal(describeError({ code: "internal" }, { online: false }), MESSAGES.joinOffline);
  });

  test("a failed join shows the message and keeps the previous buttons usable", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    h.joinResult = () => Promise.reject(Object.assign(new Error("raw server text"), { code: "permission-denied" }));
    await h.session.join("technician");
    const state = h.session.state;
    assert.equal(state.kind, "error");
    assert.equal(state.message, MESSAGES.joinDenied);
    const view = h.session.describe();
    assert.equal(view.text, MESSAGES.joinDenied);
    assert.deepEqual(view.buttons.map(b => b.disabled), [false, false]);
    assert.ok(!JSON.stringify(state).includes("raw server text"));
    // The error clears when the next attempt starts.
    h.joinResult = () => Promise.resolve();
    await h.session.join("technician");
    assert.equal(h.kind(), "joining", "holds until the member doc shows the new role");
    h.member({ active: true, role: "technician" });
    assert.equal(h.kind(), "member");
  });

  test("a failed signIn shows the message and keeps Try the demo usable", async () => {
    const h = harness();
    h.user(null);
    h.signInResult = () => Promise.reject(Object.assign(new Error("x"), { code: "auth/operation-not-allowed" }));
    await h.session.signIn();
    assert.equal(h.kind(), "error");
    assert.equal(h.session.describe().text, MESSAGES.notEnabled);
    assert.deepEqual(h.session.describe().buttons.map(b => [b.label, b.disabled]), [["Try the demo", false]]);
  });

  test("joining while offline does not call the server", async () => {
    const h = harness({ online: false });
    h.user("u1");
    h.member(null);
    await h.session.join("technician");
    assert.equal(h.joinCalls.length, 0);
    assert.equal(h.session.state.message, MESSAGES.joinOffline);
  });

  test("a failed role switch keeps the member's items listener", async () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    h.joinResult = () => Promise.reject(Object.assign(new Error("x"), { code: "unavailable" }));
    await h.session.join("reviewer");
    await flush();
    assert.equal(h.session.state.kind, "error");
    assert.equal(h.session.state.base.kind, "member");
    assert.equal(h.itemsOn - h.itemsOff, 1);
  });

  test("describeState rejects an unknown state", () => {
    assert.throws(() => describeState({ kind: "nope" }, "demo"), TypeError);
  });
});

describe("quota and listener failures", () => {
  const QUOTA = "The free daily limit was reached. Try again tomorrow.";

  test("resource-exhausted maps to the daily-limit message, ahead of every other rule", () => {
    assert.equal(describeError({ code: "resource-exhausted" }, { online: true }), QUOTA);
    assert.equal(describeError({ code: "resource-exhausted" }, { online: false }), QUOTA);
    assert.equal(describeError({ code: "resource-exhausted", message: "secret" }, { isAppCheckRejection: () => true, appCheckMessage: "app check" }), QUOTA);
    assert.equal(MESSAGES.quota, QUOTA);
  });

  test("a join that hits the quota shows the message, keeps the buttons usable and is not retried", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    h.joinResult = () => Promise.reject(Object.assign(new Error("raw"), { code: "resource-exhausted" }));
    await h.session.join("technician");
    assert.equal(h.session.describe().text, QUOTA);
    assert.deepEqual(h.session.describe().buttons.map(b => b.disabled), [false, false]);
    assert.equal(h.joinCalls.length, 1);
  });

  test("a failing member or config/demo listener shows its message instead of a silent state", () => {
    const h = harness();
    h.user("u1");
    h.members.at(-1).onError({ code: "resource-exhausted" });
    assert.equal(h.session.state.kind, "error");
    assert.equal(h.session.state.message, QUOTA);
    const g = harness();
    g.user("u1");
    g.demoWatchers.at(-1).onError({ code: "unavailable" });
    assert.equal(g.session.state.message, "Joining needs a connection. Saved observations stay on this device.");
  });

  test("listener errors always become a sentence, with codes only", () => {
    assert.equal(describeListenerError({ code: "resource-exhausted" }), QUOTA);
    assert.equal(describeListenerError({ code: "permission-denied" }), "You no longer have access to this data.");
    assert.equal(describeListenerError({ code: "unavailable" }), "Lost the connection while loading. Retry when you are back online.");
    assert.equal(describeListenerError({ code: "deadline-exceeded" }), "Lost the connection while loading. Retry when you are back online.");
    assert.equal(describeListenerError({ code: "failed-precondition", message: "needs an index: secret" }), "Could not load: failed-precondition");
    assert.equal(describeListenerError(null), "Could not load: unknown");
  });

  test("access removed and a closed demo are plain statements with no join buttons", () => {
    const h = harness();
    h.user("u1");
    h.member({ active: false, role: "technician" });
    assert.deepEqual(h.session.describe(), { text: "Access removed for this session.", buttons: [] });
    const g = harness({ demo: false });
    g.user("u1");
    g.member(null);
    assert.deepEqual(g.session.describe(), { text: "The demo is closed.", buttons: [] });
  });
});

describe("the anonymous user disappears while the page is open", () => {
  test("a member falls to signed out, listeners stop, and Try the demo starts a fresh identity", async () => {
    const h = harness();
    h.user("u1");
    h.member({ active: true, role: "technician" });
    assert.equal(h.kind(), "member");
    h.user(null); // the user was deleted or the token revoked
    assert.equal(h.kind(), "signedOut");
    assert.equal(h.members[0].stopped, true);
    assert.equal(h.itemsOff, 1);
    assert.deepEqual(h.session.describe().buttons.map(b => b.label), ["Try the demo"]);
    await h.session.signIn();
    assert.equal(h.signInCalls, 1);
    h.user("u2"); // a new anonymous uid
    assert.equal(h.kind(), "loading");
    h.member(null);
    assert.equal(h.kind(), "noMembership", "the new identity has to join again");
  });

  test("a stale snapshot from the deleted identity cannot make the new one a member", () => {
    const h = harness();
    h.user("u1");
    h.user(null);
    h.user("u2");
    h.members[0].onData({ exists: true, data: { active: true, role: "reviewer" } });
    assert.equal(h.kind(), "loading");
  });
});

describe("a stuck join", () => {
  test("is ignored at first (no double write), and can be started again by hand once it has been pending for 8 s", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    h.joinResult = () => new Promise(() => {}); // the write never lands
    h.session.join("reviewer");
    assert.equal(h.kind(), "joining");
    h.clock = 7000;
    await h.session.join("reviewer");
    assert.equal(h.joinCalls.length, 1, "still within the wait: no second write");
    h.clock = 8500;
    h.joinResult = () => Promise.resolve();
    await h.session.join("reviewer");
    assert.equal(h.joinCalls.length, 2, "stuck: the person may try again");
  });

  test("the old attempt ending late does not overwrite the newer one's state", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    let failOld;
    h.joinResult = () => new Promise((_, reject) => { failOld = reject; });
    h.session.join("reviewer");
    h.clock = 9000;
    let finishNew;
    h.joinResult = () => new Promise(resolve => { finishNew = resolve; });
    h.session.join("reviewer");
    failOld(Object.assign(new Error("late"), { code: "unavailable" }));
    await flush();
    assert.equal(h.kind(), "joining", "the newer attempt is still the one that counts");
    finishNew();
    await flush();
  });
});
