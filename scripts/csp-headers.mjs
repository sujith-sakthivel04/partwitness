// The hosting headers in firebase.json, read the way both the CSP check and the static server need them. The policy is sent as
// Content-Security-Policy-Report-Only for the first hosted deploy and as Content-Security-Policy once it is enforcing; the directive string
// is the same either way. For testing the policy is always served as ENFORCING, so a violation blocks and shows up exactly as it would after
// the switch.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CSP_KEYS = ["Content-Security-Policy", "Content-Security-Policy-Report-Only"];
const FIREBASE_JSON = fileURLToPath(new URL("../firebase.json", import.meta.url));

export const hostingRules = () => JSON.parse(readFileSync(FIREBASE_JSON, "utf8")).hosting.headers;

// Every CSP header in the rules for "**": { key, value }.
export function cspHeaders(rules = hostingRules()) {
  return rules.filter(rule => rule.source === "**").flatMap(rule => rule.headers).filter(header => CSP_KEYS.includes(header.key));
}

// The one policy string. Throws unless exactly one CSP header is present (never both modes at once, never none).
export function cspPolicy(rules = hostingRules()) {
  const found = cspHeaders(rules);
  if (found.length !== 1) throw new Error(`firebase.json must send exactly one Content-Security-Policy header, found ${found.length}.`);
  return found[0].value;
}

// The headers for a path with the policy served as enforcing, `extraConnect` added to connect-src (test only), and an optional piece of the
// policy removed (a negative control).
export function testHeaders(path, { extraConnect = "", strip = "", rules = hostingRules() } = {}) {
  const out = {};
  for (const rule of rules) {
    if (rule.source === "**" || (rule.source.endsWith("/**") && path.startsWith(rule.source.slice(0, -2)))) {
      for (const { key, value } of rule.headers) {
        if (CSP_KEYS.includes(key)) {
          let policy = value;
          if (extraConnect) policy = policy.replace("connect-src 'self'", `connect-src 'self' ${extraConnect}`);
          if (strip) policy = policy.replace(strip, "");
          out["Content-Security-Policy"] = policy;
        } else {
          out[key] = value;
        }
      }
    }
  }
  return out;
}
