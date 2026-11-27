import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { KEY_SHAPES, SCAN_EXCLUDES, SDK_CONTRACT_TEST, buildChecks, verify } from "../scripts/verify.mjs";

const INNER = "inner" + "HTML";
const SDK_MODE = "PREFER" + "_";
const SDK_FACTORY = "getGenerative" + "Model";

// A fake runner keyed by what is being run, so every check can be driven to PASS or FAIL.
function runner(overrides = {}) {
  const calls = [];
  const defaults = {
    test: { status: 0, stdout: "# tests 10\n# pass 9\n# fail 0\n", stderr: "" },
    prepare: { status: 0, stdout: "", stderr: "" },
    build: { status: 0, stdout: "built", stderr: "" },
    html: { status: 1, stdout: "", stderr: "" },
    prefer: { status: 0, stdout: "web/model-registry.js\n", stderr: "" },
    keys: { status: 1, stdout: "", stderr: "" },
    files: { status: 0, stdout: "web/capture.js\nREADME.md\n", stderr: "" },
    ref: { status: 0, stdout: "abc1234567890\n", stderr: "" },
    diffCommitted: { status: 0, stdout: "", stderr: "" },
    diffWorking: { status: 0, stdout: "", stderr: "" },
  };
  const table = { ...defaults, ...overrides };
  const run = (command, args) => {
    calls.push([command, ...args]);
    if (command === "git") {
      if (args[0] === "grep" && args.includes(INNER)) return table.html;
      if (args[0] === "grep" && args.includes(`${SDK_MODE}|${SDK_FACTORY}`)) return table.prefer;
      if (args[0] === "grep") return table.keys;
      if (args[0] === "ls-files") return table.files;
      if (args[0] === "log") return table.ref;
      if (args[0] === "diff" && args.includes("--quiet") && args.includes("HEAD") && args.length === 5) return table.diffWorking;
      if (args[0] === "diff") return table.diffCommitted;
    }
    if (args[0]?.endsWith("test.mjs")) return table.test;
    if (args[0] === "prepare-ocr.mjs") return table.prepare;
    if (args.some(arg => String(arg).endsWith("vite.js"))) return table.build;
    throw new Error(`unexpected command ${command} ${args}`);
  };
  return { run, calls };
}

const outcomes = async (overrides, fileExists = () => true) => {
  const { run } = runner(overrides);
  const checks = buildChecks({ run, fileExists, platformNode: "node" });
  const out = [];
  for (const check of checks) out.push({ name: check.name, ...(await check.run()) });
  return out;
};
const failing = list => list.filter(item => !item.ok).map(item => item.name);

