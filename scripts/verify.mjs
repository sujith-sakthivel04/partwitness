// npm run verify (in web/): one command a judge can run cold. It runs the tests and the build, then
// the repository checks, and prints one PASS or FAIL line each. Exit code 1 if anything fails.
// No dependencies: Node and git only.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export const KEY_SHAPES = [
  "AIza[0-9A-Za-z_-]{35}",                                                                    // Google API key
  "-----BEGIN [A-Z ]*PRIVATE KEY-----",                                                       // private key block
  "(^|[^[:alnum:]_+/=-])6L[0-9A-Za-z_-]{38}($|[^[:alnum:]_+/=-])",                            // reCAPTCHA site key
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",                              // UUID (debug tokens)
  "[A-Za-z]:\\\\+Users\\\\+",                                                      // a local Windows path (one or two backslashes)
  "/(Users|home)/[A-Za-z0-9._-]+/(Documents|Desktop|Downloads)",                              // a local macOS or Linux path
];

// Files that may name these shapes on purpose: the detector test itself, lockfiles, and prose.
export const SCAN_EXCLUDES = [":!web/package-lock.json", ":!web/cloud-boundary.test.js", ":!web/verify.test.js", ":!*.md"];

// The one test-only file, besides web/model-registry.js, that may name the SDK's modes and model factory: it exercises the real SDK
// (see its header). An exact path, not a directory or a pattern. web/privacy.test.js enforces the same allowance from the other side.
export const SDK_CONTRACT_TEST = "web/test/sdk-contract/abort-route.test.js";

export function realRun(command, args, { cwd = root } = {}) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const lines = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const tail = (text, n = 6) => lines(text).slice(-n).join(" | ");

export function buildChecks({ run = realRun, fileExists = existsSync, platformNode = process.execPath } = {}) {
  const web = join(root, "web");
  const git = (...args) => run("git", args, { cwd: root });
  const result = (ok, detail) => ({ ok, detail });

  return [
    { name: "npm test exits 0 (starts and stops its own emulator)", run: () => {
      const test = run(platformNode, [join(root, "scripts", "test.mjs")], { cwd: web });
      const passed = (test.stdout.match(/^# pass (\d+)/m) ?? [])[1];
      const failed = (test.stdout.match(/^# fail (\d+)/m) ?? [])[1];
      return result(test.status === 0, test.status === 0 ? `${passed ?? "?"} passed, ${failed ?? "?"} failed` : `exit ${test.status}: ${tail(test.stdout + test.stderr)}`);
    } },
    { name: "npm run build exits 0 and dist/ has the review page", run: () => {
      const prepare = run(platformNode, ["prepare-ocr.mjs"], { cwd: web });
      if (prepare.status !== 0) return result(false, `prepare-ocr exit ${prepare.status}: ${tail(prepare.stderr || prepare.stdout)}`);
      const build = run(platformNode, [join(web, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: web });
      if (build.status !== 0) return result(false, `build exit ${build.status}: ${tail(build.stderr || build.stdout)}`);
      const page = fileExists(join(web, "dist", "review.html"));
      return result(page, page ? "dist/review.html built" : "build succeeded but dist/review.html is missing");
    } },
    { name: "no innerHTML anywhere in web/", run: () => {
      const hits = git("grep", "-n", "innerHTML", "--", "web", ":!web/package-lock.json");
      return result(hits.status === 1 && !hits.stdout.trim(), hits.status === 1 ? "no matches" : `found: ${tail(hits.stdout)}`);
    } },
    { name: "PREFER_ and getGenerativeModel appear only in web/model-registry.js", run: () => {
      const hits = git("grep", "-l", "-E", "PREFER_|getGenerativeModel", "--", "web", ":!web/package-lock.json", `:!${SDK_CONTRACT_TEST}`);
      const files = lines(hits.stdout);
      const ok = files.length === 1 && files[0] === "web/model-registry.js";
      return result(ok, ok ? "only web/model-registry.js (plus the one SDK contract test)" : `found in: ${files.join(", ") || "(nowhere: the registry lost them)"}`);
    } },
    { name: "no key shapes, UUID shapes or local paths in tracked files", run: () => {
      const hits = git("grep", "-I", "-l", "-i", "-E", KEY_SHAPES.join("|"), "--", ".", ...SCAN_EXCLUDES);
      return result(hits.status === 1 && !hits.stdout.trim(), hits.status === 1 ? "no matches" : `found in: ${lines(hits.stdout).join(", ")}`);
    } },
    { name: "no .env.local, google-services.json or debug logs are tracked", run: () => {
      const files = lines(git("ls-files").stdout).filter(file => /(^|\/)\.env\.local$|google-services\.json$|-debug\.log$/.test(file));
      return result(files.length === 0, files.length ? `tracked: ${files.join(", ")}` : "none tracked");
    } },
    { name: "firestore.rules has no diff since M-E3", run: () => {
      const ref = lines(git("log", "-1", "--format=%H", "--grep=^docs: add M-E3 report").stdout)[0];
      if (!ref) return result(false, "cannot find the M-E3 report commit to compare against");
      const committed = git("diff", "--quiet", ref, "HEAD", "--", "firestore.rules");
      const working = git("diff", "--quiet", "HEAD", "--", "firestore.rules");
      const ok = committed.status === 0 && working.status === 0;
      return result(ok, ok ? `unchanged since ${ref.slice(0, 7)}` : "firestore.rules differs from the M-E3 version");
    } },
  ];
}

export async function verify({ checks = buildChecks(), write = line => console.log(line) } = {}) {
  let failed = 0;
  for (const check of checks) {
    let outcome;
    try {
      outcome = await check.run();
    } catch (error) {
      outcome = { ok: false, detail: `the check itself failed: ${error.message}` };
    }
    if (!outcome.ok) failed++;
    write(`${outcome.ok ? "PASS" : "FAIL"} ${check.name}${outcome.detail ? ` — ${outcome.detail}` : ""}`);
  }
  write(failed ? `${failed} of ${checks.length} checks FAILED` : `all ${checks.length} checks passed`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verify().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
}
