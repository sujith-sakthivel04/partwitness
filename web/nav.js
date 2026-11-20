import { chipText } from "./outbox/chips.js";

// The shared header navigation: Capture and Review, the current page marked, and the session
// role as a chip. Text and createElement only.
export const NAV_LINKS = Object.freeze([
  { id: "capture", label: "Capture", href: "/capture.html" },
  { id: "review", label: "Review", href: "/review.html" },
]);

// The chip text for a session state (from session.js). Never shows a uid.
export function roleChipText(state) {
  const base = state?.kind === "error" ? state.base : state;
  switch (base?.kind) {
    case "member": return `Role: ${base.role}`;
    case "joining": return "Joining…";
    case "inactive": return "Access removed";
    case "closed": return "Demo closed";
    case "loading": return "Checking sign-in…";
    case "unconfigured": return "Sync not configured";
    default: return "Not joined";
  }
}

// What the sync tape shows, from the outbox rows alone (never from Firestore metadata). The text
// is the same chip text the rows use. The most pressing state wins: failure, then syncing, then
// waiting on the device, then synced.
export function tapeState(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const rejected = list.find(row => row.state === "REJECTED");
  if (rejected) return { kind: "rejected", text: chipText(rejected), count: list.filter(row => row.state === "REJECTED").length };
  if (list.some(row => row.state === "SYNCING")) return { kind: "syncing", text: chipText({ state: "SYNCING" }) };
  if (list.some(row => row.state === "PENDING")) return { kind: "pending", text: chipText({ state: "PENDING" }) };
  if (list.some(row => row.state === "SYNCED")) return { kind: "synced", text: chipText({ state: "SYNCED" }) };
  return { kind: "idle", text: "Nothing is waiting to sync" };
}

export function mountNav(doc, container, current) {
  const list = doc.createElement("ul");
  for (const link of NAV_LINKS) {
    const item = doc.createElement("li");
    const anchor = doc.createElement("a");
    anchor.href = link.href;
    anchor.textContent = link.label;
    if (link.id === current) anchor.setAttribute("aria-current", "page");
    item.append(anchor);
    list.append(item);
  }
  const chip = doc.createElement("span");
  chip.className = "chip chip-role";
  chip.setAttribute("role", "status");
  chip.textContent = "Checking sign-in…";
  const tape = doc.createElement("div");
  tape.className = "tape";
  tape.setAttribute("data-state", "idle");
  tape.setAttribute("role", "status");
  tape.setAttribute("aria-label", "Saving status");
  const bar = doc.createElement("span");
  bar.className = "tape-bar";
  bar.setAttribute("aria-hidden", "true");
  const tapeText = doc.createElement("span");
  tapeText.className = "tape-text";
  tapeText.textContent = tapeState([]).text;
  tape.append(bar, tapeText);
  container.replaceChildren(list, chip, tape);
  let last = "idle";
  return {
    setRole: state => { chip.textContent = roleChipText(state); },
    // The one motion that answers a save: when the state changes, the bar presses in from the left.
    setTape: rows => {
      const next = tapeState(rows);
      tapeText.textContent = next.text;
      if (next.kind !== last) {
        last = next.kind;
        tape.setAttribute("data-state", next.kind);
        tape.removeAttribute("data-changed");
        void tape.offsetWidth; // restart the animation
        tape.setAttribute("data-changed", "");
      }
    },
  };
}
