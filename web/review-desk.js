// The reviewer desk's controller. No DOM and no Firebase: the page injects the listeners, the
// crop loader and approve(), so every rule below runs against fakes in tests.
//   state          what the page should show (a fresh object each time)
//   sessionChanged told by the page whenever the demo session changes
//   selectItem / retry / approveRow / confirmStale / cancelStale / showCrop / setOnline
// Listeners exist only while the session is an active reviewer, and only for the selected
// item's observations, decisions and catalog-version parts (Spark read quota).
import { buildReviewModel } from "./review-model.js";
import { describeListenerError } from "./session.js";

export { describeListenerError };

export const DESK_TEXT = Object.freeze({
  loading: "Checking sign-in…",
  technician: "Switch to reviewer to review observations.",
  noItems: "No items yet.",
  chooseItem: "Choose an item to review.",
  noObservations: "No observations yet. Save one on the Capture page.",
  loadingItem: "Loading observations…",
  offlineBanner: "You are offline. Approving needs a connection.",
  notReviewer: "Only reviewers can approve.",
  offline: "Approving needs a connection",
  busy: "Approving…",
  approved: "Already approved.",
  noCrop: "No crop shared.",
});

// Where the session leaves the desk: reviewer (listeners on), or a reason to show instead.
export function accessFor(sessionState) {
  const base = sessionState?.kind === "error" ? sessionState.base : sessionState;
  if (base?.kind === "member") return base.role === "reviewer" ? "reviewer" : "technician";
  return base?.kind ?? "loading";
}

// Keeps the desk's online flag in step with the browser. Returns a function that stops listening.
export function bindNetwork(target, desk) {
  const online = () => desk.setOnline(true);
  const offline = () => desk.setOnline(false);
  target.addEventListener("online", online);
  target.addEventListener("offline", offline);
  return () => { target.removeEventListener("online", online); target.removeEventListener("offline", offline); };
}

