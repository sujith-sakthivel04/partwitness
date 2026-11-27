import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { createAutoJoin } from "./auto-join.js";
import { describeState } from "./session.js";

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// A session whose state the test drives. signIn and join record the call and move the state on, like the real one.
function fakeSession(initial, { signInFails = false, joinFails = false } = {}) {
  const calls = [];
  const fake = {
    calls,
    state: initial,
    describe: () => describeState(fake.state, "demo"),
    async signIn() {
      calls.push("signIn");
      if (signInFails) throw new Error("no");
      fake.state = { kind: "noMembership" };
    },
    async join(role) {
      calls.push(role);
      if (joinFails) { fake.state = { kind: "error", message: "Could not join the demo.", base: { kind: "noMembership" } }; throw new Error("no"); }
      fake.state = { kind: "member", role };
    },
  };
  return fake;
}

describe("auto-join", () => {
  test("signs in, then joins as the wanted role, one step at a time and each once", async () => {
    const session = fakeSession({ kind: "signedOut" });
    const auto = createAutoJoin({ session, wanted: "technician" });
    auto.step();
    await flush();
    await flush();
    assert.deepEqual(session.calls, ["signIn", "technician"]);
    auto.step();
    auto.step();
    assert.deepEqual(session.calls, ["signIn", "technician"]);
    assert.equal(auto.failed, false);
  });

  test("while joining there are no manual buttons; the text says what is happening", () => {
    const session = fakeSession({ kind: "noMembership" });
    const auto = createAutoJoin({ session, wanted: "reviewer" });
    assert.deepEqual(auto.view(session.describe()), { text: "Joining the demo as a reviewer…", buttons: [] });
    session.state = { kind: "signedOut" };
    assert.deepEqual(auto.view(session.describe()).buttons, []);
  });

  test("a technician who opens the reviewer desk is switched once; a later manual switch is left alone", async () => {
    const session = fakeSession({ kind: "member", role: "technician" });
    const auto = createAutoJoin({ session, wanted: "reviewer" });
    auto.step();
    await flush();
    assert.deepEqual(session.calls, ["reviewer"]);
    session.state = { kind: "member", role: "technician" }; // the person switched back
    auto.step();
    await flush();
    assert.deepEqual(session.calls, ["reviewer"]);
  });

  test("a member who already has the wanted role is left alone", async () => {
    const session = fakeSession({ kind: "member", role: "technician" });
    createAutoJoin({ session, wanted: "technician" }).step();
    await flush();
    assert.deepEqual(session.calls, []);
  });

  test("a closed demo is never joined or switched, and keeps its own message", async () => {
    for (const state of [{ kind: "closed" }, { kind: "member", role: "technician", demoClosed: true }]) {
      const session = fakeSession(state);
      const auto = createAutoJoin({ session, wanted: "reviewer" });
      auto.step();
      await flush();
      assert.deepEqual(session.calls, []);
    }
    const closed = fakeSession({ kind: "closed" });
    assert.equal(createAutoJoin({ session: closed, wanted: "reviewer" }).view(closed.describe()).text, "The demo is closed.");
  });

  test("a failed sign-in brings the manual button back, and the failure is told once", async () => {
    const session = fakeSession({ kind: "signedOut" }, { signInFails: true });
    let told = 0;
    const auto = createAutoJoin({ session, wanted: "technician", onChange: () => { told += 1; } });
    auto.step();
    await flush();
    assert.equal(auto.failed, true);
    assert.equal(told, 1);
    assert.deepEqual(auto.view(session.describe()).buttons.map(button => button.label), ["Try the demo"]);
    auto.step();
    await flush();
    assert.deepEqual(session.calls, ["signIn"], "no automatic second attempt");
  });

  test("a failed join shows the session's error and both join buttons", async () => {
    const session = fakeSession({ kind: "noMembership" }, { joinFails: true });
    const auto = createAutoJoin({ session, wanted: "technician" });
    auto.step();
    await flush();
    const view = auto.view(session.describe());
    assert.equal(auto.failed, true);
    assert.equal(view.text, "Could not join the demo.");
    assert.deepEqual(view.buttons.map(button => button.label), ["Join as technician", "Join as reviewer"]);
  });

  test("it waits while the page is busy and acts afterwards", async () => {
    const session = fakeSession({ kind: "member", role: "reviewer" });
    let busy = true;
    const auto = createAutoJoin({ session, wanted: "technician", canAct: () => !busy });
    auto.step();
    await flush();
    assert.deepEqual(session.calls, []);
    busy = false;
    auto.step();
    await flush();
    assert.deepEqual(session.calls, ["technician"]);
  });

  test("signed out again after the one attempt hands the button to the person instead of looping", async () => {
    const session = fakeSession({ kind: "signedOut" });
    session.signIn = async () => { session.calls.push("signIn"); }; // the state never moves on
    const auto = createAutoJoin({ session, wanted: "technician" });
    auto.step();
    await flush();
    assert.equal(auto.failed, true);
    assert.deepEqual(session.calls, ["signIn"]);
  });
});

