// Wires the reviewer desk to the real Firebase SDK, the session and the DOM.
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import { approve, approveMessage } from "./approve.js";
import { createAutoJoin } from "./auto-join.js";
import { parseReviewLink } from "./review-link.js";
import { LIST_FAILED_MESSAGE, bootFailure, installRejectionBanner } from "./boot-errors.js";
import { mountNav } from "./nav.js";
import { startOutbox, workspaceId } from "./outbox/runtime.js";
import { bindNetwork, createReviewDesk } from "./review-desk.js";
import { renderDesk } from "./review-view.js";

const root = document.getElementById("desk");
const nav = mountNav(document, document.getElementById("app-nav"), "review", {
  roleChip: document.getElementById("role-chip"),
  switchButton: document.getElementById("switch-role"),
  onSwitchRole: role => handle?.session.join(role),
});

// One alert line above the desk for failures that are not part of the desk's own state. The desk re-renders into root only,
// so this survives every render.
const banner = Object.assign(document.createElement("p"), { className: "error" });
banner.setAttribute("role", "alert");
banner.hidden = true;
root.before(banner);
const showBanner = text => { banner.textContent = text; banner.hidden = false; };
installRejectionBanner(window, showBanner);

// Blob URLs for evidence crops live until the next render.
const blobUrls = new Set();
const urls = {
  create(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    blobUrls.add(url);
    return url;
  },
  revokeAll() {
    for (const url of blobUrls) URL.revokeObjectURL(url);
    blobUrls.clear();
  },
};

let handle;
let desk;
let autoJoin;
const handlers = {
  selectItem: id => desk.selectItem(id),
  retry: () => desk.retry(),
  approveRow: (opId, partId) => desk.approveRow(opId, partId),
  confirmStale: () => desk.confirmStale(),
  cancelStale: () => desk.cancelStale(),
  showCrop: opId => desk.showCrop(opId),
  sessionAction: action => (action === "signIn" ? handle.session.signIn() : handle.session.join(action)),
};

// The desk redraws its whole DOM on every change. While a dropdown list is open that would destroy it under the pointer, so the redraw
// waits for the list to close (the shared dropdown announces it) and then shows the newest state.
let waiting = null;
const listOpen = () => Boolean(document.querySelector?.('.dd[data-open="true"]'));
const render = state => {
  if (listOpen()) { waiting = state; return; }
  waiting = null;
  renderDesk(document, root, state, handlers, urls);
};
document.addEventListener?.("dd-close", () => { if (waiting) render(waiting); });

function syncSession() {
  if (!handle || !desk) return;
  autoJoin.step();
  nav.setRole(handle.session.state);
  handle.outbox.list().then(rows => nav.setTape(rows), () => showBanner(LIST_FAILED_MESSAGE));
  desk.sessionChanged(handle.session.state, autoJoin.view(handle.session.describe()));
}

// Leaving the page: stop the listeners and timers and give the connections back. A page restored from the back/forward cache is a
// stopped one, so it starts again from scratch (auth and the last known role are remembered, so that is quick).
window.addEventListener("pagehide", () => { autoJoin?.dispose(); desk?.dispose?.(); handle?.dispose?.(); });
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

startOutbox({ onChange: syncSession }).then(started => {
  handle = started;
  // Sign in and join as a reviewer on arrival (a technician is switched through the same session call).
  autoJoin = createAutoJoin({ session: handle.session, wanted: "reviewer", onChange: syncSession });
  const { db } = handle;
  const list = (path, onData, onError, withId) => onSnapshot(collection(db, path),
    snapshot => onData(snapshot.docs.map(entry => ({ [withId]: entry.id, ...entry.data() }))), onError);
  desk = createReviewDesk({
    wid: workspaceId,
    getUid: () => handle.uid(),
    watchItems: (onData, onError) => list(`workspaces/${workspaceId}/items`, onData, onError, "itemId"),
    watchObservations: (itemId, onData, onError) => list(`workspaces/${workspaceId}/items/${itemId}/observations`, onData, onError, "id"),
    watchDecisions: (itemId, onData, onError) => list(`workspaces/${workspaceId}/items/${itemId}/decisions`, onData, onError, "id"),
    watchParts: (version, onData, onError) => list(`workspaces/${workspaceId}/catalogVersions/${version}/parts`, onData, onError, "id"),
    loadCrop: async (itemId, opId) => {
      const snapshot = await getDoc(doc(db, `workspaces/${workspaceId}/items/${itemId}/observations/${opId}/evidence/crop`));
      return snapshot.exists() ? snapshot.data().jpeg.toUint8Array() : null;
    },
    approve: args => approve({ db, ...args }),
    approveMessage,
    onChange: render,
    preferred: parseReviewLink(location.search),
    autoSelect: true,
  });
  bindNetwork(window, desk);
  desk.setOnline(navigator.onLine);
  syncSession();
  render(desk.state);
}).catch(error => {
  const { message, retry } = bootFailure(error);
  const text = Object.assign(document.createElement("p"), { textContent: message });
  text.setAttribute("role", "alert");
  const children = [text];
  if (retry) children.push(Object.assign(document.createElement("button"), { type: "button", textContent: "Try again", onclick: () => location.reload() }));
  root.replaceChildren(...children);
});
