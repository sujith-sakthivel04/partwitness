import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ApproveError, approveMessage } from "./approve.js";
import { DESK_TEXT, accessFor, bindNetwork, createReviewDesk, describeListenerError } from "./review-desk.js";

const ts = ms => ({ toMillis: () => ms });
const REVIEWER = { kind: "member", role: "reviewer" };
const view = text => ({ text, buttons: [] });
const parts = [
  { id: "p01", manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" },
  { id: "p02", manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" },
  { id: "p03", manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" },
];
const obs = (opId, over = {}) => ({
  id: opId, opId, actorUid: "tech", receivedAt: ts(1000), baseRevision: 7, catalogVersion: "v1",
  manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B", engine: "manual", matchResult: "AMBIGUOUS", ...over,
});

function harness({ uid = "rev", online = true, preferred = null, autoSelect = false } = {}) {
  const h = { items: [], obs: [], dec: [], parts: [], approveCalls: [], crops: [], states: [], uid, approveResult: null, cropResult: null };
  const watcher = (list, extra) => (...args) => {
    const onError = args.pop();
    const onData = args.pop();
    const w = { ...extra(args), onData, onError, stopped: false };
    list.push(w);
    return () => { w.stopped = true; };
  };
  h.desk = createReviewDesk({
    wid: "demo",
    getUid: () => h.uid,
    watchItems: watcher(h.items, () => ({})),
    watchObservations: watcher(h.obs, ([itemId]) => ({ itemId })),
    watchDecisions: watcher(h.dec, ([itemId]) => ({ itemId })),
    watchParts: watcher(h.parts, ([version]) => ({ version })),
    loadCrop: async (itemId, opId) => { h.crops.push([itemId, opId]); if (h.cropResult instanceof Error) throw h.cropResult; return h.cropResult; },
    approve: async args => {
      h.approveCalls.push(args);
      if (h.approveResult) return h.approveResult(args);
      return { decisionId: "abcdef0123456789abcdef0123456789", decision: {}, receipt: false };
    },
    approveMessage,
    isOnline: () => online,
    preferred, autoSelect,
    onChange: state => h.states.push(state),
  });
  h.as = (state, text = "x") => h.desk.sessionChanged(state, view(text));
  h.active = list => list.filter(w => !w.stopped);
  h.start = (itemRows = [{ itemId: "item-1", revision: 7, catalogVersion: "v1", state: "OPEN" }]) => {
    h.as(REVIEWER);
    h.items.at(-1).onData(itemRows);
  };
  // Open an item and deliver its data.
  h.open = ({ observations = [obs("op-1")], decisions = [], partList = parts, id = "item-1" } = {}) => {
    h.desk.selectItem(id);
    h.obs.at(-1).onData(observations);
    h.dec.at(-1).onData(decisions);
    h.parts.at(-1)?.onData(partList);
  };
  return h;
}

describe("access", () => {
  test("accessFor maps session states, looking through an error", () => {
    assert.equal(accessFor(REVIEWER), "reviewer");
    assert.equal(accessFor({ kind: "member", role: "technician" }), "technician");
    assert.equal(accessFor({ kind: "error", message: "x", base: REVIEWER }), "reviewer");
    assert.equal(accessFor({ kind: "noMembership" }), "noMembership");
    assert.equal(accessFor(undefined), "loading");
  });

  test("loading, signed out, not a member, closed and inactive show the session's own text and start no listener", () => {
    const h = harness();
    assert.equal(h.desk.state.message, DESK_TEXT.loading);
    for (const [state, text] of [
      [{ kind: "signedOut" }, "Not signed in."], [{ kind: "noMembership" }, "Signed in. Choose a role to join the demo workspace."],
      [{ kind: "closed" }, "The demo is closed."], [{ kind: "inactive", role: "reviewer" }, "Access removed for this session."],
    ]) {
      h.as(state, text);
      assert.equal(h.desk.state.message, text);
      assert.equal(h.desk.state.showRows, false);
    }
    assert.equal(h.items.length + h.obs.length, 0);
  });

  test("a technician sees the switch message and no listener ever starts", () => {
    const h = harness();
    h.as({ kind: "member", role: "technician" });
    assert.equal(h.desk.state.message, "Switch to reviewer to review observations.");
    assert.equal(h.items.length, 0);
    h.desk.selectItem("item-1");
    assert.equal(h.obs.length, 0);
  });

  test("a reviewer starts only the items listener until an item is chosen", () => {
    const h = harness();
    h.as(REVIEWER);
    assert.equal(h.items.length, 1);
    assert.equal(h.obs.length + h.dec.length + h.parts.length, 0);
    assert.equal(h.desk.state.message, DESK_TEXT.loadingItem);
    h.items.at(-1).onData([]);
    assert.equal(h.desk.state.message, DESK_TEXT.noItems);
  });

  test("changing role to technician stops every listener and hides the actions", () => {
    const h = harness();
    h.start();
    h.open();
    assert.equal(h.desk.state.showRows, true);
    h.as({ kind: "member", role: "technician" });
    assert.equal(h.active([...h.items, ...h.obs, ...h.dec, ...h.parts]).length, 0);
    assert.equal(h.desk.state.showRows, false);
    assert.deepEqual(h.desk.state.rows, []);
    assert.equal(h.desk.state.message, DESK_TEXT.technician);
  });

  test("access removed while reviewing stops every listener and says so", () => {
    const h = harness();
    h.start();
    h.open();
    h.as({ kind: "inactive", role: "reviewer" }, "Access removed for this session.");
    assert.equal(h.active([...h.items, ...h.obs, ...h.dec, ...h.parts]).length, 0);
    assert.equal(h.desk.state.message, "Access removed for this session.");
    assert.equal(h.desk.state.showRows, false);
  });
});

describe("listeners", () => {
  test("choosing an item starts observations, decisions and that catalog version's parts, and nothing else", () => {
    const h = harness();
    h.start([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }, { itemId: "item-2", revision: 3, catalogVersion: "v2" }]);
    h.desk.selectItem("item-1");
    assert.deepEqual([h.obs.length, h.dec.length, h.parts.length], [1, 1, 1]);
    assert.equal(h.obs[0].itemId, "item-1");
    assert.equal(h.parts[0].version, "v1");
  });

  test("changing the item stops the old listeners and starts new ones; the items listener keeps running", () => {
    const h = harness();
    h.start([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }, { itemId: "item-2", revision: 3, catalogVersion: "v2" }]);
    h.open();
    h.desk.selectItem("item-2");
    assert.deepEqual([h.obs[0].stopped, h.dec[0].stopped, h.parts[0].stopped, h.items[0].stopped], [true, true, true, false]);
    assert.equal(h.obs[1].itemId, "item-2");
    assert.equal(h.parts[1].version, "v2");
    assert.equal(h.items.length, 1);
    h.desk.selectItem("item-2");
    assert.equal(h.obs.length, 2, "choosing the same item again restarts nothing");
  });

  test("clearing the choice stops the item's listeners", () => {
    const h = harness();
    h.start();
    h.open();
    h.desk.selectItem("");
    assert.equal(h.active([...h.obs, ...h.dec, ...h.parts]).length, 0);
    assert.equal(h.desk.state.message, DESK_TEXT.chooseItem);
  });

  test("the parts listener follows the item's catalog version", () => {
    const h = harness();
    h.start();
    h.open();
    h.items[0].onData([{ itemId: "item-1", revision: 8, catalogVersion: "v2" }]);
    assert.equal(h.parts[0].stopped, true);
    assert.equal(h.parts[1].version, "v2");
    h.items[0].onData([{ itemId: "item-1", revision: 9, catalogVersion: "v2" }]);
    assert.equal(h.parts.length, 2, "a revision change alone restarts nothing");
  });

  test("a late callback from a stopped listener is ignored", () => {
    const h = harness();
    h.start([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }, { itemId: "item-2", revision: 3, catalogVersion: "v1" }]);
    h.open();
    const old = h.obs[0];
    h.desk.selectItem("item-2");
    old.onData([obs("late")]);
    old.onError({ code: "unavailable" });
    assert.equal(h.desk.state.error, null);
    h.obs[1].onData([]);
    h.dec[1].onData([]);
    h.parts[1].onData(parts);
    assert.equal(h.desk.state.message, DESK_TEXT.noObservations);
  });

  test("shows loading until observations, decisions and parts have all arrived", () => {
    const h = harness();
    h.start();
    h.desk.selectItem("item-1");
    assert.equal(h.desk.state.message, DESK_TEXT.loadingItem);
    h.obs.at(-1).onData([]);
    h.dec.at(-1).onData([]);
    assert.equal(h.desk.state.message, DESK_TEXT.loadingItem);
    h.parts.at(-1).onData(parts);
    assert.equal(h.desk.state.message, DESK_TEXT.noObservations);
  });

  test("an item that no longer exists says so instead of loading forever", () => {
    const h = harness();
    h.start();
    h.desk.selectItem("item-9");
    assert.equal(h.desk.state.message, "Item not found.");
  });

  test("an item without a catalog version still finishes loading", () => {
    const h = harness();
    h.start([{ itemId: "item-1", revision: 7 }]);
    h.desk.selectItem("item-1");
    h.obs.at(-1).onData([obs("op-1")]);
    h.dec.at(-1).onData([]);
    assert.equal(h.parts.length, 0);
    assert.equal(h.desk.state.showRows, true);
    assert.deepEqual(h.desk.state.rows[0].candidates, []);
  });

  test("a listener error shows a message with a retry, and retry restarts every listener", () => {
    const h = harness();
    h.start();
    h.open();
    h.obs.at(-1).onError({ code: "unavailable" });
    const state = h.desk.state;
    assert.equal(state.error.source, "observations");
    assert.equal(state.message, "Lost the connection while loading. Retry when you are back online.");
    assert.equal(state.showRows, false);
    h.desk.retry();
    assert.equal(h.desk.state.error, null);
    assert.equal(h.active(h.items).length, 1);
    assert.equal(h.active(h.obs).length, 1);
    assert.equal(h.items.length, 2);
    assert.equal(h.desk.state.message, DESK_TEXT.loadingItem);
  });

  test("each listener error maps to a sentence, never a blank", () => {
    assert.equal(describeListenerError({ code: "resource-exhausted" }), "The free daily limit was reached. Try again tomorrow.");
    assert.equal(describeListenerError({ code: "permission-denied" }), "You no longer have access to this data.");
    assert.equal(describeListenerError({ code: "deadline-exceeded" }), "Lost the connection while loading. Retry when you are back online.");
    assert.equal(describeListenerError({ code: "internal", message: "server secret" }), "Could not load: internal");
    assert.equal(describeListenerError(undefined), "Could not load: unknown");
    for (const source of ["items", "decisions", "parts"]) {
      const h = harness();
      h.start();
      h.open();
      const list = { items: h.items, decisions: h.dec, parts: h.parts }[source];
      list.at(-1).onError({ code: "resource-exhausted" });
      assert.equal(h.desk.state.error.source, source);
      assert.match(h.desk.state.message, /free daily limit/);
    }
  });
});