export function createReviewDesk({
  wid, getUid = () => null,
  watchItems, watchObservations, watchDecisions, watchParts, // (…, onData(list), onError(error)) => unsubscribe
  loadCrop,                                                  // (itemId, opId) => Promise<Uint8Array | null>
  approve, approveMessage,
  isOnline = () => globalThis.navigator?.onLine !== false,
  onChange = () => {},
  preferred = null,     // { itemId, opId } from the "Open in Review" link; ignored when the item is not in the list
  autoSelect = false,   // with no usable link: choose the first item that has observations (the review page turns this on)
}) {
  let session = { state: { kind: "loading" }, view: { text: DESK_TEXT.loading, buttons: [] } };
  let access = "loading";
  let online = isOnline();
  let items = [];
  let itemsLoaded = false;
  let selectedId = null;
  let observations = [];
  let decisions = [];
  let parts = [];
  let loaded = { observations: false, decisions: false, parts: false };
  let error = null;
  const results = new Map();   // opId -> { kind: "approved" | "error", message, decisionId? }
  const crops = new Map();     // opId -> { status: "loading" | "none" | "shown" | "error", bytes? }
  const busy = new Set();
  let confirming = null;       // { opId, partId } waiting for the stale confirmation
  let stopItems = null;
  let stopItem = [];           // unsubscribe functions for the selected item
  let stopParts = null;
  let partsVersion = null;
  let itemsGen = 0;            // bumped when the items listener restarts, so a late callback is ignored
  let itemGen = 0;             // same, for the selected item's listeners
  let lastJson = "";
  let autoPicked = false;
  let stopProbe = null;        // the listener that is looking for the first item with observations

  const liveItem = () => items.find(entry => entry.itemId === selectedId) ?? null;

  function fail(source, caught) {
    error = { source, message: describeListenerError(caught) };
    changed();
  }

  function startPartsFor(version, gen) {
    if (typeof version !== "string") {
      if (itemsLoaded && !loaded.parts) { loaded.parts = true; } // an item without a catalog has no parts
      return;
    }
    if (version === partsVersion) return;
    if (stopParts) stopParts();
    partsVersion = version;
    parts = [];
    loaded.parts = false;
    stopParts = watchParts(version, list => {
      if (gen !== itemGen) return;
      parts = list;
      loaded.parts = true;
      changed();
    }, caught => { if (gen === itemGen) fail("parts", caught); });
  }

  function stopSelected() {
    itemGen++;
    for (const stop of stopItem) stop();
    stopItem = [];
    if (stopParts) stopParts();
    stopParts = null;
    partsVersion = null;
    observations = [];
    decisions = [];
    parts = [];
    loaded = { observations: false, decisions: false, parts: false };
  }

  function stopAll() {
    itemsGen++;
    if (stopProbe) stopProbe();
    stopProbe = null;
    if (stopItems) stopItems();
    stopItems = null;
    stopSelected();
    itemsLoaded = false;
  }

  function startSelected() {
    stopSelected();
    if (!selectedId) return;
    const gen = itemGen;
    const id = selectedId;
    stopItem = [
      watchObservations(id, list => { if (gen === itemGen && id === selectedId) { observations = list; loaded.observations = true; changed(); } },
        caught => { if (gen === itemGen) fail("observations", caught); }),
      watchDecisions(id, list => { if (gen === itemGen && id === selectedId) { decisions = list; loaded.decisions = true; changed(); } },
        caught => { if (gen === itemGen) fail("decisions", caught); }),
    ];
    startPartsFor(liveItem()?.catalogVersion, gen);
  }

  function startAll() {
    const gen = itemsGen;
    stopItems = watchItems(list => {
      if (gen !== itemsGen) return;
      items = list.slice().sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
      itemsLoaded = true;
      // The item's catalog version can change under us; the parts listener follows it.
      if (selectedId && stopItem.length) startPartsFor(liveItem()?.catalogVersion, itemGen);
      autoPick();
      changed();
    }, caught => { if (gen === itemsGen) fail("items", caught); });
    if (selectedId) startSelected();
  }

  function select(id) {
    const next = id || null;
    if (next === selectedId) return;
    selectedId = next;
    confirming = null;
    error = null;
    startSelected(); // only the item's listeners restart; the items listener keeps running
    changed();
  }

  // Once, when the item list first arrives: the item named by the "Open in Review" link, if it is in the list and visible to this reviewer;
  // otherwise (when asked to) the first item that has any observation, looked at one after another so a quiet item never hides a busy one.
  // Nothing found, or no listener answers: the empty placeholder and the normal picker, as before.
  function autoPick() {
    if (autoPicked || selectedId || !items.length || !(preferred?.itemId || autoSelect)) return;
    autoPicked = true;
    if (preferred?.itemId && items.some(entry => entry.itemId === preferred.itemId)) { select(preferred.itemId); return; }
    if (!autoSelect) return;
    const gen = itemsGen;
    const ids = items.map(entry => entry.itemId);
    let index = 0;
    const probe = () => {
      if (gen !== itemsGen || selectedId || index >= ids.length) return;
      const id = ids[index++];
      let stop = null;
      let ended = false;
      const finish = found => {
        if (ended) return;
        ended = true;
        if (stop) stop(); else queueMicrotask(() => stop?.());
        if (stopProbe === stop) stopProbe = null;
        if (gen !== itemsGen || selectedId) return;
        if (found) select(id); else probe();
      };
      stop = watchObservations(id, list => finish(Array.isArray(list) && list.length > 0), () => finish(false));
      stopProbe = stop;
    };
    probe();
  }

  function rowsNow() {
    const uid = getUid();
    const item = liveItem();
    return buildReviewModel({ item, observations, decisions, parts, uid }).map(row => {
      const result = results.get(row.opId) ?? null;
      let disabledReason = null;
      if (access !== "reviewer") disabledReason = DESK_TEXT.notReviewer;
      else if (result?.kind === "approved") disabledReason = DESK_TEXT.approved;
      else if (busy.has(row.opId)) disabledReason = DESK_TEXT.busy;
      else if (!row.canApprove) disabledReason = row.reason;
      else if (!online) disabledReason = DESK_TEXT.offline;
      return {
        ...row,
        busy: busy.has(row.opId),
        result,
        confirming: confirming?.opId === row.opId ? confirming : null,
        crop: crops.get(row.opId) ?? null,
        canAct: disabledReason === null,
        disabledReason,
      };
    });
  }

  function view() {
    const item = liveItem();
    let message = null;
    if (access === "loading") message = DESK_TEXT.loading;
    else if (access === "technician") message = DESK_TEXT.technician;
    else if (access !== "reviewer") message = session.view.text;
    else if (error) message = error.message;
    else if (!itemsLoaded) message = DESK_TEXT.loadingItem;
    else if (!items.length) message = DESK_TEXT.noItems;
    else if (!selectedId) message = DESK_TEXT.chooseItem;
    else if (!item) message = "Item not found.";
    else if (!(loaded.observations && loaded.decisions && loaded.parts)) message = DESK_TEXT.loadingItem;
    const rows = access === "reviewer" && selectedId && item && !error ? rowsNow() : [];
    if (!message && !rows.length) message = DESK_TEXT.noObservations;
    return {
      access,
      uid: getUid(),
      session: session.view,
      message,
      error,                       // { source, message } when a listener failed: the page shows Retry
      offline: !online,
      offlineBanner: online ? null : DESK_TEXT.offlineBanner,
      items: access === "reviewer" ? items : [],
      selectedId,
      focusOpId: preferred?.opId && selectedId && selectedId === preferred.itemId ? preferred.opId : null,
      item,
      rows,
      parts: access === "reviewer" ? parts : [],
      showRows: access === "reviewer" && rows.length > 0,
    };
  }

  function changed() {
    const next = view();
    const json = JSON.stringify(next, (key, value) => (key === "bytes" ? undefined : value));
    if (json === lastJson) return;
    lastJson = json;
    onChange(next);
  }

  return {
    get state() { return view(); },

    // Called with the session's state and describe() output whenever either changes.
    sessionChanged(state, sessionView) {
      session = { state, view: sessionView };
      const next = accessFor(state);
      if (next !== access) {
        const wasReviewer = access === "reviewer";
        access = next;
        if (wasReviewer) { stopAll(); error = null; confirming = null; }
        if (access === "reviewer") { error = null; startAll(); }
      }
      changed();
    },

    selectItem(id) {
      if (access !== "reviewer") return;
      select(id);
    },

    // After a listener error: clear it and start everything again.
    retry() {
      if (access !== "reviewer") return;
      error = null;
      stopAll();
      startAll();
      changed();
    },

    setOnline(value) {
      online = Boolean(value);
      changed();
    },

    async approveRow(opId, partId) {
      const row = rowsNow().find(entry => entry.opId === opId);
      if (!row || !row.canAct) return null;
      if (row.stale && !(confirming?.opId === opId && confirming.partId === partId)) {
        confirming = { opId, partId }; // a stale observation needs a second, explicit step
        changed();
        return null;
      }
      return run(opId, partId, row.stale);
    },

    // The second step for a stale observation.
    async confirmStale() {
      if (!confirming) return null;
      const { opId, partId } = confirming;
      const row = rowsNow().find(entry => entry.opId === opId);
      if (!row || !row.canAct) { confirming = null; changed(); return null; }
      return run(opId, partId, true);
    },

    cancelStale() {
      confirming = null;
      changed();
    },

    async showCrop(opId) {
      if (access !== "reviewer" || !selectedId || crops.get(opId)?.status === "loading") return;
      crops.set(opId, { status: "loading" });
      changed();
      try {
        const bytes = await loadCrop(selectedId, opId);
        crops.set(opId, bytes ? { status: "shown", bytes } : { status: "none" });
      } catch (caught) {
        crops.set(opId, { status: "error", message: describeListenerError(caught) });
      }
      changed();
    },

    dispose() {
      stopAll();
    },
  };

  async function run(opId, partId, confirmStale) {
    const item = liveItem();
    if (busy.has(opId) || !item) return null;
    busy.add(opId);
    confirming = null;
    results.delete(opId);
    changed();
    try {
      // expectedItemRevision is the live revision at the moment of the click.
      const outcome = await approve({
        uid: getUid(), wid, itemId: selectedId, opId, decidedPartId: partId,
        expectedItemRevision: item.revision, confirmStale,
      });
      results.set(opId, { kind: "approved", message: approveMessage(outcome), decisionId: outcome.decisionId });
      return outcome;
    } catch (caught) {
      results.set(opId, { kind: "error", message: approveMessage(caught), reason: caught?.reason ?? caught?.code ?? null });
      return null;
    } finally {
      busy.delete(opId);
      changed();
    }
  }
}
