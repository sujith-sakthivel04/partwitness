// The reviewer desk as a working surface: a filter bar, a row of counts, a sortable table and a
// slide-over drawer that holds the existing observation cards. It only arranges what the review model
// already gives it (state.rows). It reads, filters and sorts; it never decides anything.
// createElement and textContent only. Everything that came from a document goes through visibleText.
import { visibleText } from "./visible-text.js";

const el = (doc, tag, text, className) => {
  const node = doc.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const show = (value, max = 60) => visibleText(value, { max });

export const STATUS_FILTERS = Object.freeze([
  ["all", "All statuses"], ["pending", "Pending"], ["stale", "Stale"], ["decided", "Decided"],
]);

export const COLUMNS = Object.freeze([
  { key: "id", label: "Id", mono: true },
  { key: "part", label: "Part number", mono: true },
  { key: "manufacturer", label: "Manufacturer" },
  { key: "revision", label: "Rev", mono: true },
  { key: "match", label: "Match" },
  { key: "status", label: "Status" },
  { key: "by", label: "Captured by" },
]);

// Pill kinds draw only on the theme tokens: attention is a laser outline (ambiguous), review an amber one,
// matched and done are bone fills with a check, flagged is hatched laser tape, neutral is a dashed outline.
// Every pill carries its text, so colour is never the only signal.
export function summarize(row) {
  const decided = row.status === "decided";
  const stale = !decided && row.stale === true;
  const match = String(row.observation?.matchResult ?? "unknown");
  return {
    row,
    id: show(String(row.opId ?? "").slice(0, 8), 16),
    part: show(row.fields?.partNumber, 40),
    manufacturer: show(row.fields?.manufacturer, 40),
    revision: show(row.fields?.revision, 12),
    match: show(match, 24),
    matchKind: match === "AMBIGUOUS" ? "attention" : match === "NEEDS_REVIEW" ? "review" : match === "UNIQUE" ? "matched" : "neutral",
    status: decided ? "Decided" : stale ? "Stale" : "Pending",
    statusKey: decided ? "decided" : stale ? "stale" : "pending",
    statusKind: decided ? "done" : stale ? "flagged" : "neutral",
    by: row.own ? "You" : "Another user",
  };
}

export function counts(rows) {
  const all = rows.map(summarize);
  return {
    pending: all.filter(item => item.statusKey === "pending" || item.statusKey === "stale").length,
    stale: all.filter(item => item.statusKey === "stale").length,
    decided: all.filter(item => item.statusKey === "decided").length,
  };
}

export function selectRows(rows, view) {
  const query = view.query.trim().toLowerCase();
  let list = rows.map(summarize).filter(item => {
    if (view.status === "pending" && item.statusKey !== "pending" && item.statusKey !== "stale") return false;
    if (view.status === "stale" && item.statusKey !== "stale") return false;
    if (view.status === "decided" && item.statusKey !== "decided") return false;
    if (!query) return true;
    return [item.id, item.part, item.manufacturer, item.revision, item.match, item.status].some(text => text.toLowerCase().includes(query));
  });
  if (view.sort.key) {
    const { key, dir } = view.sort;
    list = list.map((item, index) => ({ item, index })).sort((a, b) =>
      dir * String(a.item[key]).localeCompare(String(b.item[key]), "en", { numeric: true, sensitivity: "base" }) || a.index - b.index,
    ).map(entry => entry.item);
  }
  return list;
}

const pill = (doc, text, kind) => el(doc, "span", text, `pill pill-${kind}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Returns { nodes, rowEls, sortButtons, search, drawer, closeButton }. `cards` maps opId to the existing card.
export function buildWorkbench({ doc, state, view, redraw, cards, leading, open, close }) {
  const rows = state.rows;
  const total = rows.length;
  const picked = selectRows(rows, view);
  const nodes = [];

  // Filter bar: sticky, reads and narrows the same rows.
  const bar = el(doc, "div", null, "filterbar");
  if (leading) bar.append(leading);
  const statusLabel = el(doc, "label", "Status ", "field");
  const status = doc.createElement("select");
  status.id = "status-filter";
  for (const [value, text] of STATUS_FILTERS) {
    const option = doc.createElement("option");
    option.value = value;
    option.textContent = text;
    status.append(option);
  }
  status.value = view.status;
  status.addEventListener("change", () => { view.status = status.value; view.focus = { kind: "status" }; redraw(); });
  statusLabel.append(status);
  const searchLabel = el(doc, "label", "Search ", "field");
  const search = doc.createElement("input");
  search.id = "row-search";
  search.type = "search";
  search.placeholder = "Part, id, match";
  search.maxLength = 60;
  search.value = view.query;
  search.addEventListener("input", () => {
    view.query = search.value;
    view.focus = { kind: "search", pos: search.selectionStart ?? search.value.length };
    redraw();
  });
  searchLabel.append(search);
  const count = el(doc, "span", `${picked.length} of ${plural(total, "observation")}`, "count");
  count.setAttribute("role", "status");
  bar.append(statusLabel, searchLabel, count);
  nodes.push(bar);

  // Counts: one row, no chrome.
  const tally = counts(rows);
  const kpis = el(doc, "dl", null, "kpis");
  for (const [label, value] of [["Pending", tally.pending], ["Stale", tally.stale], ["Decided", tally.decided]]) {
    const group = el(doc, "div", null, "kpi");
    group.append(el(doc, "dt", label), el(doc, "dd", String(value)));
    kpis.append(group);
  }
  nodes.push(kpis);

  // Table.
  const sortButtons = new Map();
  const rowEls = [];
  const table = el(doc, "table", null, "rows");
  table.setAttribute("aria-label", "Observations");
  const head = doc.createElement("thead");
  const headRow = doc.createElement("tr");
  for (const column of COLUMNS) {
    const th = doc.createElement("th");
    th.scope = "col";
    const active = view.sort.key === column.key;
    th.setAttribute("aria-sort", active ? (view.sort.dir === 1 ? "ascending" : "descending") : "none");
    const sorter = el(doc, "button", column.label, "sorter");
    sorter.type = "button";
    sorter.addEventListener("click", () => {
      view.sort = active && view.sort.dir === 1 ? { key: column.key, dir: -1 } : { key: column.key, dir: 1 };
      view.focus = { kind: "sort", key: column.key };
      redraw();
    });
    sortButtons.set(column.key, sorter);
    th.append(sorter);
    headRow.append(th);
  }
  head.append(headRow);
  const body = doc.createElement("tbody");

  const cursorId = picked.some(item => item.row.opId === view.cursor) ? view.cursor : picked[0]?.row.opId;
  for (const item of picked) {
    const tr = doc.createElement("tr");
    const isOpen = view.openOpId === item.row.opId;
    tr.className = isOpen ? "row is-open" : "row";
    tr.setAttribute("tabindex", item.row.opId === cursorId ? "0" : "-1");
    for (const column of COLUMNS) {
      const td = doc.createElement("td");
      if (column.mono) td.className = "num";
      if (column.key === "match") td.append(pill(doc, item.match, item.matchKind));
      else if (column.key === "status") td.append(pill(doc, item.status, item.statusKind));
      else td.textContent = item[column.key];
      tr.append(td);
    }
    tr.addEventListener("click", () => open(item.row.opId));
    rowEls.push([item.row.opId, tr]);
    body.append(tr);
  }
  body.addEventListener("keydown", event => {
    const index = rowEls.findIndex(([, node]) => node === event.target);
    if (index < 0) return;
    const go = target => {
      const next = rowEls[Math.max(0, Math.min(rowEls.length - 1, target))];
      event.preventDefault();
      for (const [, node] of rowEls) node.setAttribute("tabindex", node === next[1] ? "0" : "-1");
      view.cursor = next[0];
      next[1].focus?.();
    };
    if (event.key === "ArrowDown") go(index + 1);
    else if (event.key === "ArrowUp") go(index - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(rowEls.length - 1);
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(rowEls[index][0]); }
  });
  table.append(head, body);

  if (state.showRows && total > 0 && picked.length === 0) {
    nodes.push(table);
    const none = el(doc, "div", null, "zero");
    none.append(el(doc, "p", "No observations match these filters."), (() => {
      const clear = el(doc, "button", "Clear filters");
      clear.type = "button";
      clear.addEventListener("click", () => { view.status = "all"; view.query = ""; view.focus = { kind: "search", pos: 0 }; redraw(); });
      return clear;
    })());
    nodes.push(none);
  } else {
    nodes.push(table);
  }

  // Drawer: all cards are built (so every control stays in the document); only the open one is shown.
  const layer = el(doc, "div", null, view.openOpId ? "drawer-layer" : "drawer-layer closed");
  layer.hidden = !view.openOpId;
  const scrim = el(doc, "div", null, view.fresh ? "scrim fresh" : "scrim");
  scrim.addEventListener("click", () => close());
  const drawer = el(doc, "div", null, view.fresh ? "drawer fresh" : "drawer");
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-modal", "true");
  drawer.setAttribute("aria-label", "Observation details");
  const top = el(doc, "div", null, "drawer-top");
  const openItem = view.openOpId ? rows.find(row => row.opId === view.openOpId) : null;
  top.append(el(doc, "h4", openItem ? `Observation ${summarize(openItem).id}` : "Observation", "drawer-title"));
  const closeButton = el(doc, "button", "Close");
  closeButton.type = "button";
  closeButton.addEventListener("click", () => close());
  top.append(closeButton);
  drawer.append(top);
  for (const [opId, card] of cards) {
    card.hidden = opId !== view.openOpId;
    drawer.append(card);
  }
  layer.append(scrim, drawer);
  nodes.push(layer);

  return { nodes, rowEls: new Map(rowEls), sortButtons, search, status, drawer, closeButton };
}

export function skeleton(doc) {
  const wrap = el(doc, "div", null, "skeleton");
  wrap.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 5; index++) wrap.append(el(doc, "span", null, "bar"));
  return wrap;
}
