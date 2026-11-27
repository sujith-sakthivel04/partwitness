// Demo session: anonymous sign-in, membership by direct Firestore writes (the rules decide), and the
// member-doc and items listeners that depend on it. Firebase functions are injected, so
// everything here runs against fakes in tests. runtime.js wires in the real SDK.

export const ROLES = Object.freeze(["technician", "reviewer"]);

export const MESSAGES = Object.freeze({
  joinDenied: "Could not join the demo.",
  closed: "The demo is closed.",
  quota: "The free daily limit was reached. Try again tomorrow.",
  joinOffline: "Joining needs a connection. Saved observations stay on this device.",
  notEnabled: "Demo sign-in is not enabled for this project.",
  signInOffline: "Signing in needs a connection.",
});

export function describeError(error, { online = true, appCheckMessage, isAppCheckRejection = () => false } = {}) {
  const code = error?.code;
  if (code === "resource-exhausted") return MESSAGES.quota; // never retried, never clears local data
  if (isAppCheckRejection(error)) return appCheckMessage;
  if (code === "permission-denied") return MESSAGES.joinDenied;
  if (code === "auth/operation-not-allowed") return MESSAGES.notEnabled;
  if (code === "auth/network-request-failed") return MESSAGES.signInOffline;
  if (code === "unavailable" || code === "deadline-exceeded" || online === false) {
    return MESSAGES.joinOffline;
  }
  return `Could not join: ${typeof code === "string" ? code : "unknown"}`;
}

// A listener (items, observations, decisions, parts, crops) failed. Always a sentence. Codes only.
export function describeListenerError(error) {
  const code = error?.code;
  if (code === "resource-exhausted") return MESSAGES.quota;
  if (code === "permission-denied") return "You no longer have access to this data.";
  if (code === "unavailable" || code === "deadline-exceeded") return "Lost the connection while loading. Retry when you are back online.";
  return `Could not load: ${typeof code === "string" ? code : "unknown"}`;
}

// What the panel shows for a state: text, buttons (action is "signIn" or a role to join) and the note.
export function describeState(state, wid) {
  const base = state.kind === "error" ? state.base : state;
  const other = base.role === "reviewer" ? "technician" : "reviewer";
  const joinButtons = disabled => ROLES.map(role => ({ label: `Join as ${role}`, action: role, disabled }));
  let text;
  let buttons = [];
  switch (base.kind) {
    case "loading": text = "Checking sign-in…"; break;
    case "signedOut": text = "Not signed in."; buttons = [{ label: "Try the demo", action: "signIn", disabled: false }]; break;
    case "signingIn": text = "Signing in…"; buttons = [{ label: "Try the demo", action: "signIn", disabled: true }]; break;
    case "noMembership": text = "Signed in. Choose a role to join the demo workspace."; buttons = joinButtons(false); break;
    case "joining":
      text = "Joining…";
      buttons = base.role
        ? [{ label: `Switch to ${other}`, action: other, disabled: true }]
        : joinButtons(true);
      break;
    case "member":
      text = `Demo session: ${base.role}, workspace ${wid}`;
      // A closed demo denies role switches too, so the button is not offered.
      buttons = base.demoClosed ? [] : [{ label: `Switch to ${other}`, action: other, disabled: false }];
      break;
    case "closed": text = MESSAGES.closed; break;
    case "inactive": text = "Access removed for this session."; break;
    default: throw new TypeError("Unknown session state.");
  }
  if (state.kind === "error") text = state.message;
  return { text, buttons };
}

