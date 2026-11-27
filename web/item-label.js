// A readable name for an item in the pickers. The id stays the value everywhere (and "item-3" is what the data calls it);
// only the words change. The item's version counter is not part of the name: it appears only where Approve checks it,
// as "version" (see approve.js). `clean` is the caller's own text sanitiser, so hostile text still shows as visible markers.
export function itemLabel(itemId, clean) {
  const match = /^item-(\d+)$/.exec(String(itemId ?? ""));
  return match ? `Demo item ${match[1]}` : clean(itemId, 64);
}
