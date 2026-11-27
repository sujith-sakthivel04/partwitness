// The runtime's logic with every outside thing injected (Firebase, storage, timers, events), so it
// can be tested with fakes. runtime.js passes in the real ones. See runtime.js for what it does.
export const TIMER_MS = 5000;
// A tab hidden this long lets go of its Firestore connections (see below).
export const HIDDEN_NETWORK_MS = 5000;

// Errors thrown because the browser could not open its storage. The same error object is rethrown; this only marks it, so a
// page can tell "no storage" from any other start-up failure without parsing messages.
const storageFailures = new WeakSet();
export function isStorageFailure(error) {
  return typeof error === "object" && error !== null && storageFailures.has(error);
}

export async function createRuntime({ onChange, deps }) {
  const {
    openStorage, createOutbox, createSyncWorker, createTransport, createSession, describeListenerError,
    firebase, workspaceId, isAppCheckRejection, appCheckMessage, hints, timers, events, isHidden,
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
  let networkOff = false; // this tab let go of its connections while hidden
  async function trigger() {
    if (disposed || !session || networkOff) return;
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

  // Browsers allow about six connections per host over HTTP/1.1 (the emulator, some proxies), and every open tab holds a Firestore
  // stream. Measured: with 6 or more tabs open the one in front could not get a connection for its role write. A tab that has been
  // hidden for a few seconds lets its connections go and takes them back when it is shown again. It never lets go while the outbox has
  // something waiting to sync, so a hidden tab cannot strand a saved observation. Skipped where the pieces are not provided.
  let idle = null;
  const canRelease = Boolean(isHidden && firebase.disableNetwork && firebase.enableNetwork && timers.setTimeout);
  async function release() {
    idle = null;
    if (disposed || !isHidden()) return;
    const waiting = (await outbox.list()).some(row => row.state === "PENDING" || row.state === "SYNCING");
    if (disposed || !isHidden()) return;
    if (waiting) { idle = timers.setTimeout(release, HIDDEN_NETWORK_MS); return; }
    networkOff = true;
    Promise.resolve(firebase.disableNetwork(db)).catch(() => { networkOff = false; });
  }
  const visibility = () => {
    if (disposed) return;
    if (isHidden()) {
      if (idle === null && !networkOff) idle = timers.setTimeout(release, HIDDEN_NETWORK_MS);
      return;
    }
    if (idle !== null) { timers.clearTimeout(idle); idle = null; }
    if (networkOff) {
      networkOff = false;
      Promise.resolve(firebase.enableNetwork(db)).catch(() => {}).then(() => trigger());
    }
  };
  if (canRelease) events.add("visibilitychange", visibility);
  return {
    ...handle, db, uid, itemsError: () => itemsError, session, trigger, syncAvailable: true,
    // Stops everything this runtime started: the timer, the online listener, the session's listeners.
    dispose() {
      disposed = true;
      timers.clearInterval(timer);
      events.remove("online", online);
      if (canRelease) {
        events.remove("visibilitychange", visibility);
        if (idle !== null) timers.clearTimeout(idle);
        // Leaving the page: give the connections back now, so the next page (or a restored one) starts with room.
        Promise.resolve(firebase.disableNetwork(db)).catch(() => {});
      }
      session.dispose?.();
    },
  };
}
