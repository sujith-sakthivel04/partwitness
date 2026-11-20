// Puts the demo workspace back to its seeded state.
//   emulator:      FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/reset-demo.js
//   real project:  gcloud auth application-default login
//                  node scripts/reset-demo.js --project <id> --yes
//
// What it does, and prints before it does it:
//   - deletes every decision under the seeded items;
//   - deletes every observation NOT authored by the seed author, with its evidence crop;
//   - restores each seeded item to { revision: 7, state: 'OPEN', catalogVersion: 'v1' } with no
//     partId and no lastDecisionId;
//   - recreates a seeded observation (seed-op-N) if it is missing.
// What it never touches: config/demo, members, the catalog, items that are not in the seed.
// It deletes in bounded batches and is safe to run twice: the second run finds nothing to do.
//
// Heads-up: a browser holding a queued observation with a baseRevision above 7 will, after a
// reset, see it end as "Not synced: the server rejected this observation. Kept on this device."
// The rules refuse an observation newer than the item. The row stays on the device with Retry
// and Export JSON, so nothing is lost.
//
// Uses Application Default Credentials only. It refuses to run without --project and --yes
// against a real project, and refuses a project id that does not look like one.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve } from "node:path";
import {
  CATALOG_VERSION, DEMO_WORKSPACE, ITEMS, ITEM_REVISION, SEED_OBSERVATIONS, USERS, seedObservationDoc,
} from "./seed-emulator.js";
import { SEED_AUTHOR } from "./seed-project.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
export const EMULATOR_PROJECT = "demo-partwitness";
export const BATCH_LIMIT = 400; // well under Firestore's 500 writes per batch
export const SEED_ITEM = Object.freeze({ revision: ITEM_REVISION, state: "OPEN", catalogVersion: CATALOG_VERSION });

export function parseArgs(argv, env = process.env) {
  let project;
  let yes = false;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--yes") yes = true;
    else if (argv[i] === "--dry-run") dryRun = true;
    else if (argv[i] === "--project") project = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  const emulator = Boolean(env.FIRESTORE_EMULATOR_HOST);
  if (emulator) {
    if (project && !project.startsWith("demo-")) throw new Error("An emulator host variable is set, so --project must be a demo- id or left out. Unset FIRESTORE_EMULATOR_HOST to reset a real project.");
    return { project: project ?? EMULATOR_PROJECT, emulator: true, author: USERS[0].uid, dryRun };
  }
  if (!project || project.startsWith("--")) throw new Error("Pass --project <id> (or set FIRESTORE_EMULATOR_HOST for the emulator).");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error("--project is not a valid project id.");
  if (project.startsWith("demo-")) throw new Error("demo- project ids are emulator-only.");
  if (!yes && !dryRun) throw new Error("Pass --yes to confirm changing the project.");
  const credentials = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credentials) {
    const path = relative(repoRoot, resolve(credentials));
    if (!path.startsWith("..") && !isAbsolute(path)) {
      throw new Error("GOOGLE_APPLICATION_CREDENTIALS points inside this repository. Use gcloud application-default login instead.");
    }
  }
  return { project, emulator: false, author: SEED_AUTHOR, dryRun };
}

const sameItem = data => data && Object.keys(SEED_ITEM).every(key => data[key] === SEED_ITEM[key]) &&
  Object.keys(data).every(key => key in SEED_ITEM);

// state: { items: Map(itemId -> data), observations: [{ itemId, opId, actorUid }], decisions: [{ itemId, id }] }
export function planReset(state, { author, seedItems = ITEMS, seeded = SEED_OBSERVATIONS } = {}) {
  const items = new Set(seedItems);
  const deleteDecisions = state.decisions.filter(decision => items.has(decision.itemId))
    .map(({ itemId, id }) => ({ itemId, id })).sort(byPath);
  const doomed = state.observations.filter(obs => items.has(obs.itemId) && obs.actorUid !== author)
    .map(({ itemId, opId }) => ({ itemId, opId })).sort(byPath);
  const present = new Set(state.observations.filter(obs => obs.actorUid === author).map(obs => `${obs.itemId}/${obs.opId}`));
  const createObservations = seeded.filter(entry => items.has(entry.itemId) && !present.has(`${entry.itemId}/${entry.opId}`))
    .map(({ itemId, opId }) => ({ itemId, opId }));
  const restoreItems = seedItems.filter(id => !sameItem(state.items.get(id))).map(id => ({
    itemId: id, was: state.items.get(id) ?? null,
  }));
  return {
    deleteDecisions,
    deleteObservations: doomed,
    deleteEvidence: doomed, // each deleted observation's evidence/crop, which is a subcollection and would otherwise be left behind
    createObservations,
    restoreItems,
    empty: !deleteDecisions.length && !doomed.length && !createObservations.length && !restoreItems.length,
  };
}

