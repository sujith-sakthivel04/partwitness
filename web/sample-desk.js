// A small, honest sample of the reviewer desk for the landing page. The observations are made up and
// say so on the page, but everything computed from them is real: the match kind comes from the real
// catalog matcher, the candidates from the real candidatesFor, and the desk is the real renderDesk.
// Approving here changes this page's copy of the rows only. Nothing is sent anywhere.
import { candidatesFor, catalog, createCatalogMatcher } from "./catalog.js";

const matcher = createCatalogMatcher(catalog);
const parts = catalog.map((row, index) => ({ id: `part-${index + 1}`, ...row }));
const SAMPLE_READS = [
  { partNumber: "PSU-OX4F-750", revision: "B" },
  { partNumber: "PSU-0X4F-75O", revision: "8" },
  { partNumber: "FAN-24V-12O", revision: "A" },
  { partNumber: "PSU-0X4F-750", revision: "C" },
];

export function createSampleDesk() {
  let itemRevision = 7;
  const rows = SAMPLE_READS.map((read, index) => {
    const fields = { manufacturer: "ACME", ...read };
    const match = matcher(fields);
    return {
      opId: `sample-${index + 1}${"0123456789abcdef".slice(index, index + 6)}`,
      observation: { engine: index % 2 ? "manual" : "nano", matchResult: match.kind, baseRevision: itemRevision },
      fields,
      candidates: candidatesFor(fields, parts),
      status: "pending", canAct: true, own: false, crop: null, stale: false,
    };
  });

  const state = () => ({
    access: "reviewer", session: { text: "", buttons: [] }, uid: "sample-reviewer", parts,
    item: { revision: itemRevision }, items: [{ itemId: "sample-item", revision: itemRevision, state: "OPEN" }],
    selectedId: "sample-item", showRows: true, message: null, error: null, rows: rows.map(row => ({ ...row })),
  });

  return {
    state,
    approve(opId, partId) {
      const row = rows.find(entry => entry.opId === opId);
      if (!row || row.status === "decided" || !parts.some(part => part.id === partId)) return false;
      row.status = "decided";
      row.canAct = false;
      row.candidates = [];
      row.decision = { decidedPartId: partId, actorUid: "sample-reviewer", fromRevision: itemRevision, toRevision: itemRevision + 1 };
      row.result = { kind: "approved", message: "Approved.", decisionId: "sample" };
      itemRevision += 1;
      return true;
    },
    showCrop(opId) {
      const row = rows.find(entry => entry.opId === opId);
      if (row) row.crop = { status: "none" };
    },
  };
}
