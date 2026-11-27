// Firestore security-rules tests. Run through `npm test`, which starts the
// Firestore emulator (firebase emulators:exec). Running `node --test` alone
// fails here because no emulator is listening.
import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approve, commandIdFor } from "./approve.js";
import { buildReviewModel } from "./review-model.js";
import { SEED_OBSERVATIONS, seedObservationDoc } from "../scripts/seed-emulator.js";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Bytes, Timestamp, collectionGroup, deleteDoc, doc, getDoc, getDocs, collection, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";

const WID = "demo";
const OTHER = "other";
const ITEM = "item-1";
const REV = 7;
const CATALOG = "v1";

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-partwitness-rules",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
});
after(async () => { await env?.cleanup(); });

afterEach(async () => { await env.clearFirestore(); });

async function seed() {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const wid of [WID, OTHER]) {
      await setDoc(doc(db, `workspaces/${wid}/members/tech`), { active: true, role: "technician" });
      await setDoc(doc(db, `workspaces/${wid}/members/rev`), { active: true, role: "reviewer" });
      await setDoc(doc(db, `workspaces/${wid}/items/${ITEM}`), { revision: REV, catalogVersion: CATALOG });
      await setDoc(doc(db, `workspaces/${wid}/items/${ITEM}/decisions/d1`), { state: "APPROVED" });
      await setDoc(doc(db, `workspaces/${wid}/catalogVersions/${CATALOG}/parts/p1`), { manufacturer: "ACME" });
    }
    await setDoc(doc(db, `workspaces/${WID}/members/gone`), { active: false, role: "technician" });
    await setDoc(doc(db, `workspaces/${WID}/receipts/tech_c1`), { ok: true });
  });
}

const as = uid => env.authenticatedContext(uid).firestore();
const obsPath = (opId, wid = WID) => `workspaces/${wid}/items/${ITEM}/observations/${opId}`;
const cropPath = (opId, wid = WID) => `${obsPath(opId, wid)}/evidence/crop`;

function observation(opId, over = {}) {
  return {
    actorUid: "tech",
    opId,
    receivedAt: serverTimestamp(),
    baseRevision: REV,
    catalogVersion: CATALOG,
    manufacturer: "ACME",
    partNumber: "PSU-0X4F-750",
    revision: "B",
    tokenRefs: [0, 1, 2],
    matchResult: "UNIQUE",
    engine: "on_device",
    payloadHash: "a".repeat(64),
    promptVersion: "v1",
    modelId: "gemini-nano",
    ...over,
  };
}

const crop = (over = {}) => ({
  jpeg: Bytes.fromUint8Array(new Uint8Array(1024)),
  actorUid: "tech",
  redacted: true,
  ...over,
});

describe("reads", () => {
  test("active member reads item, decision, catalog part and observation", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), obsPath("o0")), observation("o0", { receivedAt: Timestamp.now() })));
    const db = as("tech");
    await assertSucceeds(getDoc(doc(db, `workspaces/${WID}/items/${ITEM}`)));
    await assertSucceeds(getDoc(doc(db, `workspaces/${WID}/items/${ITEM}/decisions/d1`)));
    await assertSucceeds(getDoc(doc(db, `workspaces/${WID}/catalogVersions/${CATALOG}/parts/p1`)));
    await assertSucceeds(getDoc(doc(db, obsPath("o0"))));
  });

  test("cross-workspace read denied", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${WID}/members/solo`), { active: true, role: "technician" }));
    await assertFails(getDoc(doc(as("solo"), `workspaces/${OTHER}/items/${ITEM}`)));
  });

  test("non-member denied", async () => {
    await seed();
    await assertFails(getDoc(doc(as("stranger"), `workspaces/${WID}/items/${ITEM}`)));
  });

  test("unauthenticated denied", async () => {
    await seed();
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), `workspaces/${WID}/items/${ITEM}`)));
  });

  test("inactive member denied", async () => {
    await seed();
    await assertFails(getDoc(doc(as("gone"), `workspaces/${WID}/items/${ITEM}`)));
  });

  test("member can get only own member doc, and cannot list", async () => {
    await seed();
    await assertSucceeds(getDoc(doc(as("tech"), `workspaces/${WID}/members/tech`)));
    await assertFails(getDoc(doc(as("tech"), `workspaces/${WID}/members/rev`)));
    await assertFails(getDocs(collection(as("tech"), `workspaces/${WID}/members`)));
  });

  test("a joined member can listen to and get their own joinDemoWorkspace-shaped doc, but cannot list members", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${WID}/members/joined`),
      { active: true, role: "reviewer", source: "joinDemoWorkspace" }));
    const db = as("joined");
    const own = doc(db, `workspaces/${WID}/members/joined`);
    assert.deepEqual((await assertSucceeds(getDoc(own))).data(), { active: true, role: "reviewer", source: "joinDemoWorkspace" });
    const seen = await assertSucceeds(new Promise((resolve, reject) => {
      const stop = onSnapshot(own, snapshot => { stop(); resolve(snapshot.data()); }, reject);
    }));
    assert.equal(seen.role, "reviewer");
    await assertFails(new Promise((resolve, reject) => {
      const stop = onSnapshot(collection(db, `workspaces/${WID}/members`), snapshot => { if (snapshot.metadata.fromCache) return; stop(); resolve(); }, reject); // a cache-only first snapshot proves nothing
    }));
    await assertFails(getDocs(collection(db, `workspaces/${WID}/members`)));
    await assertFails(getDoc(doc(db, `workspaces/${WID}/members/tech`)));
  });

  test("receipts have no client access", async () => {
    await seed();
    await assertFails(getDoc(doc(as("tech"), `workspaces/${WID}/receipts/tech_c1`)));
  });
});

