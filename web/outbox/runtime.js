// Browser wiring for the outbox: IndexedDB store, Firebase (or the emulators), the sync
// worker's triggers (enqueue, online event, timer) and the itemsCache snapshot.
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { collection, connectFirestoreEmulator, getFirestore, onSnapshot } from "firebase/firestore";
import { createFirestoreTransport } from "./firestore-transport.js";
import { createIdbBackend, createOutbox } from "./store.js";
import { createSyncWorker } from "./sync.js";

export const workspaceId = import.meta.env.VITE_WORKSPACE_ID?.trim() || "demo";
const useEmulators = import.meta.env.VITE_USE_EMULATORS === "1";
const TIMER_MS = 5000;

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

// Returns { outbox, uid(), trigger(), syncAvailable }. Saving on the device works even when
// Firebase cannot start; only syncing and the item list refresh need it.
export async function startOutbox({ onChange }) {
  const outbox = createOutbox(await createIdbBackend());
  outbox.onChange(onChange);
  const handle = { outbox, uid: () => null, trigger() {}, syncAvailable: false };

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
  const worker = createSyncWorker({ outbox, transport: createFirestoreTransport(db) });

  let running = false;
  let again = false;
  async function trigger() {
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

  let stopItems = () => {};
  onAuthStateChanged(auth, user => {
    stopItems();
    stopItems = () => {};
    if (!user) return;
    stopItems = onSnapshot(collection(db, `workspaces/${workspaceId}/items`), snapshot => {
      if (snapshot.metadata.fromCache) return; // only server data refreshes the cache
      outbox.replaceItems(snapshot.docs.map(item => {
        const { revision, catalogVersion, partId } = item.data();
        return { itemId: item.id, revision, catalogVersion, partId };
      }));
    }, () => {});
    trigger();
  });
  if (useEmulators && !auth.currentUser) signInAnonymously(auth).catch(() => {});

  addEventListener("online", trigger);
  setInterval(trigger, TIMER_MS);
  return { ...handle, uid: () => auth.currentUser?.uid ?? null, trigger, syncAvailable: true };
}
