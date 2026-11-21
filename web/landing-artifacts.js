// What the landing page shows as "real": each value here comes out of the product's own code, not out of
// a drawing. The worn-label read goes through the real matcher, the stale sentence through approve.js,
// the decision sentence through the review view, the queue through the sample desk and the table's own counts.
import { catalog } from "./catalog.js";
import { staleMessage } from "./approve.js";
import { groupOf, plateStatus } from "./plate.js";
import { decisionText } from "./review-view.js";
import { counts, summarize } from "./review-table.js";
import { createSampleDesk } from "./sample-desk.js";

// The worn fixture (web/fixtures/worn.png) shows PSU-0X4F-750 with a scratched Rev that reads as B or 8.
export const WORN_READ = Object.freeze({ manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" });

export function storyFacts() {
  const status = plateStatus(WORN_READ);
  const pair = groupOf(WORN_READ.revision) ?? [];
  const decided = catalog.find(row => row.partNumber === WORN_READ.partNumber && row.revision === "8");
  const ledger = decisionText(
    { decision: { decidedPartId: "p", actorUid: "u", fromRevision: 7, toRevision: 8 }, currentUid: "u" },
    { parts: [{ id: "p", ...decided }] },
  );
  return { status, pair, ledger };
}

// A read one character off a catalog part: the matcher does not call it a match.
export function nearMiss() {
  const fields = { manufacturer: "ACME", partNumber: "FAN-24V-12O", revision: "A" };
  const status = plateStatus(fields);
  return { fields, kind: status.kind, text: status.text, candidates: status.candidates };
}

export function staleCase() {
  return { base: 5, current: 7, text: staleMessage(5, 7) };
}

// The review queue after one approval, counted by the table's own code.
export function queueCase() {
  const desk = createSampleDesk();
  const first = desk.state().rows.find(row => row.candidates.length);
  desk.approve(first.opId, first.candidates[0].id);
  const rows = desk.state().rows;
  return { counts: counts(rows), pills: rows.map(summarize).map(item => ({ id: item.id, status: item.status, statusKind: item.statusKind })) };
}