describe("observation create", () => {
  test("baseRevision = current is allowed", async () => {
    await seed();
    await assertSucceeds(setDoc(doc(as("tech"), obsPath("o1")), observation("o1")));
  });

  test("reviewer role is allowed", async () => {
    await seed();
    await assertSucceeds(setDoc(doc(as("rev"), obsPath("o1")), observation("o1", { actorUid: "rev" })));
  });

  test("baseRevision = current + 1 denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { baseRevision: REV + 1 })));
  });

  test("negative baseRevision denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { baseRevision: -1 })));
  });

  test("non-integer baseRevision denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { baseRevision: 3.5 })));
  });

  test("forged actorUid denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { actorUid: "rev" })));
  });

  test("opId field not matching document id denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o2")));
  });

  test("unknown extra key denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { approved: true })));
  });

  test("missing required key denied", async () => {
    await seed();
    const { engine, ...rest } = observation("o1");
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), rest));
  });

  test("receivedAt not equal to request.time denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { receivedAt: Timestamp.fromDate(new Date(2020, 0, 1)) })));
  });

  test("wrong catalogVersion denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), obsPath("o1")), observation("o1", { catalogVersion: "v0" })));
  });

  test("payloadHash must be 64 lowercase hex characters", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(setDoc(doc(db, obsPath("ok")), observation("ok", { payloadHash: "0123456789abcdef".repeat(4) })));
    await assertFails(setDoc(doc(db, obsPath("a")), observation("a", { payloadHash: "A".repeat(64) })));
    await assertFails(setDoc(doc(db, obsPath("b")), observation("b", { payloadHash: "a".repeat(63) })));
    await assertFails(setDoc(doc(db, obsPath("c")), observation("c", { payloadHash: "a".repeat(65) })));
    await assertFails(setDoc(doc(db, obsPath("d")), observation("d", { payloadHash: "g".repeat(64) })));
    await assertFails(setDoc(doc(db, obsPath("e")), observation("e", { payloadHash: 12 })));
  });

  test("missing payloadHash, promptVersion or modelId denied", async () => {
    await seed();
    const db = as("tech");
    for (const key of ["payloadHash", "promptVersion", "modelId"]) {
      const { [key]: _omitted, ...rest } = observation(key);
      await assertFails(setDoc(doc(db, obsPath(key)), rest));
    }
  });

  test("promptVersion over 20 and modelId over 60 denied; manual modelId allowed", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(setDoc(doc(db, obsPath("m")), observation("m", { engine: "manual", modelId: "manual" })));
    await assertSucceeds(setDoc(doc(db, obsPath("edge")), observation("edge", { promptVersion: "p".repeat(20), modelId: "m".repeat(60) })));
    await assertFails(setDoc(doc(db, obsPath("a")), observation("a", { promptVersion: "p".repeat(21) })));
    await assertFails(setDoc(doc(db, obsPath("b")), observation("b", { modelId: "m".repeat(61) })));
    await assertFails(setDoc(doc(db, obsPath("c")), observation("c", { modelId: 7 })));
  });

  test("oversized fields denied", async () => {
    await seed();
    const db = as("tech");
    await assertFails(setDoc(doc(db, obsPath("a")), observation("a", { manufacturer: "x".repeat(61) })));
    await assertFails(setDoc(doc(db, obsPath("b")), observation("b", { partNumber: "x".repeat(41) })));
    await assertFails(setDoc(doc(db, obsPath("c")), observation("c", { revision: "x".repeat(13) })));
    await assertFails(setDoc(doc(db, obsPath("d")), observation("d", { tokenRefs: Array.from({ length: 81 }, (_, i) => i) })));
  });

  test("bad enum values denied", async () => {
    await seed();
    const db = as("tech");
    await assertFails(setDoc(doc(db, obsPath("a")), observation("a", { matchResult: "MAYBE" })));
    await assertFails(setDoc(doc(db, obsPath("b")), observation("b", { engine: "oracle" })));
  });

  test("non-member and inactive member denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("stranger"), obsPath("o1")), observation("o1", { actorUid: "stranger" })));
    await assertFails(setDoc(doc(as("gone"), obsPath("o2")), observation("o2", { actorUid: "gone" })));
  });

  test("member with a role other than technician or reviewer denied", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${WID}/members/viewer`), { active: true, role: "viewer" }));
    await assertFails(setDoc(doc(as("viewer"), obsPath("o1")), observation("o1", { actorUid: "viewer" })));
  });

  test("create in another workspace denied", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${WID}/members/solo`), { active: true, role: "technician" }));
    await assertFails(setDoc(doc(as("solo"), obsPath("o1", OTHER)), observation("o1", { actorUid: "solo" })));
  });

  test("update and delete of an observation denied", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(setDoc(doc(db, obsPath("o1")), observation("o1")));
    await assertFails(updateDoc(doc(db, obsPath("o1")), { manufacturer: "EVIL" }));
    await assertFails(setDoc(doc(db, obsPath("o1")), observation("o1")));
    await assertFails(deleteDoc(doc(db, obsPath("o1"))));
  });
});