describe("rows and approval", () => {
  test("rows carry own, stale, decided and the reason an action is off", () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open({ observations: [obs("mine", { actorUid: "rev", receivedAt: ts(3) }), obs("old", { baseRevision: 5, receivedAt: ts(2) }), obs("done", { receivedAt: ts(1) })], decisions: [{ id: "d", opId: "done", decidedPartId: "p01" }] });
    const [mine, old, done] = h.desk.state.rows;
    assert.deepEqual([mine.opId, mine.own, mine.canAct, mine.disabledReason], ["mine", true, false, "You saved this observation; a different reviewer must approve it."]);
    assert.deepEqual([old.opId, old.stale, old.canAct], ["old", true, true]);
    assert.deepEqual([done.opId, done.status, done.canAct, done.disabledReason], ["done", "decided", false, "Already decided."]);
  });

  test("approve is called with the exact arguments, using the live revision at click time", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    h.items.at(-1).onData([{ itemId: "item-1", revision: 8, catalogVersion: "v1" }]); // the item moved before the click
    h.desk.state.rows.forEach(row => assert.equal(row.stale, true));
    await h.desk.approveRow("op-1", "p02");
    assert.deepEqual(h.approveCalls, []); // 7 < 8 is stale, so the first click only asks
    await h.desk.confirmStale();
    assert.deepEqual(h.approveCalls, [{ uid: "rev", wid: "demo", itemId: "item-1", opId: "op-1", decidedPartId: "p02", expectedItemRevision: 8, confirmStale: true }]);
  });

  test("a fresh observation is approved in one click with confirmStale false", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    await h.desk.approveRow("op-1", "p01");
    assert.deepEqual(h.approveCalls, [{ uid: "rev", wid: "demo", itemId: "item-1", opId: "op-1", decidedPartId: "p01", expectedItemRevision: 7, confirmStale: false }]);
    const row = h.desk.state.rows[0];
    assert.equal(row.result.message, "Approved.");
    assert.equal(row.result.decisionId.slice(0, 8), "abcdef01");
  });

  test("a stale observation needs the second explicit step, which can be cancelled", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open({ observations: [obs("op-1", { baseRevision: 5 })] });
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 0);
    assert.deepEqual(h.desk.state.rows[0].confirming, { opId: "op-1", partId: "p01" });
    h.desk.cancelStale();
    assert.equal(h.desk.state.rows[0].confirming, null);
    await h.desk.confirmStale();
    assert.equal(h.approveCalls.length, 0, "nothing is staged, so confirming does nothing");
    await h.desk.approveRow("op-1", "p02");
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 0, "choosing a different part restages instead of approving");
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 1);
    assert.equal(h.approveCalls[0].confirmStale, true);
  });

  test("own and already-decided observations never reach approve()", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open({ observations: [obs("mine", { actorUid: "rev" }), obs("done")], decisions: [{ id: "d", opId: "done" }] });
    await h.desk.approveRow("mine", "p01");
    await h.desk.approveRow("done", "p01");
    await h.desk.approveRow("missing", "p01");
    assert.equal(h.approveCalls.length, 0);
  });

  test("busy guard: a second click while approving does nothing, and no second Approved appears", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    let finish;
    h.approveResult = () => new Promise(resolve => { finish = resolve; });
    const first = h.desk.approveRow("op-1", "p01");
    await h.desk.approveRow("op-1", "p01");
    await h.desk.approveRow("op-1", "p02");
    assert.equal(h.approveCalls.length, 1);
    const during = h.desk.state.rows[0];
    assert.deepEqual([during.busy, during.canAct, during.disabledReason], [true, false, "Approving…"]);
    finish({ decisionId: "f".repeat(32), decision: {}, receipt: false });
    await first;
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 1);
    const after = h.desk.state.rows[0];
    assert.deepEqual([after.busy, after.disabledReason, after.result.message], [false, "Already approved.", "Approved."]);
  });

  test("a decision arriving from the listener turns the row decided", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    await h.desk.approveRow("op-1", "p01");
    h.dec.at(-1).onData([{ id: "abcdef0123456789abcdef0123456789", opId: "op-1", decidedPartId: "p01", actorUid: "rev", fromRevision: 7, toRevision: 8 }]);
    h.items.at(-1).onData([{ itemId: "item-1", revision: 8, catalogVersion: "v1", state: "DECIDED" }]);
    const row = h.desk.state.rows[0];
    assert.equal(row.status, "decided");
    assert.equal(row.canAct, false);
    assert.equal(h.desk.state.item.revision, 8);
  });

  test("offline disables approving with a banner and re-enables it on the online event", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    assert.equal(h.desk.state.offlineBanner, null);
    h.desk.setOnline(false);
    const off = h.desk.state;
    assert.equal(off.offlineBanner, "You are offline. Approving needs a connection.");
    assert.deepEqual([off.rows[0].canAct, off.rows[0].disabledReason], [false, "Approving needs a connection"]);
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 0);
    h.desk.setOnline(true);
    assert.equal(h.desk.state.offlineBanner, null);
    assert.equal(h.desk.state.rows[0].canAct, true);
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 1);
  });

  test("a revision conflict keeps its message and re-renders from the item's new revision", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    h.approveResult = () => { throw new ApproveError("revision", { currentRevision: 9 }); };
    await h.desk.approveRow("op-1", "p01");
    let row = h.desk.state.rows[0];
    assert.equal(row.result.message, "Item changed to version 9. Review again?");
    assert.equal(row.canAct, true, "the reviewer may look again and approve against the new revision");
    h.items.at(-1).onData([{ itemId: "item-1", revision: 9, catalogVersion: "v1" }]);
    row = h.desk.state.rows[0];
    assert.equal(row.result.message, "Item changed to version 9. Review again?");
    assert.equal(h.desk.state.item.revision, 9);
    assert.equal(row.stale, true);
    h.approveResult = null;
    await h.desk.approveRow("op-1", "p01");
    assert.equal(h.approveCalls.length, 1 + 0, "stale again: the first click only asks");
    await h.desk.confirmStale();
    assert.equal(h.approveCalls.at(-1).expectedItemRevision, 9);
  });

  test("each approve failure shows its documented message and clears the busy flag", async () => {
    const cases = [
      [new ApproveError("self"), "You saved this observation; a different reviewer must approve it."],
      [new ApproveError("stale", { baseRevision: 5, currentRevision: 7 }), "Based on version 5, current is 7. Confirm against the current version."],
      [new ApproveError("offline"), "Approving needs a connection"],
      [Object.assign(new Error("x"), { code: "permission-denied" }), "Only reviewers can approve."],
      [Object.assign(new Error("secret"), { code: "internal" }), "Could not approve: internal"],
    ];
    for (const [failure, message] of cases) {
      const h = harness({ uid: "rev" });
      h.start();
      h.open();
      h.approveResult = () => { throw failure; };
      await h.desk.approveRow("op-1", "p01");
      const row = h.desk.state.rows[0];
      assert.equal(row.result.message, message);
      assert.equal(row.busy, false);
      assert.equal(row.canAct, true, "a failed approval can be tried again");
    }
  });

  test("the observation's own author is recognised from the live uid", () => {
    const h = harness({ uid: "tech" });
    h.start();
    h.open();
    assert.equal(h.desk.state.rows[0].own, true);
    h.uid = "someone";
    h.desk.setOnline(true);
    h.items.at(-1).onData([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }]);
    assert.equal(h.desk.state.rows[0].own, false);
  });
});

