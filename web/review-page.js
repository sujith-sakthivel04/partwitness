// Wires the reviewer desk to the real Firebase SDK, the session and the DOM.
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import { approve, approveMessage } from "./approve.js";
import { mountNav } from "./nav.js";
import { startOutbox, workspaceId } from "./outbox/runtime.js";
import { createReviewDesk } from "./review-desk.js";
import { renderDesk } from "./review-view.js";

const root = document.getElementById("desk");
const nav = mountNav(document, document.getElementById("app-nav"), "review");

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
const handlers = {
  selectItem: id => desk.selectItem(id),
  retry: () => desk.retry(),
  approveRow: (opId, partId) => desk.approveRow(opId, partId),
  confirmStale: () => desk.confirmStale(),
  cancelStale: () => desk.cancelStale(),
  showCrop: opId => desk.showCrop(opId),
  sessionAction: action => (action === "signIn" ? handle.session.signIn() : handle.session.join(action)),
};

const render = state => renderDesk(document, root, state, handlers, urls);

function syncSession() {
  if (!handle || !desk) return;
  nav.setRole(handle.session.state);
  desk.sessionChanged(handle.session.state, handle.session.describe());
}

startOutbox({ onChange: syncSession }).then(started => {
  handle = started;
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
  });
  addEventListener("online", () => desk.setOnline(true));
  addEventListener("offline", () => desk.setOnline(false));
  desk.setOnline(navigator.onLine);
  syncSession();
  render(desk.state);
}).catch(() => {
  root.replaceChildren(Object.assign(document.createElement("p"), {
    textContent: "This browser cannot open local storage, so the reviewer desk cannot start.",
  }));
});
