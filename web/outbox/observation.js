import prompt from "../../contracts/prompt-v1.json" with { type: "json" };
import { payloadHash } from "./hash.js";

export const promptVersion = `v${prompt.version}`;
const LIMITS = { manufacturer: 60, partNumber: 40, revision: 12 };
const MATCH_RESULTS = ["UNIQUE", "NEEDS_REVIEW", "AMBIGUOUS", "NONE"];
const ENGINES = ["barcode", "on_device", "in_cloud", "manual"];

const MODEL_IDS = { on_device: "gemini-nano", manual: "manual" };

export function modelIdFor(engine, env = import.meta.env) {
  if (engine === "in_cloud") return env?.VITE_CLOUD_MODEL?.trim().slice(0, 60) || "cloud";
  return MODEL_IDS[engine];
}

// An observation was recorded against item revision `baseRevision`. If the item has moved on,
// it is stale: still valid history, but a reviewer should know it predates the current revision.
export function isStale(observation, item) {
  return observation.baseRevision < item.revision;
}

// Builds the outbox row for a confirmed observation. The item revision and catalog version come
// from the cache at this moment, so the server can later tell what the technician saw.
export async function buildObservation({
  item, actorUid, wid, fields, tokenRefs, matchResult, engine, modelId, opId = crypto.randomUUID(),
}) {
  if (!item) throw new Error("Choose an item first.");
  for (const [name, max] of Object.entries(LIMITS)) {
    if (typeof fields[name] !== "string" || fields[name].length > max) throw new RangeError(`${name} must be text of at most ${max} characters.`);
  }
  if (!Array.isArray(tokenRefs) || tokenRefs.length > 80 || !tokenRefs.every(Number.isSafeInteger)) {
    throw new RangeError("tokenRefs must be at most 80 integers.");
  }
  if (!MATCH_RESULTS.includes(matchResult)) throw new RangeError("Unknown match result.");
  if (!ENGINES.includes(engine)) throw new RangeError("Unknown engine.");
  if (typeof modelId !== "string" || !modelId || modelId.length > 60) throw new RangeError("modelId must be 1 to 60 characters.");

  const observation = {
    opId, actorUid,
    baseRevision: item.revision,
    catalogVersion: item.catalogVersion,
    manufacturer: fields.manufacturer,
    partNumber: fields.partNumber,
    revision: fields.revision,
    tokenRefs: [...tokenRefs],
    matchResult, engine, promptVersion, modelId,
  };
  return { opId, wid, itemId: item.itemId, observation, payloadHash: await payloadHash(observation) };
}
