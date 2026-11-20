import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { DEFAULT_PORT, PROJECT, emulatorArgs, isPortFree, killCommand, parseArgs, portTakenMessage, testEnv, waitForPort } from "../scripts/test.mjs";

const listen = () => new Promise(resolve => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => resolve(server));
});

test("defaults: port 8080, the demo project, no extra arguments", () => {
  assert.deepEqual(parseArgs([], {}), { port: DEFAULT_PORT, project: PROJECT, passthrough: [] });
  assert.equal(DEFAULT_PORT, 8080);
});

test("arguments after -- go to node --test; a bare list does too", () => {
  assert.deepEqual(parseArgs(["--", "outbox/sync.test.js"], {}).passthrough, ["outbox/sync.test.js"]);
  assert.deepEqual(parseArgs(["a.test.js", "b.test.js"], {}).passthrough, ["a.test.js", "b.test.js"]);
});

test("PW_TEST_PORT picks another port and rejects bad values", () => {
  assert.equal(parseArgs([], { PW_TEST_PORT: "18080" }).port, 18080);
  for (const bad of ["abc", "80", "70000", "8080.5", "-1"]) {
    assert.throws(() => parseArgs([], { PW_TEST_PORT: bad }), /PW_TEST_PORT/);
  }
  assert.equal(parseArgs([], { PW_TEST_PORT: "" }).port, DEFAULT_PORT);
});

test("the port-taken message names the port and says tests never use a foreign emulator", () => {
  const message = portTakenMessage(8080);
  assert.match(message, /Port 8080 is already in use/);
  assert.match(message, /never run against an emulator this script did not start/);
});

test("the kill command is taskkill /T /F on Windows and a process-group kill elsewhere", () => {
  assert.deepEqual(killCommand("win32", 123), { command: "taskkill", args: ["/PID", "123", "/T", "/F"] });
  assert.deepEqual(killCommand("linux", 123), { signal: "SIGKILL", target: -123 });
  assert.deepEqual(killCommand("darwin", 5), { signal: "SIGKILL", target: -5 });
});

test("the emulator starts only Firestore for the demo project, with an optional config", () => {
  assert.deepEqual(emulatorArgs({ port: 8080, project: PROJECT }), ["emulators:start", "--only", "firestore", "--project", "demo-partwitness"]);
  assert.deepEqual(emulatorArgs({ port: 1, project: "p", configPath: "c.json" }).slice(-2), ["--config", "c.json"]);
});

test("the tests see the emulator on the chosen port and keep the rest of the environment", () => {
  assert.deepEqual(testEnv({ A: "1" }, 8080), { A: "1", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080" });
});

test("isPortFree is false for a port in use and true once it is released", async () => {
  const server = await listen();
  const { port } = server.address();
  assert.equal(await isPortFree(port), false);
  await new Promise(resolve => server.close(resolve));
  assert.equal(await isPortFree(port), true);
});

test("waitForPort sees a listening port, and gives up on a closed one or when told to stop", async () => {
  const server = await listen();
  const { port } = server.address();
  assert.equal(await waitForPort(port, { timeoutMs: 2000, intervalMs: 20 }), true);
  await new Promise(resolve => server.close(resolve));
  assert.equal(await waitForPort(port, { timeoutMs: 200, intervalMs: 20 }), false);
  assert.equal(await waitForPort(port, { timeoutMs: 5000, intervalMs: 20, stop: () => true }), false);
});