describe("evidence crop", () => {
  async function batchWrite(db, opId, cropData, obsData = observation(opId)) {
    const batch = writeBatch(db);
    batch.set(doc(db, obsPath(opId)), obsData);
    batch.set(doc(db, cropPath(opId)), cropData);
    return batch.commit();
  }

  test("crop with its observation in one batch is allowed", async () => {
    await seed();
    await assertSucceeds(batchWrite(as("tech"), "o1", crop()));
  });

  test("oversized crop denied", async () => {
    await seed();
    await assertFails(batchWrite(as("tech"), "o1", crop({ jpeg: Bytes.fromUint8Array(new Uint8Array(204800)) })));
  });

  test("redacted false denied", async () => {
    await seed();
    await assertFails(batchWrite(as("tech"), "o1", crop({ redacted: false })));
  });

  test("extra key and non-bytes jpeg denied", async () => {
    await seed();
    await assertFails(batchWrite(as("tech"), "o1", crop({ note: "x" })));
    await assertFails(batchWrite(as("tech"), "o2", crop({ jpeg: "not bytes" })));
  });

  test("forged crop actorUid denied", async () => {
    await seed();
    await assertFails(batchWrite(as("tech"), "o1", crop({ actorUid: "rev" })));
  });

  test("crop without parent observation denied", async () => {
    await seed();
    await assertFails(setDoc(doc(as("tech"), cropPath("o1")), crop()));
  });

  test("crop for an observation that already exists denied", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(setDoc(doc(db, obsPath("o1")), observation("o1")));
    await assertFails(setDoc(doc(db, cropPath("o1")), crop()));
  });

  test("crop id other than 'crop' denied", async () => {
    await seed();
    const db = as("tech");
    const batch = writeBatch(db);
    batch.set(doc(db, obsPath("o1")), observation("o1"));
    batch.set(doc(db, `${obsPath("o1")}/evidence/other`), crop());
    await assertFails(batch.commit());
  });

  test("active member can get the crop but cannot list evidence", async () => {
    await seed();
    await assertSucceeds(batchWrite(as("tech"), "o1", crop()));
    await assertSucceeds(getDoc(doc(as("rev"), cropPath("o1"))));
    await assertFails(getDocs(collection(as("rev"), `${obsPath("o1")}/evidence`)));
  });

  test("crop get denied for non-member, inactive member and other workspace", async () => {
    await seed();
    await assertSucceeds(batchWrite(as("tech"), "o1", crop()));
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${OTHER}/members/solo`), { active: true, role: "technician" }));
    await assertFails(getDoc(doc(as("stranger"), cropPath("o1"))));
    await assertFails(getDoc(doc(as("gone"), cropPath("o1"))));
    await assertFails(getDoc(doc(as("solo"), cropPath("o1"))));
  });

  test("crop cannot be updated or deleted", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(batchWrite(db, "o1", crop()));
    await assertFails(updateDoc(doc(db, cropPath("o1")), { redacted: true }));
    await assertFails(setDoc(doc(db, cropPath("o1")), crop()));
    await assertFails(deleteDoc(doc(db, cropPath("o1"))));
  });
});

describe("client writes to server-owned documents", () => {
  test("items, decisions, receipts, members and catalog are not client-writable", async () => {
    await seed();
    const db = as("tech");
    await assertFails(updateDoc(doc(db, `workspaces/${WID}/items/${ITEM}`), { revision: 8 }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/items/new`), { revision: 0, catalogVersion: CATALOG }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/items/${ITEM}/decisions/d2`), { state: "APPROVED" }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/receipts/tech_c2`), { ok: true }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/members/tech`), { active: true, role: "reviewer" }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/members/stranger`), { active: true, role: "technician" }));
    await assertFails(setDoc(doc(db, `workspaces/${WID}/catalogVersions/${CATALOG}/parts/p2`), { manufacturer: "EVIL" }));
    await assertFails(deleteDoc(doc(db, `workspaces/${WID}/items/${ITEM}`)));
  });
});

