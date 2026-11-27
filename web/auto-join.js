// Joins the demo without a click: sign in anonymously, then join (or switch to) the role a page needs.
// It only drives the session that session.js already provides, so every write still goes through the same calls
// and the same rules. Each step is tried once per page load; a failure leaves the manual buttons in place with the
// session's own error text. A closed demo is never retried.

const GREETING = { technician: "Joining the demo as a technician…", reviewer: "Joining the demo as a reviewer…" };

export function createAutoJoin({ session, wanted, canAct = () => true, onChange = () => {} }) {
  const tried = { signIn: false, join: false };
  let failed = false;

  const baseOf = state => (state?.kind === "error" ? state.base : state);

  function fail() {
    if (failed) return;
    failed = true;
    onChange();
  }

  // Called whenever the session changes. Does at most one thing, and never while the page says it is busy.
  function step() {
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
    } else if (base.kind === "member" && base.role !== wanted && !base.demoClosed) {
      if (tried.join) return; // the person switched the role themselves afterwards: leave it
      tried.join = true;
      Promise.resolve(session.join(wanted)).then(() => step(), fail);
    }
  }

  // What the page shows for the session: the same text and buttons, except that while this is still joining
  // the buttons stay away (a click would race the join), and a joined member is switched from the header chip.
  function view(described) {
    if (failed || session.state.kind === "error") return described; // an error is always shown, with its buttons
    const base = baseOf(session.state);
    if (base?.kind === "signedOut" || base?.kind === "signingIn" || base?.kind === "noMembership") {
      return { text: GREETING[wanted], buttons: [] };
    }
    if (base?.kind === "member") return { text: described.text, buttons: [] };
    return described;
  }

  return { step, view, get failed() { return failed; } };
}
