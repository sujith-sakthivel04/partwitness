// Chip text comes from outbox state only. Never from Firestore pending-write metadata.
export function chipText(row) {
  switch (row.state) {
    case "PENDING": return "Saved on this device";
    case "SYNCING": return "Syncing...";
    case "SYNCED": return "Synced";
    case "REJECTED": return `Not synced: ${row.reason}. Kept on this device.`;
    default: throw new TypeError("Unknown outbox state.");
  }
}

// The JSON a technician can keep when a row is rejected. The crop is not included.
export function exportJson(row) {
  const { opId, wid, itemId, observation, payloadHash, state, reason, createdAt } = row;
  return JSON.stringify({ opId, wid, itemId, observation, payloadHash, state, reason, createdAt }, null, 2);
}