describe("evidence crop", () => {
  test("loads once on demand and shows the bytes", async () => {
    const h = harness();
    h.start();
    h.open();
    h.cropResult = new Uint8Array([1, 2, 3]);
    const first = h.desk.showCrop("op-1");
    await h.desk.showCrop("op-1");
    await first;
    assert.deepEqual(h.crops, [["item-1", "op-1"]]);
    assert.equal(h.desk.state.rows[0].crop.status, "shown");
    assert.deepEqual([...h.desk.state.rows[0].crop.bytes], [1, 2, 3]);
  });

  test("a missing crop is 'none' and a failure is a message with a retry path", async () => {
    const h = harness();
    h.start();
    h.open();
    h.cropResult = null;
    await h.desk.showCrop("op-1");
    assert.equal(h.desk.state.rows[0].crop.status, "none");
    h.cropResult = Object.assign(new Error("x"), { code: "permission-denied" });
    await h.desk.showCrop("op-1");
    assert.deepEqual([h.desk.state.rows[0].crop.status, h.desk.state.rows[0].crop.message], ["error", "You no longer have access to this data."]);
  });

  test("crops are not loaded for a non-reviewer", async () => {
    const h = harness();
    h.as({ kind: "member", role: "technician" });
    await h.desk.showCrop("op-1");
    assert.equal(h.crops.length, 0);
  });
});