describe("self-join and the demo kill switch", () => {
  const setDemo = open => env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), "config/demo"), { joinOpen: open }));
  const memberDoc = (db, uid, wid = WID) => doc(db, `workspaces/${wid}/members/${uid}`);
  const joinData = (over = {}) => ({ active: true, role: "technician", source: "self-join", ...over });

  test("an open demo lets a signed-in user create their own member doc", async () => {
    await seed();
    await setDemo(true);
    const db = as("joiner");
    await assertSucceeds(setDoc(memberDoc(db, "joiner"), joinData()));
    await assertSucceeds(getDoc(memberDoc(db, "joiner")));
    await assertSucceeds(setDoc(memberDoc(as("joiner2"), "joiner2"), joinData({ role: "reviewer" })));
  });

  test("create is denied for an extra key, a missing key, admin, active false, or a wrong source", async () => {
    await seed();
    await setDemo(true);
    const db = as("joiner");
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ extra: 1 })));
    const { source: _source, ...noSource } = joinData();
    await assertFails(setDoc(memberDoc(db, "joiner"), noSource));
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ role: "admin" })));
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ role: "technician " })));
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ active: false })));
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ source: "joinDemoWorkspace" })));
    await assertFails(setDoc(memberDoc(db, "joiner"), joinData({ source: "admin" })));
  });

  test("create is denied for another uid, another workspace, and signed-out users", async () => {
    await seed();
    await setDemo(true);
    await assertFails(setDoc(memberDoc(as("joiner"), "someone-else"), joinData()));
    await assertFails(setDoc(memberDoc(as("joiner"), "joiner", OTHER), joinData()));
    await assertFails(setDoc(memberDoc(env.unauthenticatedContext().firestore(), "joiner"), joinData()));
  });

  test("a member can switch their own role, and only the role", async () => {
    await seed();
    await setDemo(true);
    const db = as("joiner");
    await assertSucceeds(setDoc(memberDoc(db, "joiner"), joinData()));
    await assertSucceeds(updateDoc(memberDoc(db, "joiner"), { role: "reviewer" }));
    await assertSucceeds(updateDoc(memberDoc(db, "joiner"), { role: "technician" }));
    await assertFails(updateDoc(memberDoc(db, "joiner"), { role: "admin" }));
    await assertFails(updateDoc(memberDoc(db, "joiner"), { active: false }));
    await assertFails(updateDoc(memberDoc(db, "joiner"), { source: "admin" }));
    await assertFails(updateDoc(memberDoc(db, "joiner"), { role: "reviewer", active: true, source: "self-join", extra: 1 }));
    await assertFails(updateDoc(memberDoc(as("other-user"), "joiner"), { role: "reviewer" }));
  });

  test("a revoked member can neither re-create nor update their doc", async () => {
    await seed();
    await setDemo(true);
    await env.withSecurityRulesDisabled(c => setDoc(memberDoc(c.firestore(), "revoked"), joinData({ active: false })));
    const db = as("revoked");
    await assertFails(setDoc(memberDoc(db, "revoked"), joinData()));
    await assertFails(updateDoc(memberDoc(db, "revoked"), { role: "reviewer" }));
    await assertFails(updateDoc(memberDoc(db, "revoked"), { active: true }));
    await assertFails(deleteDoc(memberDoc(db, "revoked")));
  });

  test("a closed kill switch denies join and role switch", async () => {
    await seed();
    await setDemo(true);
    await assertSucceeds(setDoc(memberDoc(as("joiner"), "joiner"), joinData()));
    await setDemo(false);
    await assertFails(setDoc(memberDoc(as("late"), "late"), joinData()));
    await assertFails(updateDoc(memberDoc(as("joiner"), "joiner"), { role: "reviewer" }));
    await assertSucceeds(getDoc(memberDoc(as("joiner"), "joiner")));
  });

  test("a missing config/demo fails closed for join and role switch", async () => {
    await seed();
    await assertFails(setDoc(memberDoc(as("joiner"), "joiner"), joinData()));
    await env.withSecurityRulesDisabled(c => setDoc(memberDoc(c.firestore(), "member"), joinData()));
    await assertFails(updateDoc(memberDoc(as("member"), "member"), { role: "reviewer" }));
    await setDemo("yes");
    await assertFails(setDoc(memberDoc(as("joiner"), "joiner"), joinData()));
  });

  test("a non-demo workspace cannot be self-joined even with the switch open", async () => {
    await seed();
    await setDemo(true);
    await assertFails(setDoc(memberDoc(as("joiner"), "joiner", OTHER), joinData()));
    await env.withSecurityRulesDisabled(c => setDoc(memberDoc(c.firestore(), "m2", OTHER), joinData()));
    await assertFails(updateDoc(memberDoc(as("m2"), "m2", OTHER), { role: "reviewer" }));
  });

  test("config/demo is readable when signed in; nothing else under config is; no client writes", async () => {
    await seed();
    await setDemo(true);
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), "config/other"), { secret: 1 }));
    const db = as("joiner");
    await assertSucceeds(getDoc(doc(db, "config/demo")));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "config/demo")));
    await assertFails(getDoc(doc(db, "config/other")));
    await assertFails(getDocs(collection(db, "config")));
    await assertFails(setDoc(doc(db, "config/demo"), { joinOpen: true }));
    await assertFails(updateDoc(doc(db, "config/demo"), { joinOpen: false }));
    await assertFails(deleteDoc(doc(db, "config/demo")));
    await assertFails(setDoc(doc(db, "config/other"), { x: 1 }));
    await assertFails(setDoc(doc(db, "config/new"), { x: 1 }));
  });
});

