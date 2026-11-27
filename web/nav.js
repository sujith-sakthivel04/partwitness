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
    case "member": return base.role === "reviewer" ? "Reviewer" : base.role === "technician" ? "Technician" : "Joined";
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

// The other role, offered by the secondary "Switch role" button. Only a joined member of an open demo can switch.
export function switchTarget(state) {
  const base = state?.kind === "error" ? state.base : state;
  if (base?.kind !== "member" || base.demoClosed) return null;
  return base.role === "reviewer" ? "technician" : "reviewer";
}

export function mountNav(doc, container, current, { onSwitchRole, roleChip, switchButton } = {}) {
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
  // The page header can host the visible role chip and the secondary "Switch role" button (the nav pill hides its own chip).
  let target = null;
  if (switchButton) {
    switchButton.hidden = true;
    switchButton.addEventListener("click", () => { if (target && onSwitchRole) onSwitchRole(target); });
  }
  container.replaceChildren(list, chip, tape);
  let last = "idle";
  return {
    setRole: state => {
      chip.textContent = roleChipText(state);
      if (roleChip) roleChip.textContent = roleChipText(state);
      if (!switchButton) return;
      target = switchTarget(state);
      switchButton.hidden = !target;
      if (target) switchButton.setAttribute("aria-label", `Switch role, to ${target}`);
    },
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
