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
  container.replaceChildren(list, chip);
  return { setRole: state => { chip.textContent = roleChipText(state); } };
}