describe("network", () => {
  test("the offline and online events drive the banner and the approve buttons without a reload", () => {
    const h = harness();
    h.start();
    h.open();
    const target = new EventTarget();
    const unbind = bindNetwork(target, h.desk);
    target.dispatchEvent(new Event("offline"));
    assert.equal(h.desk.state.offlineBanner, DESK_TEXT.offlineBanner);
    assert.equal(h.desk.state.rows[0].canAct, false);
    target.dispatchEvent(new Event("online"));
    assert.equal(h.desk.state.offlineBanner, null);
    assert.equal(h.desk.state.rows[0].canAct, true);
    unbind();
    target.dispatchEvent(new Event("offline"));
    assert.equal(h.desk.state.offlineBanner, null, "unbound listeners no longer react");
  });

  test("the offline banner also shows on the not-a-reviewer screens", () => {
    const h = harness();
    h.as({ kind: "member", role: "technician" });
    h.desk.setOnline(false);
    assert.equal(h.desk.state.offlineBanner, DESK_TEXT.offlineBanner);
  });

  test("starting offline shows the banner at once", () => {
    const h = harness({ online: false });
    assert.equal(h.desk.state.offlineBanner, DESK_TEXT.offlineBanner);
  });

  test("a quota failure while approving shows the daily-limit text, keeps the row, and allows a later try", async () => {
    const h = harness({ uid: "rev" });
    h.start();
    h.open();
    h.approveResult = () => { throw Object.assign(new Error("secret"), { code: "resource-exhausted" }); };
    await h.desk.approveRow("op-1", "p01");
    const row = h.desk.state.rows[0];
    assert.equal(row.result.message, "The free daily limit was reached. Try again tomorrow.");
    assert.equal(h.approveCalls.length, 1);
    assert.equal(row.canAct, true);
    assert.equal(h.desk.state.showRows, true, "the observations stay on screen");
  });
});

