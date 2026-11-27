// Draws the reviewer desk from the controller's state. createElement and textContent only:
// no HTML strings. `doc` is the document (or a fake), `urls` makes and revokes blob URLs.
import { staleMessage } from "./approve.js";
import { itemLabel } from "./item-label.js";
import { visibleText } from "./visible-text.js";
import { compareText, describeDiff } from "./char-diff.js";
import { buildWorkbench, skeleton } from "./review-table.js";

// Stamps that already played, so a re-render does not press the same stamp twice.
const stamped = new Set();

const el = (doc, tag, text, className) => {
  const node = doc.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const chip = (doc, text, kind) => el(doc, "span", text, `chip chip-${kind}`);
// Everything that comes from a document goes through visibleText, so hidden or reordering characters show as markers.
const show = (value, max = 80) => visibleText(value, { max });
const partText = part => `${show(part.manufacturer)} ${show(part.partNumber)} Rev ${show(part.revision, 24)}`;
const short = id => show(String(id ?? "").slice(0, 8), 16);

function button(doc, label, onClick, { disabled = false, kind } = {}) {
  const node = el(doc, "button", label, kind);
  node.type = "button";
  node.disabled = disabled;
  node.addEventListener("click", onClick);
  return node;
}

function approveButton(doc, row, part, handlers) {
  return button(doc, `Approve ${partText(part)}`, () => handlers.approveRow(row.opId, part.id), { disabled: !row.canAct, kind: "stamp" });
}

// Observed characters above, the candidate's below. Yellow marks a real difference, an orange ring
// a look-alike pair. The cells are for the eye; the sentence beside them is for everything else.
function compareBlock(doc, row, part) {
  const rows = [["Part number", row.fields.partNumber, part.partNumber], ["Revision", row.fields.revision, part.revision]];
  const wrap = el(doc, "div", null, "compare");
  for (const [label, observed, candidate] of rows) {
    const line = el(doc, "div", null, "compare-row");
    line.append(el(doc, "span", label, "compare-label"));
    const cells = el(doc, "span", null, "compare-cells");
    cells.setAttribute("aria-hidden", "true");
    for (const cell of compareText(observed, candidate)) {
      const node = el(doc, "span", null, `cell cell-${cell.kind}`);
      node.append(el(doc, "span", cell.observed == null ? "" : show(cell.observed, 4), "cell-o"),
        el(doc, "span", cell.candidate == null ? "" : show(cell.candidate, 4), "cell-c"));
      cells.append(node);
    }
    line.append(cells);
    wrap.append(line);
  }
  wrap.append(el(doc, "span", describeDiff(rows.map(([label, a, b]) => [label, show(a, 40), show(b, 40)])), "sr-only"));
  return wrap;
}

export function decisionText(row, state) {
  const { decision } = row;
  const part = state.parts.find(entry => entry.id === decision.decidedPartId);
  const who = decision.actorUid && decision.actorUid === row.currentUid ? "you" : "another reviewer";
  return `Decided by ${who}: ${part ? partText(part) : "a catalog part"}, version ${show(decision.fromRevision, 12)} to ${show(decision.toRevision, 12)}`;
}

function card(doc, row, state, handlers, urls) {
  const article = el(doc, "article", null, "card");
  const chips = el(doc, "div", null, "chips");
  chips.append(chip(doc, `Engine: ${show(row.observation.engine ?? "unknown", 24)}`, "engine"),
    chip(doc, `Match: ${show(row.observation.matchResult ?? "unknown", 24)}`, "match"));
  // Once decided, the decision itself records whether it was stale; the chip is for open rows.
  if (row.stale && row.status === "pending") {
    chips.append(chip(doc, staleMessage(row.observation.baseRevision, state.item?.revision), "stale"));
  }
  if (row.status === "decided") chips.append(chip(doc, "Decided", "decided"));
  article.append(chips);
  const observed = el(doc, "div", null, "observed");
  const proposals = el(doc, "div", null, "proposals");
  article.append(observed, proposals);

  const fields = el(doc, "dl", null, "fields");
  for (const [label, value] of [["Manufacturer", row.fields.manufacturer], ["Part number", row.fields.partNumber], ["Revision", row.fields.revision]]) {
    const group = el(doc, "div");
    group.append(el(doc, "dt", label), el(doc, "dd", show(value, 120) || "—", "data"));
    fields.append(group);
  }
  observed.append(el(doc, "h4", "OCR read"), fields);
  observed.append(el(doc, "p", row.own ? "Captured by you." : "Captured by another user.", "small"));
  if (row.catalogChanged) observed.append(el(doc, "p", "Read against an older catalog version.", "small"));
  if (row.decision) {
    const fresh = row.result?.kind === "approved" && !stamped.has(row.opId);
    if (row.result?.kind === "approved") stamped.add(row.opId);
    // The sentence lives in the ledger. Here: the approved part, how it compares, and the stamp.
    const approved = state.parts.find(entry => entry.id === row.decision.decidedPartId);
    if (approved) proposals.append(el(doc, "h4", "Approved part"), el(doc, "p", partText(approved), "data"), compareBlock(doc, row, approved));
    proposals.append(el(doc, "p", "Decided", fresh ? "stamp-mark fresh" : "stamp-mark"));
  }

  // Evidence crop: one read on demand.
  const crop = el(doc, "div", null, "crop brackets");
  for (const corner of ["tl", "tr", "bl", "br"]) crop.append(el(doc, "span", null, `bk bk-${corner}`));
  if (!row.crop) {
    crop.append(button(doc, "Show evidence crop", () => handlers.showCrop(row.opId)));
  } else if (row.crop.status === "loading") {
    crop.append(el(doc, "p", "Loading crop…", "small"));
  } else if (row.crop.status === "none") {
    crop.append(el(doc, "p", "No crop shared.", "small"));
  } else if (row.crop.status === "error") {
    crop.append(el(doc, "p", row.crop.message, "small"), button(doc, "Try again", () => handlers.showCrop(row.opId)));
  } else {
    const image = el(doc, "img");
    image.alt = "Redacted label crop shared by the technician";
    image.src = urls.create(row.crop.bytes);
    crop.append(image);
  }
  observed.append(el(doc, "h4", "Original evidence"), crop);

  // Candidates, or the full catalog when there are none.
  if (row.status === "pending") {
    const list = el(doc, "ul", null, "candidates");
    for (const part of row.candidates) {
      const item = el(doc, "li");
      item.append(el(doc, "span", partText(part), "data"), compareBlock(doc, row, part), approveButton(doc, row, part, handlers));
      list.append(item);
    }
    if (row.candidates.length) proposals.append(el(doc, "h4", "Candidate parts"), el(doc, "p", `${row.candidates.length} possible ${row.candidates.length === 1 ? "match" : "matches"}`, "match-count"), list);
    else proposals.append(el(doc, "p", "No catalog candidate matches this read.", "small"));
    if (!row.candidates.length && state.parts.length) {
      const details = el(doc, "details");
      details.append(el(doc, "summary", "Choose from the full catalog"));
      const all = el(doc, "ul", null, "candidates");
      for (const part of state.parts) {
        const item = el(doc, "li");
        item.append(el(doc, "span", partText(part), "data"), approveButton(doc, row, part, handlers));
        all.append(item);
      }
      details.append(all);
      proposals.append(details);
    }
  }

  // The reason the actions are off, always visible. Never a silently dead button.
  if (row.status === "pending" && row.disabledReason) proposals.append(el(doc, "p", row.disabledReason, "reason"));
  // Your own capture: say how to see the approval flow anyway.
  if (row.status === "pending" && row.own) {
    proposals.append(el(doc, "p", "To try approving: open a private window and join as reviewer there, or open an observation captured by Another user (the seeded ones).", "small own-hint"));
  }

  // Keep the stale warning beside the approval controls as well as in the observation header.
  if (row.stale && row.status === "pending") proposals.append(el(doc, "p", staleMessage(row.observation.baseRevision, state.item?.revision), "stale-warning"));

  // A stale observation needs a second explicit step.
  if (row.confirming) {
    const confirm = el(doc, "div", null, "confirm");
    confirm.append(
      el(doc, "p", `${staleMessage(row.observation.baseRevision, state.item?.revision)} Approve anyway?`, "reason"),
      button(doc, "Confirm approval", () => handlers.confirmStale()),
      button(doc, "Cancel", () => handlers.cancelStale()),
    );
    proposals.append(confirm);
  }

  const status = el(doc, "div", null, "result");
  status.setAttribute("role", "status");
  if (row.result) {
    status.textContent = row.result.kind === "approved"
      ? `${row.result.message} Decision ${short(row.result.decisionId)}`
      : row.result.message;
  }
  article.append(status);
  // Receipt presentation uses only a confirmed decision or successful approval response.
  const receipt = el(doc, "div", null, "decision-receipt");
  receipt.append(el(doc, "p", "Decision record", "eyebrow"), el(doc, "h4", "Decision receipt"));
  if (row.decision) {
    receipt.append(el(doc, "p", "Approved", "receipt-status"));
    const confirmed = state.parts.find(entry => entry.id === row.decision.decidedPartId);
    const record = el(doc, "dl");
    const values = [["Part", confirmed ? partText(confirmed) : "Catalog part unavailable"],
      ["Item version", `${show(row.decision.fromRevision, 12)} to ${show(row.decision.toRevision, 12)}`]];
    if (row.decision.id) values.push(["Decision ID", show(row.decision.id, 80)]);
    for (const [name, value] of values) {
      const line = el(doc, "div");
      line.append(el(doc, "dt", name), el(doc, "dd", value, "data"));
      record.append(line);
    }
    receipt.append(record, el(doc, "p", row.decision.actorUid === row.currentUid ? "Confirmed by you." : "Confirmed by another reviewer.", "receipt-footnote"));
  } else if (row.result?.kind === "approved") {
    receipt.append(el(doc, "p", row.result.message, "receipt-status"));
    if (row.result.decisionId) receipt.append(el(doc, "p", `Decision ${show(row.result.decisionId, 80)}`, "data"));
  } else {
    receipt.append(el(doc, "p", "Awaiting approval", "receipt-status"),
      el(doc, "p", "A candidate is not a confirmed decision.", "receipt-footnote"));
  }
  status.append(receipt);
  return article;
}

// View-only state per desk: what is filtered, sorted and open. The review model knows nothing of it.
const views = new WeakMap();
const FOCUSABLE = "button:not([disabled]), summary, select, input, a[href], [tabindex]:not([tabindex='-1'])";
const focusables = (doc, drawer) => [...(drawer?.querySelectorAll?.(FOCUSABLE) ?? [])]
  .filter(node => node.offsetParent !== null || node === doc.activeElement);

function viewFor(root) {
  if (!views.has(root)) {
    views.set(root, { status: "all", query: "", sort: { key: null, dir: 1 }, openOpId: null, cursor: null, fresh: false, focus: null, ctx: null, drawer: null });
  }
  return views.get(root);
}

export function renderDesk(doc, root, state, handlers, urls) {
  root.className = state.showRows ? "desk has-rows" : "desk is-empty";
  const view = viewFor(root);
  view.ctx = [doc, root, state, handlers, urls];
  const redraw = () => renderDesk(...view.ctx);

  // Where focus was inside the drawer, so a re-render (a result arriving, say) keeps it there.
  if (!view.focus && view.drawer && doc.activeElement && view.drawer.contains?.(doc.activeElement)) {
    view.focus = { kind: "drawer-index", index: focusables(doc, view.drawer).indexOf(doc.activeElement) };
  }

  urls.revokeAll(); // every card is rebuilt below, so last render's blob URLs are done
  const children = [];

  if (state.offlineBanner) {
    const banner = el(doc, "p", state.offlineBanner, "banner");
    banner.setAttribute("role", "status");
    children.push(banner);
  }

  if (state.access !== "reviewer") {
    const panel = el(doc, "div", null, "session");
    const text = el(doc, "p", state.session.text);
    text.setAttribute("role", "status");
    panel.append(text);
    const actions = el(doc, "div", null, "actions");
    for (const { label, action, disabled } of state.session.buttons) {
      actions.append(button(doc, label, () => handlers.sessionAction(action), { disabled }));
    }
    panel.append(actions);
    children.push(panel);
  }

  if (state.message && !(state.access !== "reviewer" && state.message === state.session.text)) {
    const message = el(doc, "p", state.message, state.error ? "error" : "message");
    message.setAttribute("role", state.error ? "alert" : "status");
    children.push(message);
  }
  if (state.error) children.push(button(doc, "Retry", () => handlers.retry()));

  let leading = null;
  if (state.access === "reviewer" && state.items.length) {
    const label = el(doc, "label", "Item ", "field");
    const select = doc.createElement("select");
    select.id = "review-item";
    const option = (text, value) => {
      const node = doc.createElement("option");
      node.value = value;
      node.textContent = text;
      return node;
    };
    select.append(option("Choose an item…", ""), ...state.items.map(item =>
      option(`${itemLabel(item.itemId, show)}${item.state === "DECIDED" ? ", decided" : ""}`, item.itemId)));
    select.value = state.selectedId ?? "";
    select.addEventListener("change", () => {
      view.openOpId = null;
      view.cursor = null;
      view.focus = { kind: "item" };
      handlers.selectItem(select.value);
    });
    label.append(select);
    leading = label;
  }

  let bench = null;
  const ids = new Set(state.rows.map(row => row.opId));
  if (view.openOpId && !ids.has(view.openOpId)) view.openOpId = null; // the row went away
  // A link from capture names the observation just saved: open it once, when its row first exists.
  if (state.focusOpId && !view.deepLinkDone && ids.has(state.focusOpId)) {
    view.deepLinkDone = true;
    view.openOpId = state.focusOpId;
    view.cursor = state.focusOpId;
    view.fresh = true;
    view.focus = { kind: "drawer-first" };
  }
  if (state.showRows) {
    const cards = new Map(state.rows.map(row => [row.opId, card(doc, { ...row, currentUid: state.uid }, state, handlers, urls)]));
    const open = opId => { view.openOpId = opId; view.cursor = opId; view.fresh = true; view.focus = { kind: "drawer-first" }; redraw(); };
    const close = () => { const was = view.openOpId; view.openOpId = null; view.focus = { kind: "row", key: was }; redraw(); };
    bench = buildWorkbench({ doc, state, view, redraw, cards, leading, open, close });
    children.push(...bench.nodes);

    const decided = state.rows.filter(row => row.status === "decided" && row.decision);
    if (decided.length) {
      const ledger = el(doc, "ul", null, "ledger");
      for (const row of decided) ledger.append(el(doc, "li", decisionText({ ...row, currentUid: state.uid }, state), "data"));
      children.push(el(doc, "h4", "Decided so far"), ledger);
    }
    bench.drawer.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation?.(); close(); return; }
      // This is an inline evidence panel: Tab can return to the queue and filters.
    });
    view.fresh = false;
  } else {
    if (leading) {
      const bar = el(doc, "div", null, "filterbar");
      bar.append(leading);
      children.push(bar);
    }
    if (state.access === "reviewer" && /^Loading/.test(state.message ?? "")) children.push(skeleton(doc));
  }

  view.drawer = bench?.drawer ?? null;
  root.replaceChildren(...children);

  // Put focus back where the person was, after the rebuild.
  const focus = view.focus;
  view.focus = null;
  if (!focus) return;
  if (focus.kind === "row") bench?.rowEls.get(focus.key)?.focus?.();
  else if (focus.kind === "sort") bench?.sortButtons.get(focus.key)?.focus?.();
  else if (focus.kind === "status") bench?.status.focus?.();
  else if (focus.kind === "item") root.querySelector?.("#review-item")?.focus?.();
  else if (focus.kind === "search") { bench?.search.focus?.(); bench?.search.setSelectionRange?.(focus.pos, focus.pos); }
  else if (focus.kind === "drawer-first") bench?.closeButton.focus?.();
  else if (focus.kind === "drawer-index") (focusables(doc, bench?.drawer)[focus.index] ?? bench?.closeButton)?.focus?.();
}
