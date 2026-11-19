import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mountNav, NAV_LINKS, roleChipText } from "./nav.js";
import { createReviewDesk } from "./review-desk.js";
import { approveMessage } from "./approve.js";
import { renderDesk } from "./review-view.js";

// A minimal DOM: enough to render into, look inside, and click. Assigning HTML strings throws on purpose.
class FakeEl {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = "";
    this._text = "";
    this.disabled = false;
  }
  set ["inner" + "HTML"](_) { throw new Error("HTML strings are not allowed"); }
  get textContent() { return this._text; }
  set textContent(value) { this._text = String(value); this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this._text = ""; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, handler) { this.listeners[name] = handler; }
  click() { return this.listeners.click?.(); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
  find(predicate) { return this.all().filter(predicate); }
  text() { return [this._text, ...this.children.map(child => child.text())].filter(Boolean).join(" "); }
}
const fakeDoc = { createElement: tag => new FakeEl(tag) };
const urls = () => {
  const log = { created: [], revoked: 0 };
  return { log, create: bytes => { log.created.push([...bytes]); return `blob:${log.created.length}`; }, revokeAll: () => { log.revoked++; } };
};
const buttons = root => root.find(node => node.tagName === "button");
const buttonByLabel = (root, label) => buttons(root).find(node => node.textContent === label);

