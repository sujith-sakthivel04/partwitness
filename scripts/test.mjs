// `npm test` in web/: starts the Firestore emulator, runs `node --test` against it, and stops the
// emulator and its Java child on every exit path (pass, fail, crash, Ctrl+C). The exit code is
// the test result. It refuses to run if port 8080 is taken, so it can never test against a foreign
// emulator. Extra arguments go to `node --test`:  npm test -- outbox/sync.test.js
// PW_TEST_PORT=<port> runs the emulator on another port (a temporary config is written).
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_PORT = 8080;
export const PROJECT = "demo-partwitness";
const root = fileURLToPath(new URL("../", import.meta.url));

export function parseArgs(argv, env = {}) {
  const raw = env.PW_TEST_PORT;
  let port = DEFAULT_PORT;
  if (raw !== undefined && raw !== "") {
    port = Number(raw);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`PW_TEST_PORT must be a port from 1024 to 65535, got "${raw}".`);
  }
  const passthrough = argv[0] === "--" ? argv.slice(1) : argv.slice();
  return { port, project: PROJECT, passthrough };
}

export function portTakenMessage(port) {
  return `Port ${port} is already in use, so the Firestore emulator cannot start. It may be an emulator left over from an earlier run. ` +
    "Stop whatever is using it and run again. Tests are never run against an emulator this script did not start.";
}

export function killCommand(platform, pid) {
  return platform === "win32"
    ? { command: "taskkill", args: ["/PID", String(pid), "/T", "/F"] }
    : { signal: "SIGKILL", target: -pid }; // the child is its own process group
}

export function emulatorArgs({ port, project, configPath }) {
  return ["emulators:start", "--only", "firestore", "--project", project, ...(configPath ? ["--config", configPath] : [])];
}

export function testEnv(baseEnv, port) {
  return { ...baseEnv, FIRESTORE_EMULATOR_HOST: `127.0.0.1:${port}` };
}

export function isPortFree(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

function answers(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

export async function waitForPort(port, { timeoutMs = 120_000, intervalMs = 250, stop = () => false } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (stop()) return false;
    if (await answers(port)) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

function killTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  const how = killCommand(process.platform, child.pid);
  try {
    if (how.command) spawnSync(how.command, how.args, { stdio: "ignore" });
    else process.kill(how.target, how.signal);
  } catch { /* already gone */ }
}

async function main() {
  const { port, project, passthrough } = parseArgs(process.argv.slice(2), process.env);
  if (!(await isPortFree(port))) {
    console.error(portTakenMessage(port));
    return 1;
  }

  let tempDir;
  let configPath;
  if (port !== DEFAULT_PORT) {
    tempDir = mkdtempSync(join(tmpdir(), "pw-test-"));
    configPath = join(tempDir, "firebase.json");
    writeFileSync(configPath, JSON.stringify({
      firestore: { rules: join(root, "firestore.rules").replace(/\\/g, "/") },
      emulators: { firestore: { host: "127.0.0.1", port, websocketPort: port + 1000 }, ui: { enabled: false }, singleProjectMode: true },
    }));
  }

  const firebaseBin = join(root, "web", "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
  let emulator;
  let tests;
  const log = [];
  const cleanup = () => {
    killTree(tests);
    killTree(emulator);
    if (tempDir) try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  process.on("exit", cleanup);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) {
    process.on(signal, () => { cleanup(); process.exit(130); });
  }
  process.on("uncaughtException", error => { console.error(error); cleanup(); process.exit(1); });

  emulator = spawn(process.execPath, [firebaseBin, ...emulatorArgs({ port, project, configPath })], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true,
  });
  for (const stream of [emulator.stdout, emulator.stderr]) stream.on("data", chunk => { log.push(String(chunk)); if (log.length > 200) log.shift(); });

  const ready = await waitForPort(port, { stop: () => emulator.exitCode !== null });
  if (!ready) {
    console.error(`The Firestore emulator did not start on port ${port}. Its output:\n${log.join("")}`);
    cleanup();
    return 1;
  }

  const code = await new Promise(resolve => {
    tests = spawn(process.execPath, ["--test", ...passthrough], {
      cwd: join(root, "web"), env: testEnv(process.env, port), stdio: "inherit",
    });
    tests.on("exit", (exit, signal) => resolve(exit ?? (signal ? 1 : 1)));
    tests.on("error", () => resolve(1));
  });
  cleanup();
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => process.exit(code), error => { console.error(error.message); process.exit(1); });
}
