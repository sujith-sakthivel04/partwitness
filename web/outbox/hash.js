// Canonical JSON and payloadHash. Format: contracts/canonical-json.md.

export const HASH_EXCLUDED_KEYS = Object.freeze(["receivedAt", "actorUid", "payloadHash"]);

function compareCodePoints(a, b) {
  const left = [...a];
  const right = [...b];
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = left[i].codePointAt(0) - right[i].codePointAt(0);
    if (diff) return diff;
  }
  return left.length - right.length;
}

const MAX_DEPTH = 200;

export function canonicalJson(value, ancestors = []) {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean": return value ? "true" : "false";
    case "string": return JSON.stringify(value);
    case "number":
      if (!Number.isSafeInteger(value)) throw new TypeError("Canonical JSON allows safe integers only.");
      return String(value === 0 ? 0 : value);
    case "object": {
      if (ancestors.includes(value)) throw new TypeError("Canonical JSON cannot encode a cyclic structure.");
      if (ancestors.length >= MAX_DEPTH) throw new TypeError("Canonical JSON is nested too deeply.");
      const inner = [...ancestors, value];
      if (Array.isArray(value)) {
        const items = [];
        for (let i = 0; i < value.length; i++) {
          if (!(i in value)) throw new TypeError("Canonical JSON cannot encode a sparse array.");
          items.push(canonicalJson(value[i], inner));
        }
        return `[${items.join(",")}]`;
      }
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new TypeError("Canonical JSON allows plain objects only.");
      const parts = Object.keys(value).sort(compareCodePoints)
        .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key], inner)}`);
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`Canonical JSON cannot encode ${typeof value}.`);
  }
}

export function hashedFields(observation) {
  return Object.fromEntries(Object.entries(observation).filter(([key]) => !HASH_EXCLUDED_KEYS.includes(key)));
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function payloadHash(observation) {
  return sha256Hex(canonicalJson(hashedFields(observation)));
}
