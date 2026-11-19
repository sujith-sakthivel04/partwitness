// Browser wiring for the outbox and the demo session: IndexedDB store, one Firebase app per
// mode (auth and Firestore use it), the sync worker's triggers (enqueue, online
// event, timer) and the session, which owns sign-in, membership and the itemsCache snapshot.
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { collection, connectFirestoreEmulator, doc, getFirestore, onSnapshot, setDoc, updateDoc } from "firebase/firestore";
import { appCheckRejectionStatus, initializePartWitnessAppCheck, isAppCheckRejection } from "../app-check.js";
import { createSession, describeListenerError } from "../session.js";
import { createFirestoreTransport } from "./firestore-transport.js";
import { createIdbBackend, createOutbox } from "./store.js";
import { createSyncWorker } from "./sync.js";

export const workspaceId = import.meta.env.VITE_WORKSPACE_ID?.trim() || "demo";
const useEmulators = import.meta.env.VITE_USE_EMULATORS === "1";
const TIMER_MS = 5000;
const HINT_KEY = "partwitness-member-hint";

function firebaseApp() {
  if (useEmulators) {
    return getApps().find(app => app.name === "outbox") ??
      initializeApp({ apiKey: "emulator-placeholder", projectId: "demo-partwitness", appId: "emulator-placeholder" }, "outbox");
  }
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  if (Object.values(config).some(value => !value?.trim())) throw new Error("Firebase is not configured.");
  return getApps().find(app => app.name === "[DEFAULT]") ?? initializeApp(config);
}

// The last membership this browser saw for a uid. It only lets a signed-in reload save while
// offline; the server's member doc stays the authority.
const hints = {
  read(uid) {
    try {
      const saved = JSON.parse(localStorage.getItem(HINT_KEY));
      return saved?.uid === uid ? saved.member : undefined;
    } catch { return undefined; }
  },
  write(uid, member) {
    try { localStorage.setItem(HINT_KEY, JSON.stringify({ uid, member })); } catch { /* storage blocked */ }
  },
};

const unconfiguredSession = Object.freeze({
  get state() { return { kind: "unconfigured" }; },
  describe: () => ({ text: "Sync is not configured. Observations are kept on this device.", buttons: [] }),
  signIn: async () => {},
  join: async () => {},
});

// Returns { outbox, uid(), session, trigger(), syncAvailable }. Saving on the device works even
// when Firebase cannot start; only signing in, syncing and the item list refresh need it.
export async function startOutbox({ onChange }) {
  const outbox = createOutbox(await createIdbBackend());
  outbox.onChange(onChange);
  const handle = { outbox, db: null, uid: () => null, session: unconfiguredSession, trigger() {}, syncAvailable: false };

  let app;
  try {
    app = firebaseApp();
  } catch {
    return handle;
  }
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (useEmulators) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }
  // Firestore attaches App Check tokens only when it is initialized on the app. The emulators do not need it.
  if (!useEmulators) initializePartWitnessAppCheck(app);
  const worker = createSyncWorker({ outbox, transport: createFirestoreTransport(db) });

  let session;
  let itemsError = null; // why the item list could not refresh, or null
  let running = false;
  let again = false;
  async function trigger() {
    if (!session) return;
    const kind = session.state.base?.kind ?? session.state.kind;
    if (kind !== "member" && kind !== "inactive") return; // nothing syncs before the user has joined
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        await worker.run();
      } while (again);
    } catch {
      // The row keeps its state. The next trigger retries.
    } finally {
      running = false;
      onChange();
    }
  }

  session = createSession({
    wid: workspaceId,
    signIn: () => signInAnonymously(auth),
    onAuthStateChanged: callback => onAuthStateChanged(auth, callback),
    watchMember: (uid, onData, onError) => onSnapshot(doc(db, `workspaces/${workspaceId}/members/${uid}`),
      snapshot => onData({ exists: snapshot.exists(), data: snapshot.data(), fromCache: snapshot.metadata.fromCache }),
      onError),
    watchDemo: (onData, onError) => onSnapshot(doc(db, "config/demo"),
      snapshot => onData({ exists: snapshot.exists(), data: snapshot.data(), fromCache: snapshot.metadata.fromCache }),
      onError),
    watchItems: () => onSnapshot(collection(db, `workspaces/${workspaceId}/items`), snapshot => {
      if (snapshot.metadata.fromCache) return; // only server data refreshes the cache
      itemsError = null;
      outbox.replaceItems(snapshot.docs.map(item => {
        const { revision, catalogVersion, partId } = item.data();
        return { itemId: item.id, revision, catalogVersion, partId };
      }));
    }, caught => { itemsError = describeListenerError(caught); onChange(); }),
    createMember: role => setDoc(doc(db, `workspaces/${workspaceId}/members/${auth.currentUser.uid}`), { active: true, role, source: "self-join" }),
    switchRole: role => updateDoc(doc(db, `workspaces/${workspaceId}/members/${auth.currentUser.uid}`), { role }),
    trigger,
    isAppCheckRejection,
    appCheckMessage: appCheckRejectionStatus,
    hints,
    onChange: () => onChange(),
  });

  addEventListener("online", trigger);
  setInterval(trigger, TIMER_MS);
  return { ...handle, db, uid: () => auth.currentUser?.uid ?? null, itemsError: () => itemsError, session, trigger, syncAvailable: true };
}