describe("the Open in Review link", () => {
  const items = [{ itemId: "item-1", revision: 7, catalogVersion: "v1" }, { itemId: "item-3", revision: 7, catalogVersion: "v1" }];

  test("the linked item is selected when the list first arrives, and its observation is named in the state", () => {
    const h = harness({ preferred: { itemId: "item-3", opId: "op-9" } });
    h.start(items);
    assert.equal(h.desk.state.selectedId, "item-3");
    assert.equal(h.desk.state.focusOpId, "op-9");
    assert.deepEqual(h.active(h.obs).map(w => w.itemId), ["item-3"], "only the linked item's listeners run");
  });

  test("an item that is not in the list (missing, or not visible to this reviewer) falls back to the normal picker", () => {
    const h = harness({ preferred: { itemId: "item-99", opId: "op-9" } });
    h.start(items);
    assert.equal(h.desk.state.selectedId, null);
    assert.equal(h.desk.state.focusOpId, null);
    assert.equal(h.desk.state.message, DESK_TEXT.chooseItem);
    h.desk.selectItem("item-1");
    assert.equal(h.desk.state.selectedId, "item-1", "the picker still works");
  });

  test("the link is used once: a later change of item, or a refreshed list, does not pull the reviewer back", () => {
    const h = harness({ preferred: { itemId: "item-3", opId: "op-9" } });
    h.start(items);
    h.desk.selectItem("item-1");
    h.items.at(-1).onData(items);
    assert.equal(h.desk.state.selectedId, "item-1");
    assert.equal(h.desk.state.focusOpId, null, "the observation belongs to the linked item only");
  });

  test("no link: nothing is chosen for the reviewer, as before", () => {
    const h = harness();
    h.start(items);
    assert.equal(h.desk.state.selectedId, null);
  });

  test("a technician with the link gets no listeners and no selection", () => {
    const h = harness({ preferred: { itemId: "item-3", opId: "op-9" } });
    h.as({ kind: "member", role: "technician" });
    assert.equal(h.items.length, 0);
    assert.equal(h.desk.state.selectedId, null);
  });
});

