// Self-check for start.ps1 and stop.ps1: they parse without errors, and .gitignore covers what they write.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const hasPowerShell = spawnSync("powershell", ["-NoProfile", "-Command", "exit 0"]).status === 0;

describe("local start scripts", () => {
  for (const file of ["start.ps1", "stop.ps1", "scripts/pw-common.ps1"]) {
    test(`${file} parses without errors`, { skip: !hasPowerShell && "Windows PowerShell is not available" }, () => {
      const script = `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${root.replaceAll("'", "''")}${file}',[ref]$t,[ref]$e);if($e.Count){$e|ForEach-Object{[Console]::Error.WriteLine($_.Message)};exit 1}`;
      const run = spawnSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
    });
  }

  test(".gitignore covers logs/ and .pw-run.json", () => {
    for (const path of ["logs/emulators.log", ".pw-run.json"]) {
      const run = spawnSync("git", ["check-ignore", "-q", path], { cwd: root });
      assert.equal(run.status, 0, `${path} is not ignored`);
    }
  });

  test("the npm scripts call the scripts with -ExecutionPolicy Bypass", async () => {
    const { default: pkg } = await import("./package.json", { with: { type: "json" } });
    assert.match(pkg.scripts["dev:all"], /-ExecutionPolicy Bypass .*start\.ps1/);
    assert.match(pkg.scripts["dev:stop"], /-ExecutionPolicy Bypass .*stop\.ps1/);
  });
});
