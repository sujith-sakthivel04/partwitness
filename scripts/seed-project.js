// Seeds a REAL Firebase project with the demo workspace, catalog v1 and items.
//   gcloud auth application-default login
//   node scripts/seed-project.js --project <id> --yes
// Uses Application Default Credentials only. Creates no Auth users and no member docs.
// Refuses to run against the emulators, and never lowers an item that moved past the seed.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve } from "node:path";
import {
  CATALOG_ROWS, CATALOG_VERSION, DEMO_WORKSPACE, ITEMS, ITEM_REVISION, SEED_OBSERVATIONS,
  catalogDoc, demoConfigDoc, itemDoc, partDocId, seedObservationDoc, workspaceDoc,
} from "./seed-emulator.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

export function parseArgs(argv, env = process.env) {
  let project;
  let yes = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--yes") yes = true;
    else if (argv[i] === "--project") project = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("An emulator host variable is set. This script seeds a real project only; use seed-emulator.js for the emulators.");
  }
  if (!project || project.startsWith("--")) throw new Error("Pass --project <id>.");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error("--project is not a valid project id.");
  if (project.startsWith("demo-")) throw new Error("demo- project ids are emulator-only.");
  if (!yes) throw new Error("Pass --yes to confirm writing to the project.");
  const credentials = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credentials) {
    const path = relative(repoRoot, resolve(credentials));
    if (!path.startsWith("..") && !isAbsolute(path)) {
      throw new Error("GOOGLE_APPLICATION_CREDENTIALS points inside this repository. Use gcloud application-default login instead.");
    }
  }
  return { project };
}

// existingRevisions: Map of itemId -> current revision (absent when the item does not exist).
export function planItems(existingRevisions, seedRevision = ITEM_REVISION) {
  const write = [];
  const skipped = [];
  for (const id of ITEMS) {
    const current = existingRevisions.get(id);
    if (typeof current === "number" && current > seedRevision) skipped.push({ id, revision: current });
    else write.push(id);
  }
  return { write, skipped };
}

// The author of seeded observations in a real project. It is not any user's uid, so every
// reviewer may approve them.
export const SEED_AUTHOR = "seed-technician";

// A seeded observation is created only for an item that has none yet. existing: Set of itemIds
// that already have at least one observation. Never overwrites, never touches existing ones.
export function planObservations(existing) {
  return SEED_OBSERVATIONS.filter(seeded => !existing.has(seeded.itemId));
}

export async function seedProject(project) {
  const require = createRequire(new URL("../web/package.json", import.meta.url));
  const { applicationDefault, initializeApp } = require("firebase-admin/app");
  const { FieldValue, getFirestore } = require("firebase-admin/firestore");
  const db = getFirestore(initializeApp({ projectId: project, credential: applicationDefault() }, "seed-project"));
  const ws = db.doc(`workspaces/${DEMO_WORKSPACE}`);
  const itemRefs = ITEMS.map(id => ws.collection("items").doc(id));
  const existing = new Map((await db.getAll(...itemRefs)).filter(snap => snap.exists).map(snap => [snap.id, snap.data().revision]));
  const plan = planItems(existing);
  const hasObservations = new Set();
  for (const id of ITEMS) {
    if (!(await ws.collection("items").doc(id).collection("observations").limit(1).get()).empty) hasObservations.add(id);
  }
  const configRef = db.doc("config/demo");
  const configExists = (await configRef.get()).exists;

  const batch = db.batch();
  // config/demo is the kill switch. Seed it only when missing, so re-running never reopens a closed demo.
  if (!configExists) batch.set(configRef, demoConfigDoc());
  batch.set(ws, workspaceDoc());
  batch.set(ws.collection("catalogVersions").doc(CATALOG_VERSION), catalogDoc());
  CATALOG_ROWS.forEach((row, index) => {
    batch.set(ws.collection("catalogVersions").doc(CATALOG_VERSION).collection("parts").doc(partDocId(index)), row);
  });
  for (const id of plan.write) batch.set(ws.collection("items").doc(id), itemDoc());
  const observationPlan = planObservations(hasObservations);
  for (const seeded of observationPlan) {
    const revision = existing.get(seeded.itemId) ?? ITEM_REVISION; // the item's own revision when it already exists
    const data = await seedObservationDoc(seeded, { actorUid: SEED_AUTHOR, baseRevision: revision });
    // create() fails if the document exists, so nothing is ever overwritten.
    batch.create(ws.collection("items").doc(seeded.itemId).collection("observations").doc(seeded.opId), { ...data, receivedAt: FieldValue.serverTimestamp() });
  }
  await batch.commit();
  return { observationsWritten: observationPlan.map(seeded => seeded.opId), configWritten: !configExists, parts: CATALOG_ROWS.length, itemsWritten: plan.write, itemsSkipped: plan.skipped };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { project } = parseArgs(process.argv.slice(2));
    const result = await seedProject(project);
    console.log(`seeded ${project}: ${result.parts} catalog rows, items written: ${result.itemsWritten.join(", ") || "none"}; observations created: ${result.observationsWritten.join(", ") || "none"}; config/demo ${result.configWritten ? "created (joinOpen true)" : "left as it was"}`);
    for (const { id, revision } of result.itemsSkipped) console.log(`skipped ${id}: revision ${revision} is already past the seed`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
