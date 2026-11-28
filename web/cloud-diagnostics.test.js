import assert from "node:assert/strict";
import test from "node:test";
import { observeFetch, sanitizeMessage, summarizeError, summarizeErrorBody } from "./cloud-diagnostics.js";

const flush = () => new Promise(setImmediate);
const TOKEN = "A".repeat(48);
const KEY = "AIza" + "B".repeat(35);

test("messages lose anything key- or token-shaped and are cut to one short line", () => {
  const out = sanitizeMessage(`bad key ${KEY} and token ${TOKEN}\n  second line`, 60);
  assert.doesNotMatch(out, /AIza|AAAA/);
  assert.match(out, /\[redacted\]/);
  assert.ok(out.length <= 60);
  assert.equal(out.includes("\n"), false);
});

test("an error body from Google is reduced to code, status, reasons and a sanitized message", () => {
  const body = JSON.stringify({ error: { code: 500, status: "INTERNAL", message: `An internal error. ${TOKEN}`, details: [{ reason: "BACKEND_ERROR", other: "x" }, { nope: 1 }] } });
  const out = summarizeErrorBody(body);
  assert.deepEqual([out.errorCode, out.errorStatus, out.reasons], ["500", "INTERNAL", ["BACKEND_ERROR"]]);
  assert.doesNotMatch(out.errorMessage, /AAAA/);
  assert.deepEqual(summarizeErrorBody("<html>"), { body: "not JSON" });
  assert.deepEqual(summarizeErrorBody("{}"), { body: "no error object" });
});

test("an SDK error is kept as name, code, HTTP status, reason names and a sanitized message", () => {
  const error = Object.assign(new Error(`Error fetching: [403 ] ${KEY}`), { name: "FirebaseError", code: "ai/fetch-error", customErrorData: { status: 403, errorDetails: [{ reason: "API_KEY_INVALID" }] } });
  const out = summarizeError(error);
  assert.deepEqual([out.name, out.code, out.httpStatus, out.reasons], ["FirebaseError", "ai/fetch-error", 403, ["API_KEY_INVALID"]]);
  assert.doesNotMatch(out.message, /AIza/);
  assert.equal(summarizeError(undefined), undefined);
});

function harness(respond) {
  const calls = [];
  const target = { fetch: function realFetch(input, init) { calls.push({ input, init }); return respond(input, init); } };
  const records = [];
  let clock = 0;
  observeFetch((event, detail) => records.push([event, detail]), { target, now: () => (clock += 25) });
  return { target, calls, records };
}
const okResponse = status => ({ ok: status < 400, status, clone() { return this; }, text: async () => JSON.stringify({ error: { code: status, status: "INTERNAL", message: "boom" } }) });

test("only the two Google hosts are recorded, and the original promise is what the caller gets", async () => {
  const promise = Promise.resolve(okResponse(200));
  const { target, records } = harness(() => promise);
  assert.equal(target.fetch("https://example.com/x"), promise);
  assert.equal(target.fetch("https://firestore.googleapis.com/x"), promise);
  await flush();
  assert.deepEqual(records, []);
  assert.equal(target.fetch("https://firebasevertexai.googleapis.com/v1beta/projects/p/models/m:go"), promise, "unchanged promise");
  await flush();
  assert.equal(records.length, 1);
  assert.equal(records[0][0], "cloud request http");
  assert.equal(records[0][1].status, 200);
});

test("a failed cloud call records its status, the server's error and whether the App Check header was present, never its value", async () => {
  const { target, records, calls } = harness(() => Promise.resolve(okResponse(500)));
  const headers = new Headers({ "X-Firebase-AppCheck": "SECRET-VALUE", "x-goog-api-key": "SECRET-KEY" });
  await target.fetch("https://firebasevertexai.googleapis.com/v1beta/projects/p/models/m:go", { method: "POST", headers, body: '{"contents":"label text"}' });
  await flush();
  const [event, detail] = records[0];
  assert.equal(event, "cloud request http");
  assert.deepEqual([detail.status, detail.errorStatus, detail.errorMessage, detail.appCheckHeader], [500, "INTERNAL", "boom", true]);
  const text = JSON.stringify(records);
  assert.doesNotMatch(text, /SECRET|label text|contents/);
  assert.equal(calls[0].init.headers.get("X-Firebase-AppCheck"), "SECRET-VALUE", "the real call still carried it");
});

test("no App Check header is recorded as false, and an App Check exchange is named by its operation", async () => {
  const { target, records } = harness(() => Promise.resolve(okResponse(400)));
  await target.fetch("https://firebasevertexai.googleapis.com/v1beta/x:go", { headers: new Headers({ "x-goog-api-key": "k" }) });
  await target.fetch("https://firebaseappcheck.googleapis.com/v1/projects/p/apps/a:exchangeRecaptchaEnterpriseToken", { method: "POST", body: "{}" });
  await flush();
  assert.equal(records[0][1].appCheckHeader, false);
  assert.equal(records[1][0], "app check exchange exchangeRecaptchaEnterpriseToken http");
  assert.equal("appCheckHeader" in records[1][1], false);
});

test("a network failure is recorded by name and time, and the caller's promise still rejects", async () => {
  const { target, records } = harness(() => Promise.reject(Object.assign(new Error("secret detail"), { name: "TypeError" })));
  await assert.rejects(target.fetch("https://firebasevertexai.googleapis.com/x:go", { headers: new Headers() }), /secret detail/);
  await flush();
  assert.equal(records[0][0], "cloud request failed");
  assert.doesNotMatch(JSON.stringify(records), /secret detail/);
});

test("it wraps fetch only once", () => {
  const target = { fetch() {} };
  assert.equal(observeFetch(() => {}, { target }), true);
  assert.equal(observeFetch(() => {}, { target }), false);
});
