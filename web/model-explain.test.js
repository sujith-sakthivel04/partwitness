import assert from "node:assert/strict";
import test from "node:test";
import { OCR_ONLY_LABEL, RESTORED_LABEL, explainUnavailable, readinessReason, unavailableReason } from "./model-explain.js";
import { modelReadiness } from "./readiness.js";

test("why the model is unavailable: no API at all, the API saying so, or neither", () => {
  assert.equal(unavailableReason(false, undefined), "no-api");
  assert.equal(unavailableReason(true, "unavailable"), "api-unavailable");
  assert.equal(unavailableReason(true, "available"), "");
});

test("each reason has its own plain explanation, and the phone case says it is normal", () => {
  assert.match(explainUnavailable("no-api"), /does not offer Chrome's on-device AI.*phones/);
  assert.match(explainUnavailable("api-unavailable"), /unavailable on this device/);
  assert.match(explainUnavailable("error"), /could not report/);
  assert.match(explainUnavailable(""), /not available here/);
});

test("the reason line follows the readiness state name, and only the states with Prepare off get one", () => {
  const name = (status, online = true) => modelReadiness(status, { online }).name;
  assert.match(readinessReason(name("checking"), ""), /Checking whether/);
  assert.match(readinessReason(name("unavailable"), "no-api"), /does not offer.*OCR and manual entry still work.*cloud second opinion.*with your OK/);
  assert.match(readinessReason(name("downloadable", false), ""), /offline, so the on-device model cannot be downloaded/);
  for (const status of ["downloadable", "downloading", "available"]) assert.equal(readinessReason(name(status), ""), "", status);
  assert.doesNotMatch(readinessReason(name("unavailable"), ""), /Check readiness first/);
});

test("an unknown status from the API is treated as unavailable, and the state keeps its name", () => {
  assert.equal(modelReadiness("something-new").name, "unavailable");
  assert.equal(modelReadiness("downloading", { progress: 0.5 }).name, "downloading");
  assert.equal(modelReadiness("downloading", { progress: 0.5 }).text, "Downloading 50%");
});

test("the two provenance labels are not 'Entered manually'", () => {
  assert.notEqual(OCR_ONLY_LABEL, "Entered manually");
  assert.notEqual(RESTORED_LABEL, "Entered manually");
  assert.match(OCR_ONLY_LABEL, /OCR text.*no model/);
});

import { CLOUD_FALLBACK_MESSAGE, cloudFailureMessage, routeNote } from "./model-explain.js";

test("the route note says 'on this device first' only where a model can exist; with none it says what happens instead", () => {
  assert.match(routeNote("available"), /on this device first/);
  assert.match(routeNote("downloadable"), /on this device first/);
  assert.match(routeNote("unavailable"), /not available in this browser.*OCR.*only if you choose.*cloud model.*with your OK/);
  assert.doesNotMatch(routeNote("unavailable"), /on this device first/);
});

test("cloud failure messages: 429 is a usage limit, 5xx a service problem, other 4xx a refusal; none offers Try again or invents a reset time", () => {
  const limit = cloudFailureMessage(429);
  assert.match(limit.heading, /usage limit was reached/);
  assert.match(limit.message, /HTTP 429/);
  const service = cloudFailureMessage(503);
  assert.match(service.message, /HTTP 503.*in a little while/);
  assert.match(cloudFailureMessage(400).message, /HTTP 400/);
  for (const result of [limit, service, cloudFailureMessage(400), cloudFailureMessage("429")]) {
    assert.equal(result.retry, false);
    assert.doesNotMatch(result.message, /\b(midnight|tomorrow|hours?|minutes?|resets? at|Pacific)\b/i);
  }
  assert.equal(cloudFailureMessage(undefined), undefined);
  assert.equal(cloudFailureMessage(200), undefined);
});

test("the fallback message never calls an on-device answer a second opinion and does not push an immediate retry", () => {
  assert.match(CLOUD_FALLBACK_MESSAGE, /which is not a second opinion/);
  assert.match(CLOUD_FALLBACK_MESSAGE, /try again later/);
  assert.doesNotMatch(CLOUD_FALLBACK_MESSAGE, /Press Try again/);
});
