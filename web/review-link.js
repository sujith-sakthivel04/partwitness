// The "Open in Review" link: capture adds the item and observation it just saved, the review desk reads them back. The values come from the
// address bar, so they are checked before use: only plain ids (letters, digits, dash, underscore, dot) of a sane length are accepted, and
// anything else is ignored (the desk then behaves as if there were no link).
const ID = /^[A-Za-z0-9_.-]{1,64}$/;

export function reviewLink(itemId, opId) {
  if (!ID.test(String(itemId ?? ""))) return "/review.html";
  const params = new URLSearchParams({ item: itemId });
  if (ID.test(String(opId ?? ""))) params.set("op", opId);
  return `/review.html?${params}`;
}

// { itemId, opId } from a location.search string; either may be null. Never throws.
export function parseReviewLink(search) {
  try {
    const params = new URLSearchParams(typeof search === "string" ? search : "");
    const itemId = params.get("item");
    const opId = params.get("op");
    return { itemId: ID.test(itemId ?? "") ? itemId : null, opId: ID.test(opId ?? "") ? opId : null };
  } catch {
    return { itemId: null, opId: null };
  }
}
