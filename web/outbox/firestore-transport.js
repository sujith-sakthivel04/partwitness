import { Bytes, doc, getDocFromServer, serverTimestamp, writeBatch } from "firebase/firestore";

// Firestore transport for the sync worker. `db` is any modular Firestore instance
// (the app's, or a rules-unit-testing context in tests).
export function createFirestoreTransport(db) {
  const observationRef = ({ wid, itemId, opId }) => doc(db, `workspaces/${wid}/items/${itemId}/observations/${opId}`);
  return {
    async getObservation(row) {
      const snapshot = await getDocFromServer(observationRef(row));
      return snapshot.exists() ? { exists: true, payloadHash: snapshot.data().payloadHash } : { exists: false };
    },

    // Observation and crop go in one batch, so a rejected crop leaves no orphan observation.
    commit(row) {
      const batch = writeBatch(db);
      batch.set(observationRef(row), { ...row.observation, payloadHash: row.payloadHash, receivedAt: serverTimestamp() });
      if (row.cropBytes) {
        batch.set(doc(db, `workspaces/${row.wid}/items/${row.itemId}/observations/${row.opId}/evidence/crop`), {
          jpeg: Bytes.fromUint8Array(row.cropBytes),
          actorUid: row.observation.actorUid,
          redacted: true,
        });
      }
      return batch.commit();
    },
  };
}