describe("auto-join never hangs silently", () => {
  function clock() {
    const queue = [];
    return {
      setTimeout: (fn, ms) => { queue.push({ fn, ms }); return queue.length; },
      clearTimeout: id => { if (queue[id - 1]) queue[id - 1].fn = null; },
      fire: () => { for (const entry of queue) { const fn = entry.fn; entry.fn = null; fn?.(); } },
      queue,
    };
  }

  test("a join still pending after the timeout shows a clear message and the buttons, and they go away when it settles", () => {
    const timers = clock();
    const session = fakeSession({ kind: "joining", role: "technician" });
    session.state = { kind: "joining", role: "technician" };
    let told = 0;
    const auto = createAutoJoin({ session, wanted: "reviewer", timers, timeoutMs: 8000, onChange: () => { told += 1; } });
    auto.step();
    assert.equal(timers.queue[0].ms, 8000);
    assert.equal(auto.timedOut, false);
    timers.fire();
    assert.equal(auto.timedOut, true);
    assert.equal(told, 1);
    const view = auto.view(session.describe());
    assert.match(view.text, /taking longer than expected/);
    assert.deepEqual(view.buttons.map(button => [button.label, button.disabled]), [["Join as technician", false], ["Join as reviewer", false]]);
    session.state = { kind: "member", role: "reviewer" };
    auto.step();
    assert.equal(auto.timedOut, false);
    assert.equal(told, 2);
  });

  test("a join that settles in time never starts a visible timeout, and a settled page keeps no timer", () => {
    const timers = clock();
    const session = fakeSession({ kind: "member", role: "reviewer" });
    const auto = createAutoJoin({ session, wanted: "reviewer", timers });
    auto.step();
    assert.equal(timers.queue.length, 0, "a member with the right role is never 'joining'");
    session.state = { kind: "loading" };
    auto.step();
    session.state = { kind: "member", role: "reviewer" };
    auto.step();
    timers.fire();
    assert.equal(auto.timedOut, false);
  });

  test("a signed-out timeout offers Try the demo, and dispose stops the timer", () => {
    const timers = clock();
    const session = fakeSession({ kind: "signedOut" });
    session.signIn = () => new Promise(() => {});
    const auto = createAutoJoin({ session, wanted: "technician", timers });
    auto.step();
    timers.fire();
    assert.deepEqual(auto.view(session.describe()).buttons.map(button => button.label), ["Try the demo"]);
    const again = createAutoJoin({ session: fakeSession({ kind: "loading" }), wanted: "technician", timers });
    again.step();
    again.dispose();
    timers.fire();
    assert.equal(again.timedOut, false);
  });
});

describe("two pages on one member", () => {
  test("a page whose member already had the wanted role never switches it back when another page changes the role", async () => {
    const session = fakeSession({ kind: "member", role: "technician" });
    const auto = createAutoJoin({ session, wanted: "technician" });
    auto.step();
    session.state = { kind: "member", role: "reviewer" }; // the reviewer page switched the member
    auto.step();
    await flush();
    assert.deepEqual(session.calls, [], "no tug of war");
  });
});
