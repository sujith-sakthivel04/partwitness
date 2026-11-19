// Firestore security-rules tests. Run through `npm test`, which starts the
// Firestore emulator (firebase emulators:exec). Running `node --test` alone
// fails here because no emulator is listening.
import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Bytes, Timestamp, deleteDoc, doc, getDoc, getDocs, collection, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";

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
