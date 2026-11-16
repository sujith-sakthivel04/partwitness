import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createModelRegistry } from "./model-registry.js";
import { makeShareablePayload } from "./privacy/payloads.js";
import { isAppCheckRejection } from "./app-check.js";
import { image, payloadFor, sdkMethod } from "./test/model-stub.js";

const privatePayload = payloadFor([{ text: "ACME", confidence: 100 }]);
const shareable = makeShareablePayload(privatePayload);

test("cloud-capable wrappers reject private and crop-bearing inputs before SDK construction", () => {
  const registry = createModelRegistry({ sdkFactory: () => assert.fail("Blocked input reached the SDK") });
  for (const kind of ["hybridLocalFirst", "cloudFirst"]) {
    assert.throws(() => registry.get(kind).generate(privatePayload), /does not accept/);
    assert.throws(() => registry.get(kind).generate({ ...shareable, crop: image }), /reviewer crops/);
  }
});

test("cloud settings require the explicit env-backed model and leave local sampling unset", () => {
  const source = readFileSync(new URL("./model-registry.js", import.meta.url), "utf8");
  assert.match(source, /cloudModel\s*\?\?\s*import\.meta\.env\.VITE_CLOUD_MODEL/);
  const missing = createModelRegistry({ cloudModel: " ", sdkFactory: () => assert.fail("SDK used a default") });
  assert.throws(() => missing.get("cloudFirst").generate(shareable), /explicit model/);
  const configs = [];
  const registry = createModelRegistry({ cloudModel: "test-model", sdkFactory: options => {
    configs.push(options);
    return { [sdkMethod]() {} };
  } });
  registry.get("hybridLocalFirst").generate(shareable);
  registry.get("cloudFirst").generate(shareable);
  assert.equal(configs.length, 2);
  for (const config of configs) {
    assert.equal(config.inCloudParams.model, "test-model");
    assert.equal(config.inCloudParams.generationConfig.maxOutputTokens, 200);
    assert.equal(config.inCloudParams.generationConfig.temperature, 0.1);
    assert.equal(config.inCloudParams.tools, undefined);
    assert.equal(config.onDeviceParams.promptOptions.temperature, undefined);
    assert.equal(config.onDeviceParams.promptOptions.topK, undefined);
  }
});

test("App Check detector distinguishes attestation from disabled project APIs", () => {
  assert.equal(isAppCheckRejection({ code: "app-check/fetch-status-error" }), true);
  assert.equal(isAppCheckRejection({ code: "api-not-enabled", message: "App Check unavailable" }), false);
  assert.equal(isAppCheckRejection({ message: "PERMISSION_DENIED", customErrorData: { status: 403 } }), true);
  assert.equal(isAppCheckRejection({ message: "PERMISSION_DENIED", customErrorData: {
    status: 403, errorDetails: [{ reason: "SERVICE_DISABLED" }],
  } }), false);
});

test("tracked files have no debug-token or key-shaped literals", () => {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const patterns = [
    "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    "AIza[0-9A-Za-z_-]{35}",
    "(^|[^[:alnum:]_+/=-])6L[0-9A-Za-z_-]{38}($|[^[:alnum:]_+/=-])",
    "^VITE_(APPCHECK_DEBUG_TOKEN|FIREBASE_API_KEY|RECAPTCHA_SITE_KEY)[[:blank:]]*=[[:blank:]]*[^[:space:]<#]",
  ];
  const result = spawnSync("git", ["grep", "-I", "-l", "-i", "-E", patterns.join("|"), "--"], { cwd, encoding: "utf8" });
  assert.equal(result.status, 1, result.stdout || result.stderr || String(result.error ?? ""));
  const ignored = spawnSync("git", ["check-ignore", "web/.env.local"], { cwd, encoding: "utf8" });
  assert.equal(ignored.status, 0);
});
