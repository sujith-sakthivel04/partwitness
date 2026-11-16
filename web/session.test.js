import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, createSession, describeError, describeState } from "./session.js";

const flush = () => new Promise(setImmediate);
const APP_CHECK = "This device couldn't verify. Draft saved on this device.";

function harness({ online = true, hint } = {}) {
  const h = {
    online, states: [], triggers: 0, members: [], itemsOn: 0, itemsOff: 0, hintsWritten: [],
    authCallback: null, signInCalls: 0, joinCalls: [],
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
    watchItems: () => { h.itemsOn++; return () => { h.itemsOff++; }; },
    joinCall: args => { h.joinCalls.push(args); return h.joinResult(args); },
    trigger: () => { h.triggers++; },
    isOnline: () => h.online,
    appCheckMessage: APP_CHECK,
    isAppCheckRejection: error => error?.appCheck === true,
    hints: { read: () => hint, write: (uid, data) => h.hintsWritten.push([uid, data]) },
    onChange: state => h.states.push(state),
  });
  h.user = uid => h.authCallback(uid ? { uid } : null);
  h.member = (data, fromCache = false) => h.members.at(-1).onData({ exists: Boolean(data), data, fromCache });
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
    assert.equal(h.session.describe().text, "Demo session · technician · workspace demo");
    assert.deepEqual(h.joinCalls, [{ workspaceId: "demo", role: "technician" }]);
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
    assert.equal(h.session.describe().text, "Demo session · reviewer · workspace demo");
    assert.equal(h.session.describe().buttons[0].label, "Switch to technician");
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
    assert.equal(h.session.describe().text, "Demo session · technician · workspace demo");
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

describe("errors", () => {
  const cases = [
    [{ code: "functions/resource-exhausted" }, "Too many join attempts. Try again in an hour."],
    [{ code: "functions/unauthenticated" }, "Sign-in expired. Click Try the demo again."],
    [{ code: "functions/failed-precondition" }, APP_CHECK],
    [{ code: "functions/internal", appCheck: true }, APP_CHECK],
    [{ code: "functions/unavailable" }, "Joining needs a connection. Saved observations stay on this device."],
    [{ code: "functions/deadline-exceeded" }, "Joining needs a connection. Saved observations stay on this device."],
    [{ code: "auth/operation-not-allowed" }, "Demo sign-in is not enabled for this project."],
    [{ code: "auth/network-request-failed" }, "Signing in needs a connection."],
    [{ code: "functions/internal", message: "server secret text" }, "Could not join: functions/internal"],
    [{ message: "no code at all" }, "Could not join: unknown"],
  ];
  for (const [error, message] of cases) {
    test(`${error.code ?? "no code"} → ${message}`, () => {
      assert.equal(describeError(error, { appCheckMessage: APP_CHECK, isAppCheckRejection: e => e.appCheck === true }), message);
    });
  }

  test("offline maps to the connection message", () => {
    assert.equal(describeError({ code: "functions/internal" }, { online: false }), MESSAGES.joinOffline);
  });

  test("a failed join shows the message and keeps the previous buttons usable", async () => {
    const h = harness();
    h.user("u1");
    h.member(null);
    h.joinResult = () => Promise.reject(Object.assign(new Error("raw server text"), { code: "functions/resource-exhausted" }));
    await h.session.join("technician");
    const state = h.session.state;
    assert.equal(state.kind, "error");
    assert.equal(state.message, MESSAGES.exhausted);
    const view = h.session.describe();
    assert.equal(view.text, MESSAGES.exhausted);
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
    h.joinResult = () => Promise.reject(Object.assign(new Error("x"), { code: "functions/unavailable" }));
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