const byPath = (a, b) => `${a.itemId}/${a.id ?? a.opId}`.localeCompare(`${b.itemId}/${b.id ?? b.opId}`);

export function describePlan(plan, { project, dryRun = false } = {}) {
  if (plan.empty) return [`Project ${project}: the demo workspace is already in its seeded state. Nothing to do.`];
  const lines = [`Project ${project}: ${dryRun ? "this would change" : "about to change"} workspaces/${DEMO_WORKSPACE}:`];
  for (const { itemId, id } of plan.deleteDecisions) lines.push(`  delete decision ${itemId}/${id}`);
  for (const { itemId, opId } of plan.deleteObservations) lines.push(`  delete observation ${itemId}/${opId} (and its evidence crop, if any)`);
  for (const { itemId, was } of plan.restoreItems) {
    lines.push(`  restore item ${itemId} to revision ${SEED_ITEM.revision}, state ${SEED_ITEM.state}${was ? ` (was revision ${was.revision}, state ${was.state})` : " (it was missing)"}`);
  }
  for (const { itemId, opId } of plan.createObservations) lines.push(`  create seeded observation ${itemId}/${opId}`);
  lines.push("  not touched: config/demo, members, the catalog, items outside the seed");
  return lines;
}

export function chunk(list, size = BATCH_LIMIT) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Operations in the order they are applied: deletes first, then the item restore, then recreation.
export function operations(plan) {
  return [
    ...plan.deleteDecisions.map(({ itemId, id }) => ({ type: "delete", path: `items/${itemId}/decisions/${id}` })),
    ...plan.deleteEvidence.map(({ itemId, opId }) => ({ type: "delete", path: `items/${itemId}/observations/${opId}/evidence/crop` })),
    ...plan.deleteObservations.map(({ itemId, opId }) => ({ type: "delete", path: `items/${itemId}/observations/${opId}` })),
    ...plan.restoreItems.map(({ itemId }) => ({ type: "set", path: `items/${itemId}`, data: { ...SEED_ITEM } })),
    ...plan.createObservations.map(({ itemId, opId }) => ({ type: "seed", path: `items/${itemId}/observations/${opId}`, opId })),
  ];
}

// db is an Admin SDK Firestore (or a fake with the same few methods).
export async function readState(db, { wid = DEMO_WORKSPACE, seedItems = ITEMS } = {}) {
  const ws = db.doc(`workspaces/${wid}`);
  const items = new Map();
  const observations = [];
  const decisions = [];
  for (const itemId of seedItems) {
    const item = await ws.collection("items").doc(itemId).get();
    if (item.exists) items.set(itemId, item.data());
    for (const doc of (await ws.collection("items").doc(itemId).collection("observations").get()).docs) {
      observations.push({ itemId, opId: doc.id, actorUid: doc.data().actorUid });
    }
    for (const doc of (await ws.collection("items").doc(itemId).collection("decisions").get()).docs) decisions.push({ itemId, id: doc.id });
  }
  return { items, observations, decisions };
}

export async function runReset(db, plan, { author, serverTimestamp, wid = DEMO_WORKSPACE, seeded = SEED_OBSERVATIONS }) {
  const ref = path => db.doc(`workspaces/${wid}/${path}`);
  let applied = 0;
  for (const batchOps of chunk(operations(plan))) {
    const batch = db.batch();
    for (const op of batchOps) {
      if (op.type === "delete") batch.delete(ref(op.path));
      else if (op.type === "set") batch.set(ref(op.path), op.data);
      else {
        const entry = seeded.find(candidate => candidate.opId === op.opId);
        batch.set(ref(op.path), { ...(await seedObservationDoc(entry, { actorUid: author })), receivedAt: serverTimestamp() });
      }
    }
    await batch.commit();
    applied += batchOps.length;
  }
  return applied;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const require = createRequire(new URL("../web/package.json", import.meta.url));
  const { applicationDefault, initializeApp } = require("firebase-admin/app");
  const { FieldValue, getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp(options.emulator
    ? { projectId: options.project }
    : { projectId: options.project, credential: applicationDefault() }, "reset-demo");
  const db = getFirestore(app);
  const plan = planReset(await readState(db), { author: options.author });
  for (const line of describePlan(plan, options)) console.log(line);
  if (plan.empty || options.dryRun) return;
  const applied = await runReset(db, plan, { author: options.author, serverTimestamp: () => FieldValue.serverTimestamp() });
  console.log(`done: ${applied} operations in ${chunk(operations(plan)).length} batch(es).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), error => { console.error(error.message); process.exit(1); });
}
