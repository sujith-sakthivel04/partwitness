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
