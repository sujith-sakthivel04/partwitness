// Browser wiring for the outbox and the demo session: IndexedDB store, one Firebase app per
// mode (auth and Firestore use it), the sync worker's triggers (enqueue, online
// event, timer) and the session, which owns sign-in, membership and the itemsCache snapshot.
// The logic is in runtime-core.js; this file only passes in the real SDK, storage and browser.
import { getApps, initializeApp } from "firebase/app";
import { browserLocalPersistence, browserSessionPersistence, connectAuthEmulator, getAuth, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { collection, connectFirestoreEmulator, disableNetwork, doc, enableNetwork, getFirestore, onSnapshot, setDoc, updateDoc } from "firebase/firestore";
import { appCheckRejectionStatus, initializePartWitnessAppCheck, isAppCheckRejection } from "../app-check.js";
import { createSession, describeListenerError } from "../session.js";
import { createFirestoreTransport } from "./firestore-transport.js";
import { hints } from "./hints.js";
import { createRuntime } from "./runtime-core.js";
import { createIdbBackend, createOutbox } from "./store.js";
import { createSyncWorker } from "./sync.js";

export const workspaceId = import.meta.env.VITE_WORKSPACE_ID?.trim() || "demo";
const useEmulators = import.meta.env.VITE_USE_EMULATORS === "1";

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

// Anonymous sign-in only. getAuth() would also register the popup/redirect resolver, which loads Google's api.js and an auth iframe at start-up:
// scripts and frames this app never uses and the Content-Security-Policy does not allow. initializeAuth with just the persistence layers keeps the
// same remembered identity (IndexedDB, then local storage, then session storage) without them. A second call returns the existing instance.
function openAuth(app) {
  try {
    return initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] });
  } catch {
    return getAuth(app);
  }
}

export const unconfiguredSession = Object.freeze({
  get state() { return { kind: "unconfigured" }; },
  describe: () => ({ text: "Sync is not configured. Observations are kept on this device.", buttons: [] }),
  signIn: async () => {},
  join: async () => {},
});

// Returns { outbox, uid(), session, trigger(), dispose(), syncAvailable }. Saving on the device
// works even when Firebase cannot start; only signing in, syncing and the item list refresh need it.
// Rejects when the browser cannot open its storage.
export function startOutbox({ onChange }) {
  return createRuntime({
    onChange,
    deps: {
      openStorage: () => createIdbBackend(),
      createOutbox, createSyncWorker, createSession, describeListenerError, isAppCheckRejection, workspaceId, hints,
      createTransport: createFirestoreTransport,
      appCheckMessage: appCheckRejectionStatus,
      unconfiguredSession,
      firebase: {
        useEmulators,
        app: firebaseApp,
        auth: openAuth,
        firestore: getFirestore,
        connectEmulators: ({ auth, db }) => {
          connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
          connectFirestoreEmulator(db, "127.0.0.1", 8080);
        },
        initAppCheck: initializePartWitnessAppCheck,
        signInAnonymously, onAuthStateChanged, onSnapshot, doc, collection, setDoc, updateDoc, disableNetwork, enableNetwork,
      },
      timers: { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: handle => clearInterval(handle), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: handle => clearTimeout(handle) },
      isHidden: () => document.visibilityState === "hidden",
      events: { add: (name, fn) => addEventListener(name, fn), remove: (name, fn) => removeEventListener(name, fn) },
    },
  });
}