describe("approval", () => {
  const ID = "0123456789abcdef0123456789abcdef";
  const itemRef = db => doc(db, `workspaces/${WID}/items/${ITEM}`);
  const decisionRef = (db, id = ID) => doc(db, `workspaces/${WID}/items/${ITEM}/decisions/${id}`);
  const decisions = () => env.withSecurityRulesDisabled(async c => {
    // The shared seed has a legacy decision d1; approvals are the 32-hex ids.
    approvalDecisions = (await getDocs(collection(c.firestore(), `workspaces/${WID}/items/${ITEM}/decisions`))).docs.filter(d => /^[0-9a-f]{32}$/.test(d.id)).length;
  });
  let approvalDecisions = 0;

  async function seedApproval({ obsBase = 7, obsActor = "tech", itemOver = {} } = {}) {
    await seed();
    await env.withSecurityRulesDisabled(async c => {
      const db = c.firestore();
      await setDoc(doc(db, `workspaces/${WID}/members/rev2`), { active: true, role: "reviewer" });
      await setDoc(doc(db, `workspaces/${WID}/members/revgone`), { active: false, role: "reviewer" });
      await setDoc(doc(db, `workspaces/${WID}/catalogVersions/v1/parts/p2`), { manufacturer: "ACME" });
      await setDoc(doc(db, `workspaces/${WID}/catalogVersions/v0/parts/p0`), { manufacturer: "OLD" });
      await setDoc(itemRef(db), { revision: 7, catalogVersion: "v1", state: "OPEN", ...itemOver });
      await setDoc(doc(db, obsPath("obs-1")), {
        ...observation("obs-1", { actorUid: obsActor, baseRevision: obsBase }), receivedAt: Timestamp.now(),
      });
    });
  }

  const decisionData = (over = {}) => ({
    opId: "obs-1", decidedPartId: "p1", catalogVersion: "v1", fromRevision: 7, toRevision: 8,
    actorUid: "rev", observationActorUid: "tech", stale: false, decidedAt: serverTimestamp(), ...over,
  });
  const itemUpdate = (over = {}) => ({ revision: 8, partId: "p1", lastDecisionId: ID, state: "DECIDED", ...over });

  function batchOf(db, { id = ID, decision = {}, item = {}, skipDecision = false, skipItem = false } = {}) {
    const batch = writeBatch(db);
    if (!skipDecision) batch.set(decisionRef(db, id), decisionData(decision));
    if (!skipItem) batch.update(itemRef(db), itemUpdate({ lastDecisionId: id, ...item }));
    return batch.commit();
  }

  test("an active reviewer can approve: decision and item in one batch", async () => {
    await seedApproval();
    await assertSucceeds(batchOf(as("rev")));
    const item = (await getDoc(itemRef(as("rev")))).data();
    assert.deepEqual([item.revision, item.partId, item.lastDecisionId, item.state, item.catalogVersion], [8, "p1", ID, "DECIDED", "v1"]);
    assert.equal((await getDoc(decisionRef(as("rev")))).data().actorUid, "rev");
  });

  test("a stale observation is approved when stale is recorded as true", async () => {
    await seedApproval({ obsBase: 5 });
    await assertSucceeds(batchOf(as("rev"), { decision: { stale: true } }));
  });

  test("a decision alone, or an item update alone, is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { skipItem: true }));
    await assertFails(batchOf(as("rev"), { skipDecision: true }));
  });

  test("an item moving by +2, or by 0, is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { item: { revision: 9 } }));
    await assertFails(batchOf(as("rev"), { decision: { toRevision: 9 }, item: { revision: 9 } }));
    await assertFails(batchOf(as("rev"), { decision: { fromRevision: 6, toRevision: 7 }, item: { revision: 7 } }));
    await assertFails(batchOf(as("rev"), { item: { revision: 7 } }));
  });

  test("a mismatched lastDecisionId or partId is denied", async () => {
    await seedApproval();
    await assertFails((() => {
      const db = as("rev");
      const batch = writeBatch(db);
      batch.set(decisionRef(db), decisionData());
      batch.update(itemRef(db), itemUpdate({ lastDecisionId: "f".repeat(32) }));
      return batch.commit();
    })());
    await assertFails(batchOf(as("rev"), { item: { partId: "p2" } }));
    await assertFails(batchOf(as("rev"), { decision: { decidedPartId: "p2" } }));
  });

  test("a technician, an inactive reviewer and a non-member cannot approve", async () => {
    await seedApproval();
    await assertFails(batchOf(as("tech"), { decision: { actorUid: "tech", observationActorUid: "tech" } }));
    await assertFails(batchOf(as("revgone"), { decision: { actorUid: "revgone" } }));
    await assertFails(batchOf(as("gone"), { decision: { actorUid: "gone" } }));
    await assertFails(batchOf(as("stranger"), { decision: { actorUid: "stranger" } }));
  });

  test("self-approval is denied even for a reviewer, and a forged observationActorUid does not help", async () => {
    await seedApproval({ obsActor: "rev" });
    await assertFails(batchOf(as("rev"), { decision: { observationActorUid: "rev" } }));
    await assertFails(batchOf(as("rev"), { decision: { observationActorUid: "tech" } }));
  });

  test("a forged observationActorUid is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { decision: { observationActorUid: "rev2" } }));
  });

  test("a missing observation is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { decision: { opId: "no-such-op" } }));
  });

  test("a part that exists only in an older catalog version is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { decision: { decidedPartId: "p0" }, item: { partId: "p0" } }));
    await assertFails(batchOf(as("rev"), { decision: { decidedPartId: "unknown" }, item: { partId: "unknown" } }));
    await assertFails(batchOf(as("rev"), { decision: { catalogVersion: "v0" } }));
  });

  test("a wrong stale flag is denied in both directions", async () => {
    await seedApproval({ obsBase: 5 });
    await assertFails(batchOf(as("rev"), { decision: { stale: false } }));
    await env.clearFirestore();
    await seedApproval({ obsBase: 7 });
    await assertFails(batchOf(as("rev"), { decision: { stale: true } }));
  });

  test("a forged actorUid, or decidedAt not equal to the request time, is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { decision: { actorUid: "rev2" } }));
    await assertFails(batchOf(as("rev"), { decision: { decidedAt: Timestamp.fromDate(new Date(2020, 0, 1)) } }));
  });

  test("decision ids must be 32 lowercase hex characters", async () => {
    await seedApproval();
    for (const id of ["Z".repeat(32), "a".repeat(31), "a".repeat(33), "A".repeat(32)]) {
      if (!id) continue;
      await assertFails(batchOf(as("rev"), { id }));
    }
  });

  test("a decision cannot be updated or deleted, and its id cannot be used twice", async () => {
    await seedApproval();
    const db = as("rev");
    await assertSucceeds(batchOf(db));
    await assertFails(updateDoc(decisionRef(db), { stale: true }));
    await assertFails(deleteDoc(decisionRef(db)));
    await assertFails(setDoc(decisionRef(db), decisionData()));
    // The same batch replayed after success: the id exists, and the item is already at 8.
    await assertFails(batchOf(db));
    assert.equal((await getDoc(itemRef(db))).data().revision, 8);
  });

  test("an item update that touches catalogVersion or any other key is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { item: { catalogVersion: "v0" } }));
    await assertFails(batchOf(as("rev"), { item: { extra: 1 } }));
  });

  test("a decision with an extra or missing key is denied", async () => {
    await seedApproval();
    await assertFails(batchOf(as("rev"), { decision: { note: "x" } }));
    const db = as("rev");
    const { decidedAt: _decidedAt, ...noTime } = decisionData();
    const batch = writeBatch(db);
    batch.set(decisionRef(db), noTime);
    batch.update(itemRef(db), itemUpdate());
    await assertFails(batch.commit());
  });

  test("an item update without a decision cannot be used to edit other fields", async () => {
    await seedApproval();
    await assertFails(updateDoc(itemRef(as("rev")), { revision: 8, partId: "p1", lastDecisionId: ID, state: "DECIDED" }));
    await assertFails(updateDoc(itemRef(as("tech")), { revision: 8 }));
    await assertFails(setDoc(doc(as("rev"), `workspaces/${WID}/items/new-item`), { revision: 0, catalogVersion: "v1" }));
  });

  test("two reviewers approving the same item and revision at once: exactly one wins, the other gets revision", async () => {
    for (let round = 1; round <= 3; round++) {
      await env.clearFirestore();
      await seedApproval();
      const args = who => ({ db: as(who), uid: who, wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 });
      const results = await Promise.allSettled([approve(args("rev")), approve(args("rev2"))]);
      const won = results.filter(r => r.status === "fulfilled");
      const lost = results.filter(r => r.status === "rejected");
      assert.equal(won.length, 1, `round ${round}: exactly one approval succeeds`);
      assert.equal(lost.length, 1);
      assert.equal(lost[0].reason.reason, "revision");
      assert.equal(lost[0].reason.currentRevision, 8);
      await decisions();
      assert.equal(approvalDecisions, 1, `round ${round}: exactly one decision`);
      assert.equal((await getDoc(itemRef(as("rev")))).data().revision, 8);
    }
  });

  test("two reviewers choosing different parts at once: one decision, the other gets revision", async () => {
    await seedApproval();
    const args = (who, part) => ({ db: as(who), uid: who, wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: part, expectedItemRevision: 7 });
    const results = await Promise.allSettled([approve(args("rev", "p1")), approve(args("rev2", "p2"))]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.find(r => r.status === "rejected").reason.reason, "revision");
    await decisions();
    assert.equal(approvalDecisions, 1);
  });

  test("lost ack: approving again with the same arguments returns the same decision and changes nothing", async () => {
    await seedApproval();
    const args = { db: as("rev"), uid: "rev", wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 };
    const first = await approve(args);
    const second = await approve(args);
    assert.equal(first.receipt, false);
    assert.equal(second.receipt, true);
    assert.equal(second.decisionId, first.decisionId);
    assert.equal(second.decisionId, await commandIdFor(args));
    await decisions();
    assert.equal(approvalDecisions, 1);
    const item = (await getDoc(itemRef(as("rev")))).data();
    assert.equal(item.revision, 8);
    assert.equal(item.lastDecisionId, first.decisionId);
  });

  test("lost ack in flight: the commit lands, the reply is lost, the retry finds its own decision", async () => {
    await seedApproval();
    let lost = true;
    const { runTransaction } = await import("firebase/firestore");
    const run = async (db, work) => {
      const result = await runTransaction(db, work);
      if (lost) { lost = false; throw Object.assign(new Error("reply lost"), { code: "unavailable" }); }
      return result;
    };
    const result = await approve({ db: as("rev"), uid: "rev", wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 },
      { run, sleep: async () => {} });
    assert.equal(result.receipt, true);
    await decisions();
    assert.equal(approvalDecisions, 1);
    assert.equal((await getDoc(itemRef(as("rev")))).data().revision, 8);
  });

  test("approve() refuses self-approval and a stale observation without confirmation, and records stale when confirmed", async () => {
    await seedApproval({ obsBase: 5 });
    const base = { db: as("rev"), uid: "rev", wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 };
    await assert.rejects(approve(base), error => error.reason === "stale" && error.baseRevision === 5 && error.currentRevision === 7);
    await decisions();
    assert.equal(approvalDecisions, 0);
    const done = await approve({ ...base, confirmStale: true });
    assert.equal(done.decision.stale, true);
    assert.equal((await getDoc(decisionRef(as("rev"), done.decisionId))).data().stale, true);
  });

  test("approve() by the observation's own author fails with self and by a technician with permission-denied", async () => {
    await seedApproval({ obsActor: "rev" });
    await assert.rejects(approve({ db: as("rev"), uid: "rev", wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 }), error => error.reason === "self");
    await env.clearFirestore();
    await seedApproval({ obsActor: "rev2" });
    await assert.rejects(approve({ db: as("tech"), uid: "tech", wid: WID, itemId: ITEM, opId: "obs-1", decidedPartId: "p1", expectedItemRevision: 7 }), error => error.code === "permission-denied");
  });
});