const ts = ms => ({ toMillis: () => ms });
const parts = [
  { id: "p01", manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" },
  { id: "p02", manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" },
  { id: "p03", manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" },
];
const obs = (opId, over = {}) => ({
  id: opId, opId, actorUid: "tech-uid-123456", receivedAt: ts(1000), baseRevision: 7, catalogVersion: "v1",
  manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B", engine: "manual", matchResult: "AMBIGUOUS", ...over,
});

// A real controller on stub listeners, so the view is tested against real states.
function desk({ uid = "rev-uid-999999", observations = [obs("op-1")], decisions = [], partList = parts, item = { itemId: "item-1", revision: 7, catalogVersion: "v1", state: "OPEN" } } = {}) {
  const calls = [];
  const watchers = { items: null, obs: null, dec: null, parts: null };
  const d = createReviewDesk({
    wid: "demo", getUid: () => uid,
    watchItems: onData => { watchers.items = onData; return () => {}; },
    watchObservations: (_id, onData) => { watchers.obs = onData; return () => {}; },
    watchDecisions: (_id, onData) => { watchers.dec = onData; return () => {}; },
    watchParts: (_version, onData) => { watchers.parts = onData; return () => {}; },
    loadCrop: async () => null,
    approve: async args => { calls.push(args); return { decisionId: "0123456789abcdef0123456789abcdef", decision: {}, receipt: false }; },
    approveMessage,
    isOnline: () => true,
  });
  d.sessionChanged({ kind: "member", role: "reviewer" }, { text: "Demo session · reviewer · workspace demo", buttons: [] });
  watchers.items([item]);
  d.selectItem("item-1");
  watchers.obs(observations);
  watchers.dec(decisions);
  watchers.parts(partList);
  return { d, calls, watchers };
}

function draw(state, handlers = {}, u = urls()) {
  const root = new FakeEl("div");
  renderDesk(fakeDoc, root, state, handlers, u);
  return { root, urls: u };
}

describe("reviewer desk view", () => {
  test("a card shows chips, the three fields, who captured it and the candidates, with no full uid", () => {
    const { d } = desk({ observations: [obs("op-1", { baseRevision: 5 })] });
    const { root } = draw(d.state);
    const text = root.text();
    assert.match(text, /Engine: manual/);
    assert.match(text, /Match: AMBIGUOUS/);
    assert.match(text, /Based on revision 5 · current is 7\. Confirm against the current revision\./);
    assert.match(text, /Manufacturer ACME Part number PSU-0X4F-750 Revision B/);
    assert.match(text, /Captured by another user\./);
    assert.doesNotMatch(text, /tech-uid|rev-uid/);
    assert.ok(buttonByLabel(root, "Approve ACME PSU-0X4F-750 · Rev B"));
    assert.ok(buttonByLabel(root, "Approve ACME PSU-0X4F-750 · Rev 8"));
    assert.equal(buttonByLabel(root, "Approve ACME FAN-24V-120 · Rev A"), undefined, "only the ambiguous bucket");
  });

  test("an own observation shows 'Captured by you.', disabled approve buttons and the reason", () => {
    const { d } = desk({ observations: [obs("op-1", { actorUid: "rev-uid-999999" })] });
    const { root } = draw(d.state);
    assert.match(root.text(), /Captured by you\./);
    assert.match(root.text(), /You can't approve your own observation\./);
    assert.ok(buttons(root).filter(b => b.textContent.startsWith("Approve ")).every(b => b.disabled));
  });

  test("a decided observation shows the decision and no candidate buttons", () => {
    const { d } = desk({ decisions: [{ id: "x", opId: "op-1", decidedPartId: "p02", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.match(root.text(), /Decided by you: ACME PSU-0X4F-750 · Rev 8 · revision 7 → 8/);
    assert.equal(buttons(root).filter(b => b.textContent.startsWith("Approve ")).length, 0);
  });

  test("a decided observation does not carry a stale chip, even if the item moved on because of it", () => {
    const { d } = desk({ item: { itemId: "item-1", revision: 8, catalogVersion: "v1", state: "DECIDED" }, decisions: [{ id: "x", opId: "op-1", decidedPartId: "p01", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.equal(root.find(node => node.className === "chip chip-stale").length, 0);
    assert.match(root.text(), /Decided/);
  });

  test("clicking Approve calls the controller with the opId and the part doc id", () => {
    const { d, calls } = desk();
    const clicks = [];
    const { root } = draw(d.state, { approveRow: (opId, partId) => clicks.push([opId, partId]) });
    buttonByLabel(root, "Approve ACME PSU-0X4F-750 · Rev 8").click();
    assert.deepEqual(clicks, [["op-1", "p02"]]);
    assert.equal(calls.length, 0);
  });

  test("a stale observation shows the confirmation step and approve after it", async () => {
    const { d, calls } = desk({ observations: [obs("op-1", { baseRevision: 5 })] });
    const handlers = { approveRow: (o, p) => d.approveRow(o, p), confirmStale: () => d.confirmStale(), cancelStale: () => d.cancelStale() };
    let { root } = draw(d.state, handlers);
    await buttonByLabel(root, "Approve ACME PSU-0X4F-750 · Rev B").click();
    ({ root } = draw(d.state, handlers));
    assert.match(root.text(), /Approve anyway\?/);
    assert.equal(calls.length, 0);
    await buttonByLabel(root, "Confirm approval").click();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].confirmStale, true);
    ({ root } = draw(d.state, handlers));
    assert.match(root.text(), /Approved\. Decision 01234567/);
  });

  test("with no candidates the full catalog is offered in a collapsed section", () => {
    const { d } = desk({ observations: [obs("op-1", { partNumber: "UNKNOWN-1" })] });
    const { root } = draw(d.state);
    assert.match(root.text(), /No catalog candidate matches this read\./);
    assert.ok(root.find(node => node.tagName === "details").length === 1);
    assert.match(root.text(), /Choose from the full catalog/);
    assert.equal(buttons(root).filter(b => b.textContent.startsWith("Approve ")).length, 3);
  });

  test("the offline banner is a status line and the approve buttons are disabled with a reason", () => {
    const { d } = desk();
    d.setOnline(false);
    const { root } = draw(d.state);
    const banner = root.find(node => node.className === "banner")[0];
    assert.equal(banner.textContent, "You are offline. Approving needs a connection.");
    assert.equal(banner.attributes.role, "status");
    assert.match(root.text(), /Approving needs a connection/);
    assert.ok(buttons(root).filter(b => b.textContent.startsWith("Approve ")).every(b => b.disabled));
  });

  test("crops: a button, then an image from a blob URL, revoked at the next render", async () => {
    const { d } = desk();
    const u = urls();
    let { root } = draw(d.state, { showCrop: opId => d.showCrop(opId) }, u);
    assert.ok(buttonByLabel(root, "Show evidence crop"));
    // Build a state with shown bytes through a second desk whose loader returns data.
    const calls = [];
    const shown = (() => {
      const w = {};
      const x = createReviewDesk({
        wid: "demo", getUid: () => "rev", approve: async () => ({}), approveMessage,
        watchItems: cb => { w.items = cb; return () => {}; }, watchObservations: (_id, cb) => { w.obs = cb; return () => {}; },
        watchDecisions: (_id, cb) => { w.dec = cb; return () => {}; }, watchParts: (_version, cb) => { w.parts = cb; return () => {}; },
        loadCrop: async (...args) => { calls.push(args); return new Uint8Array([9, 8]); },
      });
      x.sessionChanged({ kind: "member", role: "reviewer" }, { text: "", buttons: [] });
      w.items([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }]);
      x.selectItem("item-1");
      w.obs([obs("op-1")]); w.dec([]); w.parts(parts);
      return x;
    })();
    await shown.showCrop("op-1");
    ({ root } = draw(shown.state, {}, u));
    const image = root.find(node => node.tagName === "img")[0];
    assert.equal(image.src, "blob:1");
    assert.deepEqual(u.log.created, [[9, 8]]);
    const revokedBefore = u.log.revoked;
    draw(shown.state, {}, u);
    assert.ok(u.log.revoked > revokedBefore, "each render revokes the previous render's URLs first");
  });

  test("a missing crop says so", async () => {
    const { d } = desk();
    await d.showCrop("op-1");
    const { root } = draw(d.state);
    assert.match(root.text(), /No crop shared\./);
  });

  test("a listener error renders an alert and a Retry button, never a blank desk", () => {
    const w = {};
    const d = createReviewDesk({
      wid: "demo", getUid: () => "rev", approve: async () => ({}), approveMessage, loadCrop: async () => null,
      watchItems: (onData, onError) => { w.onError = onError; return () => {}; },
      watchObservations: () => () => {}, watchDecisions: () => () => {}, watchParts: () => () => {},
    });
    d.sessionChanged({ kind: "member", role: "reviewer" }, { text: "", buttons: [] });
    w.onError({ code: "resource-exhausted" });
    let retried = 0;
    const { root } = draw(d.state, { retry: () => { retried++; } });
    const alert = root.find(node => node.attributes.role === "alert")[0];
    assert.equal(alert.textContent, "The free daily limit was reached. Try again tomorrow.");
    buttonByLabel(root, "Retry").click();
    assert.equal(retried, 1);
  });

  test("a technician sees the switch message and the session buttons, and no cards", () => {
    const d = createReviewDesk({
      wid: "demo", getUid: () => "t", approve: async () => ({}), approveMessage, loadCrop: async () => null,
      watchItems: () => () => {}, watchObservations: () => () => {}, watchDecisions: () => () => {}, watchParts: () => () => {},
    });
    d.sessionChanged({ kind: "member", role: "technician" }, { text: "Demo session · technician · workspace demo", buttons: [{ label: "Switch to reviewer", action: "reviewer", disabled: false }] });
    const actions = [];
    const { root } = draw(d.state, { sessionAction: action => actions.push(action) });
    assert.match(root.text(), /Switch to reviewer to review observations\./);
    assert.equal(root.find(node => node.tagName === "article").length, 0);
    buttonByLabel(root, "Switch to reviewer").click();
    assert.deepEqual(actions, ["reviewer"]);
  });

  test("not signed in shows the session text and its button", () => {
    const d = createReviewDesk({
      wid: "demo", getUid: () => null, approve: async () => ({}), approveMessage, loadCrop: async () => null,
      watchItems: () => () => {}, watchObservations: () => () => {}, watchDecisions: () => () => {}, watchParts: () => () => {},
    });
    d.sessionChanged({ kind: "signedOut" }, { text: "Not signed in.", buttons: [{ label: "Try the demo", action: "signIn", disabled: false }] });
    const { root } = draw(d.state, { sessionAction: () => {} });
    assert.match(root.text(), /Not signed in\./);
    assert.ok(buttonByLabel(root, "Try the demo"));
  });

  test("the item picker lists the items and reports the choice", () => {
    const { d } = desk();
    const picked = [];
    const { root } = draw(d.state, { selectItem: id => picked.push(id) });
    const select = root.find(node => node.tagName === "select")[0];
    assert.deepEqual(select.children.map(option => option.textContent), ["Choose an item…", "item-1 · revision 7"]);
    assert.equal(select.value, "item-1");
    select.value = "";
    select.listeners.change();
    assert.deepEqual(picked, [""]);
  });

  test("an item with no observations shows the empty text", () => {
    const { d } = desk({ observations: [] });
    assert.match(draw(d.state).root.text(), /No observations yet\. Save one on the Capture page\./);
  });

  test("rendering never assigns an HTML string (the fake DOM throws on it)", () => {
    const { d } = desk();
    assert.doesNotThrow(() => draw(d.state));
  });
});

describe("shared header", () => {
  test("links to both pages, marks the current page and shows the role chip", () => {
    for (const current of ["capture", "review"]) {
      const container = new FakeEl("nav");
      const nav = mountNav(fakeDoc, container, current);
      const links = container.find(node => node.tagName === "a");
      assert.deepEqual(links.map(link => [link.textContent, link.href]), NAV_LINKS.map(link => [link.label, link.href]));
      const marked = links.filter(link => link.attributes["aria-current"] === "page");
      assert.deepEqual(marked.map(link => link.textContent), [current === "capture" ? "Capture" : "Review"]);
      const chip = container.find(node => node.className === "chip chip-role")[0];
      nav.setRole({ kind: "member", role: "reviewer" });
      assert.equal(chip.textContent, "Role: reviewer");
    }
  });

  test("the role chip covers every session state without a uid", () => {
    assert.equal(roleChipText({ kind: "member", role: "technician" }), "Role: technician");
    assert.equal(roleChipText({ kind: "signedOut" }), "Not joined");
    assert.equal(roleChipText({ kind: "noMembership" }), "Not joined");
    assert.equal(roleChipText({ kind: "inactive" }), "Access removed");
    assert.equal(roleChipText({ kind: "closed" }), "Demo closed");
    assert.equal(roleChipText({ kind: "loading" }), "Checking sign-in…");
    assert.equal(roleChipText({ kind: "error", base: { kind: "member", role: "reviewer" } }), "Role: reviewer");
    assert.equal(roleChipText(undefined), "Not joined");
  });
});