describe("the first item with observations is chosen on load", () => {
  const items = [1, 2, 3, 4].map(n => ({ itemId: `item-${n}`, revision: 7, catalogVersion: "v1" }));
  const answer = (h, itemId, list) => h.obs.filter(w => w.itemId === itemId && !w.stopped).at(-1)?.onData(list);

  test("items are looked at in order: empty ones are skipped, the first with an observation is selected and its desk loads", () => {
    const h = harness({ autoSelect: true });
    h.start(items);
    assert.equal(h.desk.state.selectedId, null, "still looking");
    assert.deepEqual(h.obs.map(w => w.itemId), ["item-1"], "one probe at a time");
    answer(h, "item-1", []);
    assert.deepEqual(h.obs.map(w => w.itemId), ["item-1", "item-2"]);
    assert.equal(h.obs[0].stopped, true, "an empty item's probe is closed");
    answer(h, "item-2", [obs("op-7")]);
    assert.equal(h.desk.state.selectedId, "item-2");
    assert.equal(h.active(h.obs).filter(w => w.itemId === "item-2").length, 1, "the selected item's own listener runs");
    assert.equal(h.active(h.obs).some(w => w.itemId === "item-1" || w.itemId === "item-3"), false, "no probe is left running");
    answer(h, "item-2", [obs("op-7")]); // the selected item's own listener delivers
    h.dec.at(-1).onData([]);
    h.parts.at(-1)?.onData(parts);
    assert.equal(h.desk.state.rows.length, 1);
  });

  test("no item has observations, or a probe fails: the empty placeholder stays and the picker works", () => {
    const h = harness({ autoSelect: true });
    h.start(items.slice(0, 2));
    answer(h, "item-1", []);
    h.obs.at(-1).onError(new Error("denied"));
    assert.equal(h.desk.state.selectedId, null);
    assert.equal(h.desk.state.message, DESK_TEXT.chooseItem);
    assert.equal(h.active(h.obs).length, 0);
    h.desk.selectItem("item-2");
    assert.equal(h.desk.state.selectedId, "item-2");
  });

  test("a link wins over the probe; with a missing link item the probe still runs", () => {
    const a = harness({ autoSelect: true, preferred: { itemId: "item-3", opId: "x" } });
    a.start(items);
    assert.equal(a.desk.state.selectedId, "item-3");
    assert.deepEqual(a.obs.map(w => w.itemId), ["item-3"], "no probing when the link is usable");
    const b = harness({ autoSelect: true, preferred: { itemId: "item-99", opId: "x" } });
    b.start(items);
    assert.deepEqual(b.obs.map(w => w.itemId), ["item-1"]);
  });

  test("the reviewer choosing an item while it looks wins, and a late answer changes nothing; leaving the desk closes the probe", () => {
    const h = harness({ autoSelect: true });
    h.start(items);
    h.desk.selectItem("item-4");
    const probe = h.obs.find(w => w.itemId === "item-1");
    probe.onData([obs("op-1")]);
    assert.equal(h.desk.state.selectedId, "item-4");
    const g = harness({ autoSelect: true });
    g.start(items);
    g.as({ kind: "member", role: "technician" });
    assert.equal(g.active(g.obs).length, 0, "no listener survives losing the reviewer role");
  });

  test("a re-delivered item list does not start the search again, and off by default", () => {
    const h = harness({ autoSelect: true });
    h.start(items);
    answer(h, "item-1", [obs("op-1")]);
    const count = h.obs.length;
    h.items.at(-1).onData(items);
    assert.equal(h.obs.length, count);
    const quiet = harness();
    quiet.start(items);
    assert.equal(quiet.obs.length, 0);
    assert.equal(quiet.desk.state.selectedId, null);
  });
});