describe("the reviewer desk's queries", () => {
  const itemPath = `workspaces/${WID}/items/${ITEM}`;
  const listOf = (db, path) => getDocs(collection(db, path));
  const desk = db => [
    () => listOf(db, `workspaces/${WID}/items`),
    () => listOf(db, `${itemPath}/observations`),
    () => listOf(db, `${itemPath}/decisions`),
    () => listOf(db, `workspaces/${WID}/catalogVersions/${CATALOG}/parts`),
  ];

  async function seedDesk() {
    await seed();
    await env.withSecurityRulesDisabled(async c => {
      const db = c.firestore();
      await setDoc(doc(db, `workspaces/${WID}/catalogVersions/${CATALOG}/parts/p01`), { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B" });
      await setDoc(doc(db, `workspaces/${WID}/catalogVersions/${CATALOG}/parts/p02`), { manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "8" });
      await setDoc(doc(db, obsPath("seed-op")), { ...observation("seed-op"), receivedAt: Timestamp.now() });
      await setDoc(doc(db, `workspaces/${OTHER}/items/${ITEM}/observations/o`), { ...observation("o"), receivedAt: Timestamp.now() });
    });
  }

  test("an active reviewer and an active technician can list items, observations, decisions and parts", async () => {
    await seedDesk();
    for (const uid of ["rev", "tech"]) {
      for (const query of desk(as(uid))) await assertSucceeds(query());
      assert.equal((await listOf(as(uid), `${itemPath}/observations`)).size, 1);
      assert.equal((await listOf(as(uid), `workspaces/${WID}/catalogVersions/${CATALOG}/parts`)).size, 3, "p1 from the shared seed plus p01 and p02");
    }
  });

  test("a non-member, a signed-out user and an inactive member cannot list any of them", async () => {
    await seedDesk();
    const signedOut = env.unauthenticatedContext().firestore();
    for (const db of [as("stranger"), signedOut, as("gone")]) {
      for (const query of desk(db)) await assertFails(query());
    }
  });

  test("a member of another workspace cannot list this one's observations, decisions or parts", async () => {
    await seedDesk();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${OTHER}/members/solo`), { active: true, role: "reviewer" }));
    for (const query of desk(as("solo"))) await assertFails(query());
  });

  test("the full path: technician saves, reviewer lists, builds the model, approves, and the model shows it decided", async () => {
    await seedDesk();
    // A technician writes an observation with the real rules-checked shape.
    await assertSucceeds(setDoc(doc(as("tech"), obsPath("full-op")), observation("full-op", { revision: "B" })));

    // The reviewer lists exactly what the desk lists, and builds the model.
    const reviewer = as("rev");
    const load = async () => {
      const read = async path => (await listOf(reviewer, path)).docs.map(entry => ({ id: entry.id, ...entry.data() }));
      const item = { itemId: ITEM, ...(await getDoc(doc(reviewer, itemPath))).data() };
      return buildReviewModel({
        item,
        observations: await read(`${itemPath}/observations`),
        decisions: await read(`${itemPath}/decisions`),
        parts: await read(`workspaces/${WID}/catalogVersions/${CATALOG}/parts`),
        uid: "rev",
      });
    };
    const before = (await load()).find(row => row.opId === "full-op");
    assert.equal(before.status, "pending");
    assert.equal(before.canApprove, true);
    assert.equal(before.stale, false);
    assert.deepEqual(before.candidates.map(part => part.revision).sort(), ["8", "B"]);

    // Approve the first candidate with the real approve().
    const first = before.candidates[0];
    const result = await approve({ db: reviewer, uid: "rev", wid: WID, itemId: ITEM, opId: "full-op", decidedPartId: first.id, expectedItemRevision: 7 });
    assert.equal(result.receipt, false);

    const after = (await load()).find(row => row.opId === "full-op");
    assert.equal(after.status, "decided");
    assert.equal(after.decision.decidedPartId, first.id);
    assert.equal(after.decision.actorUid, "rev");
    assert.equal(after.canApprove, false);
    assert.equal((await getDoc(doc(reviewer, itemPath))).data().revision, 8);
  });

  test("a technician cannot approve their own observation: self", async () => {
    await seedDesk();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `workspaces/${WID}/members/techrev`), { active: true, role: "reviewer" }));
    await assertSucceeds(setDoc(doc(as("techrev"), obsPath("own-op")), observation("own-op", { actorUid: "techrev" })));
    await assert.rejects(
      approve({ db: as("techrev"), uid: "techrev", wid: WID, itemId: ITEM, opId: "own-op", decidedPartId: "p01", expectedItemRevision: 7 }),
      error => error.reason === "self");
    // A plain technician is not a reviewer at all, and the rules say so even if the client skips its own check.
    await assert.rejects(
      approve({ db: as("tech"), uid: "tech", wid: WID, itemId: ITEM, opId: "seed-op", decidedPartId: "p01", expectedItemRevision: 7 }),
      error => error.code === "permission-denied" || error.reason === "self");
    assert.equal((await getDoc(doc(as("rev"), itemPath))).data().revision, 7);
  });
});

describe("seeded observations", () => {
  test("every seeded observation document passes the observation rules when written by a technician", async () => {
    await seed();
    for (const seeded of SEED_OBSERVATIONS) {
      const data = await seedObservationDoc(seeded, { actorUid: "tech" });
      await assertSucceeds(setDoc(doc(as("tech"), obsPath(seeded.opId)), { ...data, receivedAt: serverTimestamp() }));
    }
  });
});

describe("default deny and collection-group reads", () => {
  test("a path the rules never mention is closed to everyone: top level, under a workspace, and under an item", async () => {
    await seed();
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, "secrets/s1"), { v: 1 });
      await setDoc(doc(db, `workspaces/${WID}/secrets/s1`), { v: 1 });
      await setDoc(doc(db, `workspaces/${WID}/items/${ITEM}/notes/n1`), { v: 1 });
      await setDoc(doc(db, "workspaces/loose"), { v: 1 });
    });
    for (const uid of ["rev", "tech"]) {
      const db = as(uid);
      await assertFails(getDoc(doc(db, "secrets/s1")));
      await assertFails(getDocs(collection(db, "secrets")));
      await assertFails(getDoc(doc(db, `workspaces/${WID}/secrets/s1`)));
      await assertFails(getDocs(collection(db, `workspaces/${WID}/secrets`)));
      await assertFails(getDoc(doc(db, `workspaces/${WID}/items/${ITEM}/notes/n1`)));
      await assertFails(getDoc(doc(db, "workspaces/loose")));
      await assertFails(setDoc(doc(db, "secrets/new"), { v: 1 }));
      await assertFails(setDoc(doc(db, `workspaces/${WID}/secrets/new`), { v: 1 }));
      await assertFails(setDoc(doc(db, `workspaces/${WID}/items/${ITEM}/notes/new`), { v: 1 }));
    }
    const anon = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, "secrets/s1")));
    await assertFails(setDoc(doc(anon, "secrets/new"), { v: 1 }));
  });

  test("collection-group queries cannot read across workspaces or around the path rules", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), obsPath("o1")), observation("o1")));
    for (const group of ["observations", "members", "decisions", "items", "parts", "evidence", "receipts"]) {
      await assertFails(getDocs(collectionGroup(as("rev"), group)));
      await assertFails(getDocs(collectionGroup(as("tech"), group)));
      await assertFails(getDocs(collectionGroup(env.unauthenticatedContext().firestore(), group)));
    }
  });

  test("a member cannot delete their own active member doc, and a role switch must be a plain string", async () => {
    await seed();
    await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), "config/demo"), { joinOpen: true }));
    const db = as("tech");
    await assertFails(deleteDoc(doc(db, `workspaces/${WID}/members/tech`)));
    await assertFails(updateDoc(doc(db, `workspaces/${WID}/members/tech`), { role: 1 }));
    await assertFails(updateDoc(doc(db, `workspaces/${WID}/members/tech`), { role: ["reviewer"] }));
    await assertFails(updateDoc(doc(db, `workspaces/${WID}/members/tech`), { role: null }));
  });

  test("a technician and a reviewer cannot read another member's doc", async () => {
    await seed();
    await assertFails(getDoc(doc(as("tech"), `workspaces/${WID}/members/rev`)));
    await assertFails(getDoc(doc(as("rev"), `workspaces/${WID}/members/tech`)));
  });
});
