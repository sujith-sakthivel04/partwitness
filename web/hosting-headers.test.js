import assert from "node:assert/strict";
import test from "node:test";
import { CSP_KEYS, cspHeaders, cspPolicy, hostingRules, testHeaders } from "../scripts/csp-headers.mjs";

const rules = hostingRules();
const everywhere = rules.find(rule => rule.source === "**").headers;
const header = key => everywhere.find(entry => entry.key === key)?.value;

test("for the first hosted deploy the policy is sent as Report-Only, once, and every other header stays", () => {
  assert.deepEqual(cspHeaders(rules).map(entry => entry.key), ["Content-Security-Policy-Report-Only"], "exactly one CSP header, in report-only mode");
  assert.equal(header("Content-Security-Policy"), undefined, "not both modes at once");
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(header("X-Frame-Options"), "DENY", "framing stays blocked while the CSP only reports");
  assert.match(header("Permissions-Policy"), /camera=\(\)/);
});

test("the directives are the strict set: nothing inline or eval-like, no wildcard hosts, framing closed", () => {
  const policy = cspPolicy(rules);
  for (const required of ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "style-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"]) {
    assert.ok(policy.includes(required), required);
  }
  assert.doesNotMatch(policy, /'unsafe-inline'|'unsafe-eval'| \* |https:\/\/\*|http:/, "no inline, eval, wildcard or plain-http source");
  assert.match(policy, /connect-src [^;]*firebasevertexai\.googleapis\.com/);
});

test("the check and the static server test the same string, served as enforcing, whichever name firebase.json uses", () => {
  const served = testHeaders("/index.html");
  assert.equal(served["Content-Security-Policy"], cspPolicy(rules), "the very same directive string");
  assert.equal(served["Content-Security-Policy-Report-Only"], undefined);
  assert.equal(served["X-Frame-Options"], "DENY");
  // after the switch to enforcing (the key renamed) the same helper still finds and serves it
  const enforcing = JSON.parse(JSON.stringify(rules));
  enforcing.find(rule => rule.source === "**").headers.find(entry => CSP_KEYS.includes(entry.key)).key = "Content-Security-Policy";
  assert.equal(cspPolicy(enforcing), cspPolicy(rules));
  assert.equal(testHeaders("/x", { rules: enforcing })["Content-Security-Policy"], cspPolicy(rules));
});

test("the test-only additions change connect-src only, and a stripped piece is really gone (the negative control)", () => {
  const base = testHeaders("/")["Content-Security-Policy"];
  const withEmulators = testHeaders("/", { extraConnect: "http://127.0.0.1:8080" })["Content-Security-Policy"];
  assert.equal(withEmulators.replace(" http://127.0.0.1:8080", ""), base);
  assert.ok(!testHeaders("/", { strip: "'wasm-unsafe-eval'" })["Content-Security-Policy"].includes("wasm-unsafe-eval"));
});

test("it refuses an ambiguous file: no CSP header, or both modes", () => {
  const none = rules.map(rule => ({ ...rule, headers: rule.headers.filter(entry => !CSP_KEYS.includes(entry.key)) }));
  assert.throws(() => cspPolicy(none), /exactly one/);
  const both = JSON.parse(JSON.stringify(rules));
  both.find(rule => rule.source === "**").headers.push({ key: "Content-Security-Policy", value: "default-src 'none'" });
  assert.throws(() => cspPolicy(both), /exactly one/);
});

test("hashed assets stay cacheable for a year", () => {
  const assets = rules.find(rule => rule.source === "/assets/**");
  assert.match(assets.headers[0].value, /max-age=31536000, immutable/);
});
