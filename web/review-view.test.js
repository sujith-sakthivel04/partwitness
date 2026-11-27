import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mountNav, NAV_LINKS, roleChipText, switchTarget } from "./nav.js";
import { createReviewDesk } from "./review-desk.js";
import { approveMessage } from "./approve.js";
import { renderDesk } from "./review-view.js";
import { revisionMessage, staleMessage } from "./approve.js";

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
  d.sessionChanged({ kind: "member", role: "reviewer" }, { text: "Demo session: reviewer, workspace demo", buttons: [] });
  watchers.items([item]);
  d.selectItem(item.itemId);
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
    assert.match(text, /Based on version 5, current is 7\. Confirm against the current version./);
    assert.match(text, /Manufacturer ACME Part number PSU-0X4F-750 Revision B/);
    assert.match(text, /Captured by another user\./);
    assert.doesNotMatch(text, /tech-uid|rev-uid/);
    assert.ok(buttonByLabel(root, "Approve ACME PSU-0X4F-750 Rev B"));
    assert.ok(buttonByLabel(root, "Approve ACME PSU-0X4F-750 Rev 8"));
    assert.equal(buttonByLabel(root, "Approve ACME FAN-24V-120 Rev A"), undefined, "only the ambiguous bucket");
  });

  test("an own observation shows 'Captured by you.', disabled approve buttons and the reason", () => {
    const { d } = desk({ observations: [obs("op-1", { actorUid: "rev-uid-999999" })] });
    const { root } = draw(d.state);
    assert.match(root.text(), /Captured by you\./);
    assert.match(root.text(), /You saved this observation; a different reviewer must approve it\./);
    assert.ok(buttons(root).filter(b => b.textContent.startsWith("Approve ")).every(b => b.disabled));
  });

  test("a decided observation shows the decision and no candidate buttons", () => {
    const { d } = desk({ decisions: [{ id: "x", opId: "op-1", decidedPartId: "p02", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.match(root.text(), /Decided by you: ACME PSU-0X4F-750 Rev 8, version 7 to 8/);
    assert.equal(buttons(root).filter(b => b.textContent.startsWith("Approve ")).length, 0);
  });

  test("a decided observation does not carry a stale chip, even if the item moved on because of it", () => {
    const { d } = desk({ item: { itemId: "item-1", revision: 8, catalogVersion: "v1", state: "DECIDED" }, decisions: [{ id: "x", opId: "op-1", decidedPartId: "p01", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.equal(root.find(node => node.className === "chip chip-stale").length, 0);
    assert.match(root.text(), /Decided/);
  });

  test("each candidate shows a character comparison: look-alikes ringed, differences marked, in words too", () => {
    const { d } = desk({ observations: [obs("op-1", { revision: "B" })] });
    const { root } = draw(d.state);
    const cells = root.find(node => /^cell cell-/.test(node.className));
    const kinds = new Set(cells.map(node => node.className.split(" ")[1]));
    assert.ok(kinds.has("cell-same") && kinds.has("cell-lookalike"), "B against 8 is a look-alike");
    assert.ok(root.find(node => node.className === "compare-cells").every(node => node.attributes["aria-hidden"] === "true"));
    assert.match(root.text(), /Revision: B against 8 can be mistaken for each other/);
  });

  test("approve buttons are stamps, and the proposals sit beside the observed plate", () => {
    const { d } = desk();
    const { root } = draw(d.state);
    assert.ok(buttons(root).filter(b => b.textContent.startsWith("Approve ")).every(b => b.className === "stamp"));
    const card = root.find(node => node.className === "card")[0];
    assert.deepEqual(card.children.map(node => node.className), ["chips", "observed", "proposals", "result"]);
  });

  test("decided rows get an oxblood mark with the revision change, and a ledger line", () => {
    const { d } = desk({ decisions: [{ id: "x", opId: "op-1", decidedPartId: "p02", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.equal(root.find(node => /stamp-mark/.test(node.className)).length, 1);
    const ledger = root.find(node => node.className === "ledger")[0];
    assert.match(ledger.text(), /version 7 to 8/);
  });

  test("a decided card shows the approved part and its comparison, and the sentence only in the ledger", () => {
    const { d } = desk({ decisions: [{ id: "x", opId: "op-1", decidedPartId: "p02", actorUid: "rev-uid-999999", fromRevision: 7, toRevision: 8 }] });
    const { root } = draw(d.state);
    assert.equal(root.text().split("Decided by you:").length - 1, 1, "the sentence appears once");
    const card = root.find(node => node.className === "card")[0];
    assert.match(card.text(), /Approved part ACME PSU-0X4F-750 Rev 8/);
    assert.ok(card.find(node => /^cell cell-/.test(node.className)).length > 0);
    assert.equal(card.find(node => node.className === "stamp-mark").length, 1);
  });

  test("clicking Approve calls the controller with the opId and the part doc id", () => {
    const { d, calls } = desk();
    const clicks = [];
    const { root } = draw(d.state, { approveRow: (opId, partId) => clicks.push([opId, partId]) });
    buttonByLabel(root, "Approve ACME PSU-0X4F-750 Rev 8").click();
    assert.deepEqual(clicks, [["op-1", "p02"]]);
    assert.equal(calls.length, 0);
  });

  test("a stale observation shows the confirmation step and approve after it", async () => {
    const { d, calls } = desk({ observations: [obs("op-1", { baseRevision: 5 })] });
    const handlers = { approveRow: (o, p) => d.approveRow(o, p), confirmStale: () => d.confirmStale(), cancelStale: () => d.cancelStale() };
    let { root } = draw(d.state, handlers);
    await buttonByLabel(root, "Approve ACME PSU-0X4F-750 Rev B").click();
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
    d.sessionChanged({ kind: "member", role: "technician" }, { text: "Demo session: technician, workspace demo", buttons: [{ label: "Switch to reviewer", action: "reviewer", disabled: false }] });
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
    assert.deepEqual(select.children.map(option => option.textContent), ["Choose an item…", "Demo item 1"]);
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

describe("reviewer desk table and drawer", () => {
  const many = [
    obs("op-1", { partNumber: "PSU-0X4F-750" }),
    obs("op-2", { partNumber: "FAN-24V-120", revision: "A", matchResult: "UNIQUE" }),
    obs("op-3", { partNumber: "RLY-5S10-24", actorUid: "rev-uid-999999" }),
  ];
  const mount = (over = {}) => {
    const { d } = desk({ observations: many, ...over });
    const root = new FakeEl("div");
    const handlers = {};
    const redraw = () => renderDesk(fakeDoc, root, d.state, handlers, urls());
    redraw();
    return { root, redraw, d };
  };
  const rowsOf = root => root.find(node => node.tagName === "tr" && /^row/.test(node.className));
  const cellText = tr => tr.children.map(td => td.text());
  const key = (node, name, extra = {}) => node.listeners.keydown({ key: name, target: node, preventDefault() {}, ...extra });

  test("one row per observation, with counts, status pills that carry their text, and a result count", () => {
    const { root } = mount();
    assert.equal(rowsOf(root).length, 3);
    assert.match(root.find(node => node.className === "kpis")[0].text(), /Pending 3 Stale 0 Decided 0/);
    assert.match(root.find(node => node.className === "count")[0].text(), /3 of 3 observations/);
    const pills = root.find(node => /^pill /.test(node.className));
    assert.ok(pills.length >= 6 && pills.every(node => node.text().length > 0));
  });

  test("sorting by a header orders the rows, a second click reverses, and aria-sort says which", () => {
    const { root, redraw } = mount();
    const header = label => root.find(node => node.className === "sorter" && node.textContent === label)[0];
    header("Part number").click();
    redraw();
    assert.deepEqual(rowsOf(root).map(tr => cellText(tr)[1]), ["FAN-24V-120", "PSU-0X4F-750", "RLY-5S10-24"]);
    assert.equal(root.find(node => node.tagName === "th" && node.attributes["aria-sort"] === "ascending").length, 1);
    header("Part number").click();
    redraw();
    assert.deepEqual(rowsOf(root).map(tr => cellText(tr)[1]), ["RLY-5S10-24", "PSU-0X4F-750", "FAN-24V-120"]);
  });

  test("the status filter and the search narrow the rows, and zero results say so with a way back", () => {
    const { root, redraw } = mount();
    root.find(node => node.id === "row-search")[0].value = "fan";
    root.find(node => node.id === "row-search")[0].listeners.input();
    redraw();
    assert.equal(rowsOf(root).length, 1);
    assert.match(root.find(node => node.className === "count")[0].text(), /1 of 3 observations/);
    root.find(node => node.id === "row-search")[0].value = "zzz";
    root.find(node => node.id === "row-search")[0].listeners.input();
    redraw();
    assert.equal(rowsOf(root).length, 0);
    assert.match(root.text(), /No observations match these filters\./);
    buttonByLabel(root, "Clear filters").click();
    redraw();
    assert.equal(rowsOf(root).length, 3);
  });

  test("filtering never touches the model: the same rows still hold their cards", () => {
    const { root, redraw, d } = mount();
    root.find(node => node.id === "status-filter")[0].value = "decided";
    root.find(node => node.id === "status-filter")[0].listeners.change();
    redraw();
    assert.equal(rowsOf(root).length, 0);
    assert.equal(root.find(node => node.className === "card").length, d.state.rows.length);
  });

  test("Enter opens the drawer on that row, Escape closes it, and arrows move between rows", () => {
    const { root, redraw } = mount();
    const body = root.find(node => node.tagName === "tbody")[0];
    let rows = rowsOf(root);
    assert.equal(rows[0].attributes.tabindex, "0");
    key(body, "ArrowDown", { target: rows[0] });
    assert.deepEqual(rowsOf(root).map(tr => tr.attributes.tabindex), ["-1", "0", "-1"]);
    key(body, "Enter", { target: rows[1] });
    redraw();
    const layer = () => root.find(node => /^drawer-layer/.test(node.className))[0];
    assert.equal(layer().hidden, false);
    const open = root.find(node => node.className === "card" && node.hidden === false);
    assert.equal(open.length, 1);
    assert.match(open[0].text(), /FAN-24V-120/);
    assert.equal(rowsOf(root)[1].className, "row is-open");
    const drawer = root.find(node => node.attributes.role === "dialog")[0];
    drawer.listeners.keydown({ key: "Escape", preventDefault() {} });
    redraw();
    assert.equal(layer().hidden, true);
    assert.equal(rowsOf(root).every(tr => tr.className === "row"), true);
  });

  test("the evidence panel names itself as a dialog that is not modal, and the open row's controls are in it", () => {
    const { root, redraw } = mount();
    rowsOf(root)[0].click();
    redraw();
    const drawer = root.find(node => node.attributes.role === "dialog")[0];
    assert.equal(drawer.attributes["aria-modal"], "false", "the review page now shows the evidence inline, beside the table");
    assert.match(drawer.className, /^drawer/);
    assert.equal(root.find(node => /^scrim/.test(node.className)).length, 1);
    assert.ok(buttons(drawer).some(b => b.textContent === "Close"));
    assert.ok(buttons(drawer).some(b => b.textContent.startsWith("Approve ")));
  });

  test("while loading, skeleton rows stand in for the table", () => {
    const { d } = desk();
    const state = { ...d.state, showRows: false, rows: [], message: "Loading observations…" };
    const root = new FakeEl("div");
    renderDesk(fakeDoc, root, state, {}, urls());
    assert.equal(root.find(node => node.className === "skeleton").length, 1);
    assert.equal(root.find(node => node.tagName === "table").length, 0);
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
      assert.equal(chip.textContent, "Reviewer");
    }
  });

  test("the header's role chip and Switch role button follow the session and ask for the other role", () => {
    const container = new FakeEl("nav");
    const chip = new FakeEl("span");
    const button = new FakeEl("button");
    const asked = [];
    const nav = mountNav(fakeDoc, container, "capture", { roleChip: chip, switchButton: button, onSwitchRole: role => asked.push(role) });
    nav.setRole({ kind: "member", role: "technician" });
    assert.equal(chip.textContent, "Technician");
    assert.equal(button.hidden, false);
    button.click();
    assert.deepEqual(asked, ["reviewer"]);
    nav.setRole({ kind: "member", role: "reviewer", demoClosed: true });
    assert.equal(button.hidden, true, "a closed demo denies role switches, so none is offered");
    nav.setRole({ kind: "signedOut" });
    assert.equal(button.hidden, true);
    assert.equal(switchTarget({ kind: "error", base: { kind: "member", role: "reviewer" } }), "technician");
    assert.equal(switchTarget({ kind: "joining" }), null);
  });

  test("the role chip covers every session state without a uid", () => {
    assert.equal(roleChipText({ kind: "member", role: "technician" }), "Technician");
    assert.equal(roleChipText({ kind: "signedOut" }), "Not joined");
    assert.equal(roleChipText({ kind: "noMembership" }), "Not joined");
    assert.equal(roleChipText({ kind: "inactive" }), "Access removed");
    assert.equal(roleChipText({ kind: "closed" }), "Demo closed");
    assert.equal(roleChipText({ kind: "loading" }), "Checking sign-in…");
    assert.equal(roleChipText({ kind: "error", base: { kind: "member", role: "reviewer" } }), "Reviewer");
    assert.equal(roleChipText(undefined), "Not joined");
  });
});

describe("hostile data on the reviewer desk", () => {
  const ALLOWED_TAGS = new Set(["div", "p", "span", "dl", "dt", "dd", "article", "ul", "li", "h4", "button", "details", "summary", "select", "option", "label", "input", "table", "thead", "tbody", "tr", "th", "td"]);
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

  const HOSTILE = [
    "<img src=x onerror=alert(1)>", "\"><script>alert(1)</script>", "javascript:alert(document.cookie)", "'; DROP TABLE items;--",
    "PSU-\u202e057-F4X0-USP", "ACME\u200b\u200d\ufeff", "e\u0301".repeat(60), "NUL\u0000BYTE", "X".repeat(10_000), "a\ud800b", "\u2028\u2029", "{{constructor.constructor('alert(1)')()}}",
  ];

  function everyText(root) {
    return root.all().flatMap(node => [node._text, ...Object.values(node.attributes)]).filter(Boolean);
  }

  test("hostile strings in every observation field render as plain text: no element or attribute comes from data", () => {
    const observations = HOSTILE.map((text, i) => obs(`op-${i}`, { manufacturer: text, partNumber: text, revision: text, engine: text, matchResult: text, receivedAt: ts(1000 + i) }));
    const { d } = desk({ observations });
    const { root } = draw(d.state);
    for (const node of root.all()) assert.ok(ALLOWED_TAGS.has(node.tagName) || node === root, `unexpected element ${node.tagName}`);
    for (const node of root.all()) {
      for (const name of Object.keys(node.attributes)) assert.ok(["role", "aria-current", "aria-hidden", "aria-sort", "aria-modal", "aria-label", "tabindex"].includes(name), `unexpected attribute ${name}`);
      assert.equal(node.src, undefined);
      assert.equal(node.href, undefined);
      assert.equal(node.onerror, undefined);
    }
    assert.equal(root.find(node => node.tagName === "article").length, HOSTILE.length, "every card still renders");
    const text = root.text();
    assert.ok(text.includes("<img src=x onerror=alert(1)>"), "markup is shown as text");
    assert.ok(text.includes("javascript:alert(document.cookie)"));
  });

  test("hidden and reordering characters show as visible markers, never as themselves", () => {
    const { d } = desk({ observations: [obs("op-1", { partNumber: "PSU-\u202e057-F4X0-USP", manufacturer: "ACME\u200b\u200d\ufeff", revision: "NUL\u0000BYTE" })] });
    const { root } = draw(d.state);
    for (const text of everyText(root)) assert.ok(!HIDDEN.test(text), `a hidden character reached the page: ${JSON.stringify(text)}`);
    const text = root.text();
    assert.match(text, /PSU-⟨U\+202E⟩057-F4X0-USP/);
    assert.match(text, /ACME⟨U\+200B⟩⟨U\+200D⟩⟨U\+FEFF⟩/);
    assert.match(text, /NUL⟨U\+0000⟩BYTE/);
  });

  test("a 10,000-character field is capped on screen", () => {
    const { d } = desk({ observations: [obs("op-1", { manufacturer: "X".repeat(10_000), partNumber: "Y".repeat(10_000), revision: "Z".repeat(10_000) })] });
    const { root } = draw(d.state);
    for (const node of root.all()) assert.ok(node.text().length < 2000, "no node carries a huge string");
    assert.match(root.text(), /X{120}… \(9880 more characters\)/);
  });

  test("60 combining marks and emoji stay as written (nothing else is touched)", () => {
    const marks = "e" + "\u0301".repeat(60);
    const { d } = desk({ observations: [obs("op-1", { manufacturer: marks, partNumber: "😀-1" })] });
    const { root } = draw(d.state);
    assert.ok(root.text().includes(marks));
    assert.ok(root.text().includes("😀-1"));
  });

  test("hostile part text is shown safely, and approving sends the part's real id, never display text", () => {
    const spoof = { id: "p-real", manufacturer: "ACME", partNumber: "PSU-\u202e057-F4X0-USP", revision: "B\u200b" };
    const second = { id: "p-two", manufacturer: "<b>ACME</b>", partNumber: "PSU-0X4F-750", revision: "8" };
    const { d } = desk({ partList: [spoof, second], observations: [obs("op-1", { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" })] });
    const clicks = [];
    const { root } = draw(d.state, { approveRow: (opId, partId) => clicks.push([opId, partId]) });
    const labels = buttons(root).map(b => b.textContent).filter(label => label.startsWith("Approve "));
    for (const label of labels) assert.ok(!HIDDEN.test(label), JSON.stringify(label));
    assert.ok(root.find(node => node.tagName === "button").every(b => !/[\u202e\u200b]/.test(b.textContent)));
    // The candidates come from the catalog bucket; open the full list through a read that has none.
    const none = desk({ partList: [spoof, second], observations: [obs("op-1", { partNumber: "UNKNOWN" })] });
    const full = draw(none.d.state, { approveRow: (opId, partId) => clicks.push([opId, partId]) }).root;
    const spoofButton = buttons(full).find(b => b.textContent.includes("⟨U+202E⟩"));
    assert.ok(spoofButton, "the spoofed part shows the marker");
    spoofButton.click();
    assert.deepEqual(clicks.at(-1), ["op-1", "p-real"], "the real part id, not the text");
    assert.match(full.text(), /<b>ACME<\/b>/, "markup in a part is text");
  });

  test("hostile item ids and revisions in the picker and the stale chip are safe", () => {
    const item = { itemId: "item\u202e1<script>", revision: "7\u200b", catalogVersion: "v1", state: "OPEN" };
    const { d } = desk({ item, observations: [obs("op-1", { baseRevision: 1 })] });
    const { root } = draw(d.state);
    const select = root.find(node => node.tagName === "select")[0];
    assert.equal(select.children[1].textContent, "item⟨U+202E⟩1<script>");
    for (const text of everyText(root)) assert.ok(!HIDDEN.test(text), JSON.stringify(text));
    assert.equal(select.children[1].value, "item\u202e1<script>", "the value is the real id, for lookups");
  });

  test("malformed documents degrade one card, not the page", () => {
    const observations = [
      obs("good", { receivedAt: ts(5) }),
      { id: "empty", opId: "empty", receivedAt: ts(4) },
      { id: "nums", opId: "nums", manufacturer: 42, partNumber: { a: 1 }, revision: [1, 2], baseRevision: "x", engine: 7, receivedAt: ts(3) },
      { id: "n", opId: "n", manufacturer: null, partNumber: null, revision: null, receivedAt: null },
      obs("tail", { receivedAt: ts(1) }),
    ];
    const { d } = desk({ observations });
    const { root } = draw(d.state);
    assert.equal(root.find(node => node.tagName === "article").length, 5);
    assert.match(root.text(), /⟨object⟩/);
    assert.match(root.text(), /Engine: 7/);
  });

  test("stale and revision messages that quote a hostile revision show markers and a capped length", () => {
    assert.equal(staleMessage("5\u202e", "7\u200b"), "Based on version 5⟨U+202E⟩, current is 7⟨U+200B⟩. Confirm against the current version.");
    assert.equal(revisionMessage("9\u0000"), "Item changed to version 9⟨U+0000⟩. Review again?");
    assert.match(revisionMessage("9".repeat(5000)), /^Item changed to version 9{12}… \(4988 more characters\)\. Review again\?$/);
    assert.equal(staleMessage(1, 2), "Based on version 1, current is 2. Confirm against the current version.");
  });

  test("a decided observation's decision text is safe too", () => {
    const { d } = desk({
      partList: [{ id: "p01", manufacturer: "A\u202eB", partNumber: "X", revision: "1" }],
      decisions: [{ id: "x", opId: "op-1", decidedPartId: "p01", actorUid: "someone", fromRevision: "7\u202e", toRevision: 8 }],
    });
    const { root } = draw(d.state);
    for (const text of everyText(root)) assert.ok(!HIDDEN.test(text), JSON.stringify(text));
    assert.match(root.text(), /Decided by another reviewer: A⟨U\+202E⟩B X Rev 1, version 7⟨U\+202E⟩ to 8/);
  });

  test("approving a card whose text is hostile still sends the observation's real opId", async () => {
    const { d, calls } = desk({ observations: [obs("op-real", { partNumber: "PSU-0X4F-750", manufacturer: "<img src=x onerror=1>" })] });
    const { root } = draw(d.state, { approveRow: (opId, partId) => d.approveRow(opId, partId) });
    await buttonByLabel(root, "Approve ACME PSU-0X4F-750 Rev B").click();
    assert.equal(calls[0].opId, "op-real");
    assert.equal(calls[0].decidedPartId, "p01");
  });
});

describe("checklist row C13: an item with 200 observations", () => {
  test("only the selected item is listened to, and 200 cards render quickly with every card present", () => {
    const observations = Array.from({ length: 200 }, (_, i) => obs(`op-${i}`, { receivedAt: ts(1000 + i), manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: i % 2 ? "B" : "8" }));
    const watchers = { obs: 0, dec: 0, parts: 0, items: 0 };
    const d = createReviewDesk({
      wid: "demo", getUid: () => "rev", approve: async () => ({}), approveMessage, loadCrop: async () => null,
      watchItems: onData => { watchers.items++; watchers.onItems = onData; return () => {}; },
      watchObservations: (_id, onData) => { watchers.obs++; watchers.onObs = onData; return () => {}; },
      watchDecisions: (_id, onData) => { watchers.dec++; watchers.onDec = onData; return () => {}; },
      watchParts: (_v, onData) => { watchers.parts++; watchers.onParts = onData; return () => {}; },
    });
    d.sessionChanged({ kind: "member", role: "reviewer" }, { text: "", buttons: [] });
    watchers.onItems([{ itemId: "item-1", revision: 7, catalogVersion: "v1" }, { itemId: "item-2", revision: 7, catalogVersion: "v1" }, { itemId: "item-3", revision: 7, catalogVersion: "v1" }]);
    d.selectItem("item-1");
    watchers.onObs(observations); watchers.onDec([]); watchers.onParts(parts);
    assert.deepEqual([watchers.items, watchers.obs, watchers.dec, watchers.parts], [1, 1, 1, 1], "one listener each: never all items' observations");
    const started = Date.now();
    const state = d.state;
    const { root } = draw(state);
    const ms = Date.now() - started;
    assert.equal(root.find(node => node.tagName === "article").length, 200);
    assert.ok(ms < 1500, `rendering 200 cards took ${ms} ms`);
    assert.equal(state.rows[0].opId, "op-199", "newest first");
  });
});

describe("hostile data in the table and the drawer under the Scanline theme", () => {
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
  const texts = node => node.all().flatMap(n => [n._text, ...Object.values(n.attributes)]).filter(Boolean);

  test("a reordering override, zero-width characters and a control character show as visible markers in every table cell, the drawer title and the ledger", () => {
    const hostile = obs("op‮-1", { partNumber: "PSU-‮057-F4X0-USP", manufacturer: "ACME​‍﻿", revision: "B\u0000", id: "op‮-1" });
    const { d } = desk({ observations: [hostile], decisions: [] });
    const root = new FakeEl("div");
    const redraw = () => renderDesk(fakeDoc, root, d.state, {}, urls());
    redraw();
    root.find(node => node.tagName === "tr" && /^row/.test(node.className))[0].click();
    redraw();
    const cells = root.find(node => node.tagName === "td").map(node => node.text());
    assert.ok(cells.some(text => /PSU-⟨U\+202E⟩057-F4X0-USP/.test(text)), "the part number cell shows the override as a marker");
    assert.ok(cells.some(text => /ACME⟨U\+200B⟩⟨U\+200D⟩⟨U\+FEFF⟩/.test(text)), "the manufacturer cell shows the zero-width characters");
    const title = root.find(node => node.className === "drawer-title")[0].text();
    assert.match(title, /⟨U\+202E⟩/);
    for (const text of texts(root)) assert.ok(!HIDDEN.test(text), `a hidden character reached the page: ${JSON.stringify(text)}`);
  });

  test("markers are distinguishable from ordinary text: they are wrapped in angle brackets that no part number uses", () => {
    const { d } = desk({ observations: [obs("op-1", { partNumber: "A‮B" })] });
    const root = new FakeEl("div");
    renderDesk(fakeDoc, root, d.state, {}, urls());
    const cell = root.find(node => node.tagName === "td").map(node => node.text()).find(text => text.includes("U+202E"));
    assert.match(cell, /^A⟨U\+202E⟩B$/);
  });
});

describe("the Open in Review link in the view", () => {
  // Newest first: op-new (revision B) is the row the panel shows by default; op-old (revision 8) is the one the link names.
  const two = () => desk({ observations: [obs("op-new", { receivedAt: ts(2000) }), obs("op-old", { receivedAt: ts(1000), revision: "8" })] });
  // The text the reviewer can see in the evidence panel: empty while it is closed, and only the open observation's card (the others are hidden).
  const seen = node => (node.hidden ? "" : [node._text, ...node.children.map(seen)].filter(Boolean).join(" "));
  const panel = root => {
    const layer = root.find(node => /^drawer-layer/.test(node.className))[0];
    return !layer || layer.hidden ? "" : seen(layer);
  };

  test("the linked observation is the one shown, opened once: the reviewer can then choose another and the link does not pull back", () => {
    const { d } = two();
    const root = new FakeEl("div");
    const handlers = {};
    renderDesk(fakeDoc, root, d.state, handlers, urls());
    assert.equal(panel(root), "", "without a link nothing is open");

    const linked = { ...d.state, focusOpId: "op-old" };
    const linkedRoot = new FakeEl("div");
    renderDesk(fakeDoc, linkedRoot, linked, handlers, urls());
    assert.match(panel(linkedRoot), /Revision 8/, "the linked (older) observation is the one open");
    assert.doesNotMatch(panel(linkedRoot), /Revision B Captured/, "and the newest is not");

    // the reviewer closes it, then the same state is drawn again: it is not forced open a second time
    const drawer = linkedRoot.find(node => node.attributes.role === "dialog")[0];
    const before = panel(linkedRoot);
    assert.ok(before);
    drawer.listeners.keydown({ key: "Escape", preventDefault() {} });
    renderDesk(fakeDoc, linkedRoot, linked, handlers, urls());
    assert.equal(panel(linkedRoot), "", "closing it sticks: the same link does not reopen it");
  });

  test("a link to an observation that is not in the list changes nothing", () => {
    const { d } = two();
    const plain = new FakeEl("div");
    const stray = new FakeEl("div");
    renderDesk(fakeDoc, plain, d.state, {}, urls());
    renderDesk(fakeDoc, stray, { ...d.state, focusOpId: "op-404" }, {}, urls());
    assert.equal(panel(stray), panel(plain));
  });
});

describe("your own observation: why Approve is off, and how to try it", () => {
  const SAVED = /You saved this observation; a different reviewer must approve it\./;
  const own = () => desk({ uid: "tech-uid-123456" }); // the reviewer is the observation's author

  test("the reason sits with the Approve buttons, which are off, and a hint says how to see the flow", () => {
    const { d } = own();
    const root = new FakeEl("div");
    renderDesk(fakeDoc, root, { ...d.state, focusOpId: "op-1" }, {}, urls());
    const text = root.text();
    assert.match(text, SAVED);
    assert.match(text, /To try approving: open a private window and join as reviewer there, or open an observation captured by Another user/);
    const approveButtons = buttons(root).filter(node => /^Approve /.test(node.textContent));
    assert.ok(approveButtons.length > 0);
    assert.ok(approveButtons.every(node => node.disabled), "every Approve button is off");
  });

  test("another reviewer's view of the same observation has neither the reason nor the hint, and the buttons work", () => {
    const { d } = desk();
    const root = new FakeEl("div");
    renderDesk(fakeDoc, root, { ...d.state, focusOpId: "op-1" }, {}, urls());
    assert.doesNotMatch(root.text(), SAVED);
    assert.doesNotMatch(root.text(), /To try approving/);
    assert.ok(buttons(root).filter(node => /^Approve /.test(node.textContent)).every(node => !node.disabled));
  });
});
