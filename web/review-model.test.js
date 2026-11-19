import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { candidatesFor } from "./catalog.js";
import { REASONS, buildReviewModel, millisOf } from "./review-model.js";
import { CATALOG_ROWS, partDocId } from "../scripts/seed-emulator.js";

const parts = CATALOG_ROWS.map((row, index) => ({ id: partDocId(index), ...row }));
const item = { revision: 7, catalogVersion: "v1", state: "OPEN" };
const ts = ms => ({ toMillis: () => ms });
const obs = (opId, over = {}) => ({
  opId, actorUid: "tech", receivedAt: ts(1000), baseRevision: 7, catalogVersion: "v1",
  manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B", engine: "manual", matchResult: "AMBIGUOUS", ...over,
});
const build = (over = {}) => buildReviewModel({ item, observations: [], decisions: [], parts, uid: "rev", ...over });

describe("candidatesFor", () => {
  test("an ambiguous bucket returns every row in it, exact match first", () => {
    const rows = candidatesFor({ manufacturer: "acme", partNumber: "psu-0x4f-750", revision: "8" }, parts);
    assert.deepEqual(rows.map(row => row.revision), ["8", "B"]);
    assert.equal(rows[0].id, parts.find(row => row.revision === "8").id, "rows keep their extra fields");
  });

  test("the seeded confusable pairs each give both rows", () => {
    for (const [first, second] of [["RLY-5S10-24", "RLY-SS10-24"], ["VLV-1L20-9", "VLV-1I20-9"], ["MTR-Z200-48", "MTR-2200-48"], ["CTL-G600-12", "CTL-6600-12"]]) {
      const rows = candidatesFor({ manufacturer: "ACME", partNumber: second, revision: "A" }, parts);
      assert.deepEqual(rows.map(row => row.partNumber).sort(), [first, second].sort());
      assert.equal(rows[0].partNumber, second, "the exact row comes first");
    }
  });

  test("a unique row, a near match and no match", () => {
    assert.deepEqual(candidatesFor({ manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "A" }, parts).map(r => r.partNumber), ["FAN-24V-120"]);
    assert.equal(candidatesFor({ manufacturer: "ACME", partNumber: "FAN-24V-120", revision: "a" }, parts).length, 1);
    assert.deepEqual(candidatesFor({ manufacturer: "ACME", partNumber: "NOPE-1", revision: "A" }, parts), []);
  });

  test("never throws on missing, blank or malformed input", () => {
    assert.deepEqual(candidatesFor(undefined, parts), []);
    assert.deepEqual(candidatesFor(null, parts), []);
    assert.deepEqual(candidatesFor({}, parts), []);
    assert.deepEqual(candidatesFor({ manufacturer: "ACME", partNumber: "", revision: "B" }, parts), []);
    assert.deepEqual(candidatesFor({ manufacturer: 1, partNumber: {}, revision: [] }, parts), []);
    assert.deepEqual(candidatesFor({ manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" }, undefined), []);
    assert.deepEqual(candidatesFor({ manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" }, [null, {}, { manufacturer: "ACME" }]), []);
  });
});

describe("buildReviewModel", () => {
  test("rows are newest first by receivedAt, with ties broken by opId", () => {
    const rows = build({ observations: [obs("b", { receivedAt: ts(1) }), obs("a", { receivedAt: ts(5) }), obs("c", { receivedAt: ts(1) })] });
    assert.deepEqual(rows.map(row => row.opId), ["a", "b", "c"]);
  });

  test("an observation whose server time is still pending sorts newest", () => {
    const rows = build({ observations: [obs("old", { receivedAt: ts(9) }), obs("new", { receivedAt: null }), obs("gone", { receivedAt: undefined })] });
    assert.deepEqual(rows.map(row => row.opId), ["gone", "new", "old"]);
  });

  test("status and decision come from a decision with the same opId", () => {
    const decision = { id: "d".repeat(32), opId: "a", decidedPartId: "p01", actorUid: "rev2" };
    const rows = build({ observations: [obs("a"), obs("b")], decisions: [decision, { opId: "zzz" }] });
    const [a, b] = rows;
    assert.deepEqual([a.opId, a.status, a.decision, a.canApprove, a.reason], ["a", "decided", decision, false, REASONS.decided]);
    assert.deepEqual([b.opId, b.status, b.decision, b.canApprove, b.reason], ["b", "pending", null, true, null]);
  });

  test("own observations cannot be approved", () => {
    const [row] = build({ observations: [obs("a", { actorUid: "rev" })] });
    assert.deepEqual([row.own, row.canApprove, row.reason], [true, false, REASONS.own]);
    const [other] = build({ observations: [obs("a")], uid: "someone" });
    assert.deepEqual([other.own, other.canApprove], [false, true]);
  });

  test("an unknown uid is never own", () => {
    for (const uid of [undefined, null, ""]) {
      const [row] = build({ observations: [obs("a", { actorUid: undefined })], uid });
      assert.equal(row.own, false);
    }
  });

  test("stale means baseRevision is below the item's live revision", () => {
    const rows = build({ observations: [obs("old", { baseRevision: 5, receivedAt: ts(1) }), obs("now", { baseRevision: 7, receivedAt: ts(2) }), obs("odd", { baseRevision: "7", receivedAt: ts(3) })] });
    assert.deepEqual(rows.map(row => [row.opId, row.stale]), [["odd", false], ["now", false], ["old", true]]);
    assert.equal(build({ item: { ...item, revision: 9 }, observations: [obs("now")] })[0].stale, true);
  });

  test("candidates come from the item's parts, and an ambiguous read lists the whole bucket", () => {
    const [row] = build({ observations: [obs("a", { revision: "8" })] });
    assert.deepEqual(row.candidates.map(part => part.revision), ["8", "B"]);
    assert.ok(row.candidates.every(part => typeof part.id === "string"));
    const [none] = build({ observations: [obs("a", { partNumber: "UNKNOWN" })] });
    assert.deepEqual(none.candidates, []);
  });

  test("an observation from another catalog version is flagged, and candidates still use the current parts", () => {
    const [row] = build({ observations: [obs("a", { catalogVersion: "v0" })] });
    assert.equal(row.catalogChanged, true);
    assert.equal(row.candidates.length, 2);
    assert.equal(build({ observations: [obs("a")] })[0].catalogChanged, false);
  });

  test("a missing item makes every row unapprovable with a reason", () => {
    for (const missing of [undefined, null]) {
      const rows = build({ item: missing, observations: [obs("a"), obs("b", { actorUid: "rev" })] });
      assert.ok(rows.every(row => !row.canApprove && row.reason === REASONS.noItem && row.stale === false));
    }
  });

  test("empty and absent lists give an empty model", () => {
    assert.deepEqual(build(), []);
    assert.deepEqual(buildReviewModel(), []);
    assert.deepEqual(buildReviewModel({}), []);
    assert.deepEqual(buildReviewModel({ item, observations: null, decisions: null, parts: null, uid: "x" }), []);
  });

  test("malformed observations, decisions and parts do not throw", () => {
    const rows = build({
      observations: [null, 7, "x", {}, { opId: 5, manufacturer: 3, receivedAt: "yesterday", baseRevision: NaN }, obs("ok")],
      decisions: [null, 1, { opId: 4 }, {}],
      parts: [null, "p", { id: "p", manufacturer: "ACME" }, ...parts],
    });
    assert.equal(rows.length, 3);
    const named = rows.find(row => row.opId === "ok");
    assert.equal(named.candidates.length, 2);
    const odd = rows.find(row => row.fields.manufacturer === "3");
    assert.deepEqual([odd.opId, odd.stale, odd.candidates], ["5", false, []]);
  });

  test("a Date, a number and a Timestamp all sort", () => {
    const rows = build({ observations: [obs("t", { receivedAt: ts(3000) }), obs("d", { receivedAt: new Date(4000) }), obs("n", { receivedAt: 2000 })] });
    assert.deepEqual(rows.map(row => row.opId), ["d", "t", "n"]);
    assert.equal(millisOf("x"), null);
    assert.equal(millisOf(new Date("bad")), null);
    assert.equal(millisOf({ toMillis: () => NaN }), null);
  });

  test("the input lists are not mutated", () => {
    const observations = [obs("b", { receivedAt: ts(1) }), obs("a", { receivedAt: ts(2) })];
    build({ observations });
    assert.deepEqual(observations.map(o => o.opId), ["b", "a"]);
  });
});
