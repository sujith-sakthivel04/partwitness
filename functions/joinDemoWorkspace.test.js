// Needs the Firestore emulator (FIRESTORE_EMULATOR_HOST). Run via web's `npm test`.
import { before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { DEMO_WORKSPACE, RATE_LIMIT, joinDemoWorkspace } from "./joinDemoWorkspace.js";

let db;
before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "run under the Firestore emulator");
  db = getFirestore(initializeApp({ projectId: "demo-partwitness-functions" }));
});
beforeEach(async () => {
  await db.recursiveDelete(db.collection("workspaces"));
  await db.recursiveDelete(db.collection("rateLimits"));
});

const call = (over = {}, deps = {}) => joinDemoWorkspace(
  { auth: { uid: "u1" }, app: { appId: "web" }, data: { workspaceId: DEMO_WORKSPACE, role: "technician" }, ...over },
  { db, ...deps },
);
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);
const member = uid => db.doc(`workspaces/${DEMO_WORKSPACE}/members/${uid}`).get();

describe("joinDemoWorkspace", () => {
  test("grants technician in the demo workspace", async () => {
    assert.deepEqual(await call(), { workspaceId: "demo", role: "technician" });
    const snap = await member("u1");
    assert.equal(snap.data().active, true);
    assert.equal(snap.data().role, "technician");
  });

  test("grants reviewer in the demo workspace", async () => {
    await call({ data: { workspaceId: "demo", role: "reviewer" } });
    assert.equal((await member("u1")).data().role, "reviewer");
  });

  test("refuses any other workspace id and creates nothing", async () => {
    await rejects(call({ data: { workspaceId: "acme-prod", role: "technician" } }), "permission-denied");
    await rejects(call({ data: { role: "technician" } }), "permission-denied");
    assert.equal((await db.collection("workspaces").get()).size, 0);
  });

  test("refuses roles other than technician or reviewer", async () => {
    await rejects(call({ data: { workspaceId: "demo", role: "admin" } }), "invalid-argument");
    assert.equal((await member("u1")).exists, false);
  });

  test("requires auth and App Check", async () => {
    await rejects(call({ auth: undefined }), "unauthenticated");
    await rejects(call({ app: undefined }), "failed-precondition");
    assert.equal((await member("u1")).exists, false);
  });

  test("rate-limits per uid and resets after the window", async () => {
    let at = 1_000_000;
    const deps = { now: () => at };
    for (let i = 0; i < RATE_LIMIT.max; i++) await call({}, deps);
    await rejects(call({}, deps), "resource-exhausted");
    await call({ auth: { uid: "u2" } }, deps);
    at += RATE_LIMIT.windowMs;
    await call({}, deps);
  });
});
