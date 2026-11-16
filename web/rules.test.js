// Firestore security-rules tests. Run through `npm test`, which starts the
// Firestore emulator (firebase emulators:exec). Running `node --test` alone
// fails here because no emulator is listening.
import { after, afterEach, before, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Bytes, Timestamp, deleteDoc, doc, getDoc, getDocs, collection, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";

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

  test("crop cannot be read, updated or deleted", async () => {
    await seed();
    const db = as("tech");
    await assertSucceeds(batchWrite(db, "o1", crop()));
    await assertFails(getDoc(doc(db, cropPath("o1"))));
    await assertFails(updateDoc(doc(db, cropPath("o1")), { redacted: true }));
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
