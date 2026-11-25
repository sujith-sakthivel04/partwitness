// The runtime's logic with every outside thing injected (Firebase, storage, timers, events), so it
// can be tested with fakes. runtime.js passes in the real ones. See runtime.js for what it does.
export const TIMER_MS = 5000;

// Errors thrown because the browser could not open its storage. The same error object is rethrown; this only marks it, so a
// page can tell "no storage" from any other start-up failure without parsing messages.
const storageFailures = new WeakSet();
export function isStorageFailure(error) {
  return typeof error === "object" && error !== null && storageFailures.has(error);
}

export async function createRuntime({ onChange, deps }) {
  const {
    openStorage, createOutbox, createSyncWorker, createTransport, createSession, describeListenerError,
    firebase, workspaceId, isAppCheckRejection, appCheckMessage, hints, timers, events,
  } = deps;

  // Storage first. If it cannot open, this rejects and the page says observations cannot be saved here.
  let backend;
  try {
    backend = await openStorage();
  } catch (error) {
    if (typeof error === "object" && error !== null) storageFailures.add(error);
    throw error;
  }
  const outbox = createOutbox(backend);
  outbox.onChange(onChange);
  const handle = { outbox, db: null, uid: () => null, session: null, trigger() {}, dispose() {}, itemsError: () => null, syncAvailable: false };
  handle.session = deps.unconfiguredSession;

  let app;
  try {
    app = firebase.app();
  } catch {
    return handle; // not configured: saving on the device still works
  }
  const auth = firebase.auth(app);
  const db = firebase.firestore(app);
  if (firebase.useEmulators) firebase.connectEmulators({ auth, db });
  // Firestore attaches App Check tokens only when it is initialized on the app. The emulators do not need it.
  else firebase.initAppCheck(app);

  const uid = () => auth.currentUser?.uid ?? null;
  const worker = createSyncWorker({ outbox, transport: createTransport(db), getUid: uid });

  let session;
  let itemsError = null; // why the item list could not refresh, or null
  let running = false;
  let again = false;
  let disposed = false;
  async function trigger() {
    if (disposed || !session) return;
    const kind = session.state.base?.kind ?? session.state.kind;
    if (kind !== "member" && kind !== "inactive") return; // nothing syncs before the user has joined
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        await worker.run();
      } while (again && !disposed);
    } catch {
      // The row keeps its state. The next trigger retries.
    } finally {
      running = false;
      onChange();
    }
  }

  const memberPath = id => `workspaces/${workspaceId}/members/${id}`;
  const fromSnapshot = (onData, snapshot) => onData({ exists: snapshot.exists(), data: snapshot.data(), fromCache: snapshot.metadata.fromCache });
  session = createSession({
    wid: workspaceId,
    signIn: () => firebase.signInAnonymously(auth),
    onAuthStateChanged: callback => firebase.onAuthStateChanged(auth, callback),
    watchMember: (id, onData, onError) => firebase.onSnapshot(firebase.doc(db, memberPath(id)), snapshot => fromSnapshot(onData, snapshot), onError),
    watchDemo: (onData, onError) => firebase.onSnapshot(firebase.doc(db, "config/demo"), snapshot => fromSnapshot(onData, snapshot), onError),
    watchItems: () => firebase.onSnapshot(firebase.collection(db, `workspaces/${workspaceId}/items`), snapshot => {
      if (snapshot.metadata.fromCache) return; // only server data refreshes the cache
      itemsError = null;
      outbox.replaceItems(snapshot.docs.map(item => {
        const { revision, catalogVersion, partId } = item.data();
        return { itemId: item.id, revision, catalogVersion, partId };
      }));
    }, caught => { itemsError = describeListenerError(caught); onChange(); }),
    createMember: role => firebase.setDoc(firebase.doc(db, memberPath(uid())), { active: true, role, source: "self-join" }),
    switchRole: role => firebase.updateDoc(firebase.doc(db, memberPath(uid())), { role }),
    trigger,
    isAppCheckRejection,
    appCheckMessage,
    hints,
    onChange: () => onChange(),
  });

  const online = () => trigger();
  events.add("online", online);
  const timer = timers.setInterval(trigger, TIMER_MS);
  return {
    ...handle, db, uid, itemsError: () => itemsError, session, trigger, syncAvailable: true,
    // Stops everything this runtime started: the timer, the online listener, the session's listeners.
    dispose() {
      disposed = true;
      timers.clearInterval(timer);
      events.remove("online", online);
      session.dispose?.();
    },
  };
}
