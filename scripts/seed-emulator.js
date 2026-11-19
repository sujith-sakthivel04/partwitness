// Seeds the local Firebase emulators with one demo workspace.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/seed-emulator.js
// Refuses to run unless both emulator hosts are set, so it can never touch a real project.
import { createRequire } from "node:module";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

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

export const CATALOG_ROWS = [...seeded, ...confusablePairs.flat()].map(([manufacturer, partNumber, revision]) => ({
  manufacturer, partNumber, revision,
}));

export const ITEMS = ["item-1", "item-2", "item-3"];

// Document shapes shared with scripts/seed-project.js.
export const demoConfigDoc = () => ({ joinOpen: true });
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
  await batch.commit();
  return { users: USERS.length, parts: CATALOG_ROWS.length, items: ITEMS.length };
}

if (import.meta.url === new URL(process.argv[1], "file:///").href || process.argv[1]?.endsWith("seed-emulator.js")) {
  seed().then(result => { console.log("seeded", JSON.stringify(result)); process.exit(0); },
    error => { console.error(error.message); process.exit(1); });
}