export function createSession({
  wid,
  signIn,                 // () => Promise, signs in anonymously
  onAuthStateChanged,     // (callback(user | null)) => unsubscribe
  watchMember,            // (uid, onSnapshot({ exists, data, fromCache }), onError) => unsubscribe
  watchDemo,              // (onSnapshot({ exists, data, fromCache }), onError) => unsubscribe; config/demo
  watchItems,             // () => unsubscribe; called only while a member
  createMember,           // (role) => Promise; setDoc of the member doc (first join)
  switchRole,             // (role) => Promise; updateDoc of { role } (already a member)
  trigger = () => {},
  isOnline = () => globalThis.navigator?.onLine !== false,
  now = () => Date.now(),
  isAppCheckRejection = () => false,
  appCheckMessage = "",
  hints = { read: () => undefined, write: () => {} },
  onChange = () => {},
}) {
  let phase = "loading";
  let uid = null;
  let demoOpen; // undefined: not known yet. true or false once config/demo has been read
  let member; // undefined: not known yet. null: no member doc. object: { active, role }
  let busy = null;
  let busySince = 0;
  let error = null;
  let expectRole = null; // set after a successful join, until the member doc shows that role
  let stopMember = () => {};
  let stopDemo = () => {};
  let stopItems = null;
  let wasMember = false;
  let lastJson = "";

  const fail = caught => describeError(caught, { online: isOnline(), appCheckMessage, isAppCheckRejection });

  function underlying() {
    if (phase === "loading") return { kind: "loading" };
    if (phase === "signedOut") return { kind: busy === "signingIn" ? "signingIn" : "signedOut" };
    if (member === undefined) return { kind: "loading" };
    if (busy === "joining" || (expectRole && member?.role !== expectRole)) return { kind: "joining", role: member?.role };
    if (member === null) {
      if (demoOpen === undefined) return { kind: "loading" }; // read config/demo before offering the buttons
      return { kind: demoOpen ? "noMembership" : "closed" };
    }
    return member.active
      ? { kind: "member", role: member.role, ...(demoOpen === false && { demoClosed: true }) }
      : { kind: "inactive", role: member.role };
  }

  function state() {
    const base = underlying();
    return error && !busy ? { kind: "error", message: error, base } : base;
  }

  function refresh() {
    const base = underlying();
    const isMember = base.kind === "member";
    if (isMember && !stopItems) stopItems = watchItems();
    if (!isMember && stopItems) { stopItems(); stopItems = null; }
    if (isMember && !wasMember) trigger();
    wasMember = isMember;
    const next = state();
    const json = JSON.stringify(next);
    if (json !== lastJson) {
      lastJson = json;
      onChange(next);
    }
  }

  function teardown() {
    stopMember();
    stopMember = () => {};
    stopDemo();
    stopDemo = () => {};
    demoOpen = undefined;
    if (stopItems) { stopItems(); stopItems = null; }
    wasMember = false;
  }

  const stopAuth = onAuthStateChanged(user => {
    if (!user) {
      teardown();
      uid = null;
      member = undefined;
      phase = "signedOut";
      refresh();
      return;
    }
    if (user.uid !== uid) {
      teardown();
      expectRole = null;
      const own = user.uid;
      uid = own;
      member = hints.read(own) ?? undefined;
      stopDemo = watchDemo(({ exists, data, fromCache }) => {
        if (uid !== own) return;
        if (!exists && fromCache) return; // offline cache says nothing about the switch
        demoOpen = exists && data?.joinOpen === true; // a missing doc means closed
        refresh();
      }, caught => {
        if (uid !== own) return;
        error = fail(caught);
        refresh();
      });
      stopMember = watchMember(own, ({ exists, data, fromCache }) => {
        if (uid !== own) return;
        if (!exists) {
          if (fromCache) return; // offline: the cache knows nothing, which proves nothing
          member = null;
        } else {
          member = { active: data?.active === true, role: data?.role };
          hints.write(own, member);
          if (member.role === expectRole) expectRole = null;
        }
        refresh();
      }, caught => {
        if (uid !== own) return;
        error = fail(caught);
        refresh();
      });
    }
    phase = "signedIn";
    refresh();
  });

  // A join or sign-in whose write has been pending this long is treated as stuck: the person may start it again (the old write, if it
  // ever lands, is the same idempotent write).
  const STUCK_MS = 8000;
  const stuck = () => busy !== null && now() - busySince > STUCK_MS;

  let runs = 0;
  async function run(kind, work) {
    const mine = ++runs;
    busy = kind;
    busySince = now();
    error = null;
    refresh();
    try {
      await work();
    } catch (caught) {
      if (mine === runs) error = fail(caught); // a stuck run that ends late must not overwrite a newer one
    } finally {
      if (mine === runs) busy = null;
      refresh();
    }
  }

  return {
    get state() { return state(); },
    describe: () => describeState(state(), wid),
    async signIn() {
      if ((busy && !stuck()) || phase !== "signedOut") return;
      await run("signingIn", signIn);
    },
    async join(role) {
      if ((busy && !stuck()) || phase !== "signedIn" || !ROLES.includes(role)) return;
      if (!isOnline()) {
        error = MESSAGES.joinOffline;
        refresh();
        return;
      }
      expectRole = null;
      await run("joining", async () => {
        // A role switch is an update of the existing doc. Everything else is a create.
        if (member?.active) await switchRole(role);
        else await createMember(role);
        expectRole = role;
      });
      if (error) expectRole = null;
    },
    dispose() {
      stopAuth();
      teardown();
    },
  };
}