describe("npm run verify", () => {
  test("everything healthy: every check passes", async () => {
    const list = await outcomes({});
    assert.equal(list.length, 7);
    assert.deepEqual(failing(list), []);
    assert.match(list[0].detail, /9 passed, 0 failed/);
  });

  test("a failing test run fails the first check and shows the tail of its output", async () => {
    const list = await outcomes({ test: { status: 1, stdout: "# fail 3\nnot ok 7 - something\n", stderr: "" } });
    assert.deepEqual(failing(list), ["npm test exits 0 (starts and stops its own emulator)"]);
    assert.match(list[0].detail, /exit 1/);
    assert.match(list[0].detail, /not ok 7/);
  });

  test("a failing build, a failing OCR prepare step, or a missing review page fails the build check", async () => {
    assert.equal(failing(await outcomes({ build: { status: 2, stdout: "", stderr: "boom" } })).length, 1);
    assert.equal(failing(await outcomes({ prepare: { status: 1, stdout: "", stderr: "x" } })).length, 1);
    const missing = await outcomes({}, () => false);
    assert.deepEqual(failing(missing), ["npm run build exits 0 and dist/ has the review page"]);
    assert.match(missing[1].detail, /review\.html is missing/);
  });

  test("an HTML-string hit fails", async () => {
    const list = await outcomes({ html: { status: 0, stdout: `web/x.js:3: el.${INNER} = a\n`, stderr: "" } });
    assert.equal(failing(list).length, 1);
    assert.match(failing(list)[0], new RegExp(INNER));
    assert.match(list[2].detail, /web\/x\.js:3/);
  });

  test("the SDK mode names or the model factory outside the registry, or missing from it, fail", async () => {
    assert.equal(failing(await outcomes({ prefer: { status: 0, stdout: "web/model-registry.js\nweb/capture.js\n", stderr: "" } })).length, 1);
    assert.equal(failing(await outcomes({ prefer: { status: 1, stdout: "", stderr: "" } })).length, 1);
  });

  test("the SDK-names check exempts exactly one test file, by exact path, and nothing broader", async () => {
    const { run, calls } = runner();
    const check = buildChecks({ run, fileExists: () => true, platformNode: "node" }).find(item => item.name.endsWith("only in web/model-registry.js"));
    assert.ok(check, "the check exists");
    assert.equal((await check.run()).ok, true);
    const grep = calls.find(call => call[0] === "git" && call.includes(`${SDK_MODE}|${SDK_FACTORY}`));
    const exclusions = grep.filter(arg => String(arg).startsWith(":!"));
    assert.deepEqual(exclusions, [":!web/package-lock.json", `:!${SDK_CONTRACT_TEST}`]);
    assert.equal(SDK_CONTRACT_TEST, "web/test/sdk-contract/abort-route.test.js");
    assert.ok(!/[*?[\]]/.test(SDK_CONTRACT_TEST), "an exact path: no wildcard");
    assert.ok(SDK_CONTRACT_TEST.startsWith("web/test/") && SDK_CONTRACT_TEST.endsWith(".test.js"), "a test file in a test-only directory");
  });

  test("a key, UUID or local path hit fails and names the file", async () => {
    const list = await outcomes({ keys: { status: 0, stdout: "web/leak.js\n", stderr: "" } });
    assert.deepEqual(failing(list), ["no key shapes, UUID shapes or local paths in tracked files"]);
    assert.match(list[4].detail, /web\/leak\.js/);
  });

  test("a tracked .env.local, google-services.json or debug log fails", async () => {
    for (const file of ["web/.env.local", "android/app/google-services.json", "firestore-debug.log"]) {
      const list = await outcomes({ files: { status: 0, stdout: `web/capture.js\n${file}\n`, stderr: "" } });
      assert.deepEqual(failing(list), ["no .env.local, google-services.json or debug logs are tracked"], file);
    }
  });

  test("a changed firestore.rules (committed or in the working tree) or a missing reference commit fails", async () => {
    const name = "firestore.rules has no diff since M-E3";
    assert.deepEqual(failing(await outcomes({ diffCommitted: { status: 1, stdout: "", stderr: "" } })), [name]);
    assert.deepEqual(failing(await outcomes({ diffWorking: { status: 1, stdout: "", stderr: "" } })), [name]);
    const missing = await outcomes({ ref: { status: 0, stdout: "", stderr: "" } });
    assert.deepEqual(failing(missing), [name]);
    assert.match(missing[6].detail, /cannot find the M-E3 report commit/);
  });

  test("verify prints one PASS or FAIL line per check, a summary, and returns the exit code", async () => {
    const lines = [];
    const good = await verify({ checks: buildChecks({ run: runner().run, fileExists: () => true, platformNode: "node" }), write: line => lines.push(line) });
    assert.equal(good, 0);
    assert.equal(lines.length, 8);
    assert.ok(lines.slice(0, 7).every(line => line.startsWith("PASS ")));
    assert.equal(lines.at(-1), "all 7 checks passed");

    const bad = [];
    const code = await verify({ checks: buildChecks({ run: runner({ html: { status: 0, stdout: "x", stderr: "" } }).run, fileExists: () => true, platformNode: "node" }), write: line => bad.push(line) });
    assert.equal(code, 1);
    assert.equal(bad.filter(line => line.startsWith("FAIL ")).length, 1);
    assert.equal(bad.at(-1), "1 of 7 checks FAILED");
  });

  test("a check that throws is reported as FAIL, not a crash", async () => {
    const lines = [];
    const code = await verify({ checks: [{ name: "explodes", run: () => { throw new Error("nope"); } }], write: line => lines.push(line) });
    assert.equal(code, 1);
    assert.match(lines[0], /^FAIL explodes — the check itself failed: nope/);
  });

  test("the scan patterns catch what they should, and the excludes are only the detector test, the lockfile and prose", () => {
    const joined = new RegExp(KEY_SHAPES.join("|").replace(/\[\[:alnum:\]_\+\/=-\]/g, "[A-Za-z0-9_+/=-]"), "i");
    assert.ok(joined.test("AIza" + "A".repeat(35)));
    assert.ok(joined.test("-----BEGIN RSA PRIVATE KEY-----"));
    assert.ok(joined.test(["a1b2c3d4", "e5f6", "7890", "abcd", "ef1234567890"].join("-"))); // assembled, so the repository scan does not find a UUID here
    assert.ok(joined.test("C:\\Users\\someone\\project"));
    assert.ok(joined.test("C:\\\\Users\\\\someone"));
    assert.ok(joined.test("/Users/someone/Documents/x"));
    assert.ok(!joined.test("a normal sentence about users and C: drives"));
    assert.deepEqual(SCAN_EXCLUDES, [":!web/package-lock.json", ":!web/cloud-boundary.test.js", ":!web/verify.test.js", ":!*.md"]);
  });

  test("run for real in this repository, the cheap git checks are healthy", () => {
    const quick = buildChecks();
    for (const index of [2, 3, 4, 5]) {
      const outcome = quick[index].run();
      assert.equal(outcome.ok, true, `${quick[index].name}: ${outcome.detail}`);
    }
    const rules = quick[6].run();
    assert.equal(rules.ok, true, rules.detail);
    assert.equal(spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { encoding: "utf8" }).stdout.trim(), "true");
  });
});
