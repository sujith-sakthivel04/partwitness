// Seeds the local Firebase emulators with one demo workspace.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/seed-emulator.js
// Refuses to run unless both emulator hosts are set, so it can never touch a real project.
import { createRequire } from "node:module";
import { payloadHash } from "../web/outbox/hash.js";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");

export const DEMO_WORKSPACE = "demo";
export const CATALOG_VERSION = "v1";
export const ITEM_REVISION = 7;

export const USERS = [
  { uid: "tech-demo", email: "technician@demo.test", role: "technician" },
  { uid: "reviewer-demo", email: "reviewer@demo.test", role: "reviewer" },
];

const seeded = [
  ["ACME", "PSU-0X4F-750", "B"],
  ["ACME", "PSU-0X4F-750", "8"],
  ["ACME", "PSU-0X4F-750", "C"],
  ["ACME", "FAN-24V-120", "A"],
];
// Each pair differs only by characters that share a skeleton key (contracts/confusable-map.json).
const confusablePairs = [
  [["ACME", "RLY-5S10-24", "A"], ["ACME", "RLY-SS10-24", "A"]],
  [["ACME", "VLV-1L20-9", "A"], ["ACME", "VLV-1I20-9", "A"]],
  [["ACME", "MTR-Z200-48", "A"], ["ACME", "MTR-2200-48", "A"]],
  [["ACME", "CTL-G600-12", "A"], ["ACME", "CTL-6600-12", "A"]],
];

// Rows appended for the 20 measurement fixtures (tools/make_fixtures.py): one more confusable pair (0/O) and seven unique
// parts. They come after the original 12 and never reorder them (part document ids p13 and up).
const measurementRows = [
  ["ACME", "SNS-0P30-15", "A"], ["ACME", "SNS-OP30-15", "A"],
  ["KINETIX", "CAM-7741-LNS", "A"], ["ORBITAL", "ENC-77K-300", "D"], ["NOVATEK", "VLV-3300-HP", "E"],
  ["NOVATEK", "PMP-9100-AC", "F"], ["ORBITAL", "SNR-4410-TMP", "A"], ["KINETIX", "BRK-6200-48", "C"], ["NOVATEK", "REG-5500-DC", "H"],
];

export const CATALOG_ROWS = [...seeded, ...confusablePairs.flat(), ...measurementRows].map(([manufacturer, partNumber, revision]) => ({
  manufacturer, partNumber, revision,
}));

export const ITEMS = ["item-1", "item-2", "item-3", "item-4", "item-5", "item-6"];

// Document shapes shared with scripts/seed-project.js.
export const demoConfigDoc = () => ({ joinOpen: true });
// One observation per seeded item, so a reviewer has something to review without a second
// browser. Reads are ambiguous on purpose: each is one half of a confusable pair.
export const SEED_OBSERVATIONS = Object.freeze([
  { opId: "seed-op-1", itemId: "item-1", manufacturer: "ACME", partNumber: "PSU-0X4F-750", revision: "B", matchResult: "AMBIGUOUS" },
  { opId: "seed-op-2", itemId: "item-2", manufacturer: "ACME", partNumber: "RLY-5S10-24", revision: "A", matchResult: "AMBIGUOUS" },
  { opId: "seed-op-3", itemId: "item-3", manufacturer: "ACME", partNumber: "MTR-Z200-48", revision: "A", matchResult: "NEEDS_REVIEW" },
  // Items 4 to 6: one ambiguous read each, from the 1/I, G/6 and 0/O pairs (see tools/make_fixtures.py).
  { opId: "seed-op-4", itemId: "item-4", manufacturer: "ACME", partNumber: "VLV-1I20-9", revision: "A", matchResult: "AMBIGUOUS" },
  { opId: "seed-op-5", itemId: "item-5", manufacturer: "ACME", partNumber: "CTL-G600-12", revision: "A", matchResult: "AMBIGUOUS" },
  { opId: "seed-op-6", itemId: "item-6", manufacturer: "ACME", partNumber: "SNS-0P30-15", revision: "A", matchResult: "AMBIGUOUS" },
]);

// The rules-shaped observation document, without receivedAt (the caller adds a server timestamp).
export async function seedObservationDoc(seedObservation, { actorUid, baseRevision = ITEM_REVISION, catalogVersion = CATALOG_VERSION } = {}) {
  const { itemId: _itemId, ...fields } = seedObservation;
  const doc = {
    ...fields, actorUid, baseRevision, catalogVersion, tokenRefs: [],
    engine: "manual", promptVersion: "v1", modelId: "manual",
  };
  return { ...doc, payloadHash: await payloadHash(doc) };
}

export const workspaceDoc = () => ({ name: "Demo workspace" });
export const catalogDoc = () => ({ createdBy: "seed" });
export const partDocId = index => `p${String(index + 1).padStart(2, "0")}`;
export const itemDoc = () => ({ revision: ITEM_REVISION, catalogVersion: CATALOG_VERSION, state: "OPEN" });

export function requireEmulator(env = process.env) {
  if (!env.FIRESTORE_EMULATOR_HOST || !env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("Set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST. This script only seeds emulators.");
  }
}

export async function seed() {
  requireEmulator();
  const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "demo-partwitness" }, "seed");
  const auth = getAuth(app);
  const db = getFirestore(app);
  const ws = db.doc(`workspaces/${DEMO_WORKSPACE}`);

  for (const { uid, email } of USERS) {
    try { await auth.deleteUser(uid); } catch (error) { if (error.code !== "auth/user-not-found") throw error; }
    await auth.createUser({ uid, email, displayName: uid });
  }

  const batch = db.batch();
  batch.set(db.doc("config/demo"), demoConfigDoc());
  batch.set(ws, workspaceDoc());
  for (const { uid, role } of USERS) batch.set(ws.collection("members").doc(uid), { active: true, role });
  CATALOG_ROWS.forEach((row, index) => {
    batch.set(ws.collection("catalogVersions").doc(CATALOG_VERSION).collection("parts").doc(partDocId(index)), row);
  });
  batch.set(ws.collection("catalogVersions").doc(CATALOG_VERSION), catalogDoc());
  for (const id of ITEMS) {
    batch.set(ws.collection("items").doc(id), itemDoc());
  }
  for (const seeded of SEED_OBSERVATIONS) {
    const data = await seedObservationDoc(seeded, { actorUid: USERS[0].uid });
    batch.set(ws.collection("items").doc(seeded.itemId).collection("observations").doc(seeded.opId), { ...data, receivedAt: FieldValue.serverTimestamp() });
  }
  await batch.commit();
  return { users: USERS.length, parts: CATALOG_ROWS.length, items: ITEMS.length, observations: SEED_OBSERVATIONS.length };
}

if (import.meta.url === new URL(process.argv[1], "file:///").href || process.argv[1]?.endsWith("seed-emulator.js")) {
  seed().then(result => { console.log("seeded", JSON.stringify(result)); process.exit(0); },
    error => { console.error(error.message); process.exit(1); });
}
