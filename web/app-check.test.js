import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { emulatorAppCheckToken } from "./app-check.js";

test("the emulator token is JWT-shaped, expires later, and names the placeholder app", () => {
  const { token, expireTimeMillis } = emulatorAppCheckToken(1000);
  assert.match(token, /^[A-Za-z0-9_=-]+\.[A-Za-z0-9_=-]+\.[A-Za-z0-9_=-]*$/);
  const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString());
  assert.equal(payload.sub, "emulator-app");
  assert.ok(expireTimeMillis > 1000);
});

function buildContains(env) {
  const cwd = fileURLToPath(new URL(".", import.meta.url));
  const out = mkdtempSync(join(tmpdir(), "pw-build-"));
  try {
    const run = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", out, "--emptyOutDir"], {
      cwd, env: { ...process.env, ...env }, encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const files = readdirSync(join(out, "assets")).filter(name => name.endsWith(".js"));
    return files.some(name => readFileSync(join(out, "assets", name), "utf8").includes("emulator-app"));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test("a build without VITE_USE_EMULATORS leaves the emulator provider out; with it, the provider is present", () => {
  assert.equal(buildContains({ VITE_USE_EMULATORS: "" }), false);
  assert.equal(buildContains({ VITE_USE_EMULATORS: "1" }), true);
});
