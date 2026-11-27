// Joins the demo without a click: sign in anonymously, then join (or switch to) the role a page needs.
// It only drives the session that session.js already provides, so every write still goes through the same calls
// and the same rules. Each step is tried once per page load; a failure leaves the manual buttons in place with the
// session's own error text. A closed demo is never retried.

const GREETING = { technician: "Joining the demo as a technician…", reviewer: "Joining the demo as a reviewer…" };

export const SLOW_MESSAGE = "Joining is taking longer than expected. Check your connection, or close other PartWitness tabs, then press a button to try again.";
export const JOIN_TIMEOUT_MS = 8000;
const PENDING = new Set(["loading", "signedOut", "signingIn", "noMembership", "joining"]);

export function createAutoJoin({ session, wanted, canAct = () => true, onChange = () => {}, timeoutMs = JOIN_TIMEOUT_MS, timers = globalThis }) {
  const tried = { signIn: false, join: false };
  let failed = false;
  let timedOut = false;
  let timer = null;

  const baseOf = state => (state?.kind === "error" ? state.base : state);

  function fail() {
    if (failed) return;
    failed = true;
    onChange();
  }

  // Never silent: if the join has not settled after timeoutMs, the page says so and offers the buttons. The timer runs only while the
  // session is pending, and ends as soon as it is not.
  const pending = () => PENDING.has((session.state?.kind === "error" ? session.state.base : session.state)?.kind);
  function watch() {
    if (failed || !pending()) {
      if (timer !== null) { timers.clearTimeout(timer); timer = null; }
      if (timedOut) { timedOut = false; onChange(); }
      return;
    }
    if (timer !== null || timedOut) return;
    timer = timers.setTimeout(() => {
      timer = null;
      if (pending() && !failed) { timedOut = true; onChange(); }
    }, timeoutMs);
  }

  // Called whenever the session changes. Does at most one thing, and never while the page says it is busy.
  function step() {
    try { act(); } finally { watch(); }
  }

  function act() {
    if (failed) return;
    const state = session.state;
    const base = baseOf(state);
    if (state.kind === "error") {
      if (tried.signIn || tried.join) fail();
      return;
    }
    if (!canAct()) return;
    if (base.kind === "signedOut") {
      if (tried.signIn) { fail(); return; } // signed out again after one attempt: let the person press the button
      tried.signIn = true;
      Promise.resolve(session.signIn()).then(() => step(), fail);
    } else if (base.kind === "noMembership") {
      if (tried.join) { fail(); return; }
      tried.join = true;
      Promise.resolve(session.join(wanted)).then(() => step(), fail);
    } else if (base.kind === "member") {
      // Decided once, at the first moment the page knows its membership. A member who already has the wanted role marks it done too:
      // otherwise another tab (or the person) switching the role later would make this page switch it back, and two pages would
      // flip the same member between technician and reviewer for as long as both stay open.
      if (tried.join) return;
      tried.join = true;
      if (base.role !== wanted && !base.demoClosed) Promise.resolve(session.join(wanted)).then(() => step(), fail);
    }
  }

  // What the page shows for the session: the same text and buttons, except that while this is still joining
  // the buttons stay away (a click would race the join), and a joined member is switched from the header chip.
  function view(described) {
    if (failed || session.state.kind === "error") return described; // an error is always shown, with its buttons
    const base = baseOf(session.state);
    if (timedOut) {
      const buttons = base?.kind === "signedOut" || base?.kind === "signingIn"
        ? [{ label: "Try the demo", action: "signIn", disabled: false }]
        : ["technician", "reviewer"].map(role => ({ label: `Join as ${role}`, action: role, disabled: false }));
      return { text: SLOW_MESSAGE, buttons };
    }
    if (base?.kind === "signedOut" || base?.kind === "signingIn" || base?.kind === "noMembership") {
      return { text: GREETING[wanted], buttons: [] };
    }
    if (base?.kind === "member") return { text: described.text, buttons: [] };
    return described;
  }

  return { step, view, get failed() { return failed; }, get timedOut() { return timedOut; }, dispose() { if (timer !== null) timers.clearTimeout(timer); timer = null; } };
}
