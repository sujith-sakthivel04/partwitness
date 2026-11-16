// Callable stub: lets a signed-in, App Check-verified client take a role in the
// DEMO workspace only. Real workspace membership is never created from a client.
import { HttpsError } from "firebase-functions/v2/https";

export const DEMO_WORKSPACE = "demo";
export const ROLES = Object.freeze(["technician", "reviewer"]);
export const RATE_LIMIT = Object.freeze({ max: 5, windowMs: 60 * 60 * 1000 });

export async function joinDemoWorkspace(request, { db, now = () => Date.now() }) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in first.");
  if (!request.app) throw new HttpsError("failed-precondition", "App Check token required.");

  const { workspaceId, role } = request.data ?? {};
  if (workspaceId !== DEMO_WORKSPACE) {
    throw new HttpsError("permission-denied", "Only the demo workspace can be joined.");
  }
  if (!ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "role must be technician or reviewer.");
  }

  const uid = request.auth.uid;
  const limitRef = db.doc(`rateLimits/joinDemo_${uid}`);
  const memberRef = db.doc(`workspaces/${DEMO_WORKSPACE}/members/${uid}`);

  await db.runTransaction(async tx => {
    const at = now();
    const snap = await tx.get(limitRef);
    const current = snap.exists ? snap.data() : null;
    const fresh = !current || at - current.windowStart >= RATE_LIMIT.windowMs;
    const count = fresh ? 0 : current.count;
    if (count >= RATE_LIMIT.max) throw new HttpsError("resource-exhausted", "Too many join attempts. Try again later.");
    tx.set(limitRef, { windowStart: fresh ? at : current.windowStart, count: count + 1 });
    tx.set(memberRef, { active: true, role, source: "joinDemoWorkspace" });
  });

  return { workspaceId: DEMO_WORKSPACE, role };
}
