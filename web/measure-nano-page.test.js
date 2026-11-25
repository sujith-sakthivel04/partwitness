import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import { describeStop } from "../scripts/measure-table.mjs";

const page = readFileSync(new URL("../scripts/measure-nano.html", import.meta.url), "utf8");
const web = new URL("./", import.meta.url);

describe("scripts/measure-nano.html loads the app as one set of modules", () => {
  const script = page.slice(page.indexOf('<script type="module">'));
  const specifiers = [...script.matchAll(/^\s*import [^;]*? from "([^"]+)";/gm)].map(match => match[1]);

  test("it imports the app's modules (not just its own helper)", () => {
    assert.ok(specifiers.length >= 5, specifiers.join(", "));
    assert.ok(specifiers.includes("/model-registry.js") && specifiers.includes("/interpret.js") && specifiers.includes("/privacy/payloads.js"));
  });

  test("no app module is imported through '../web/': Vite serves that as a second copy of the module, so the wrapper and the payload brand checks fail", () => {
    // The bug that stopped the first owner run with "TypeError: Interpretation requires a registry wrapper."
    assert.deepEqual(specifiers.filter(specifier => specifier.includes("../web/")), []);
    assert.ok(!/fetch\(\s*[`"']\.\.\/web\//.test(script), "fixtures are fetched by the dev server's own root-relative address too");
  });

  test("every root-relative import points at a real file in web/, and the only relative one is the page's own helper", () => {
    for (const specifier of specifiers) {
      if (specifier.startsWith("/")) assert.ok(existsSync(new URL(`.${specifier}`, web)), specifier);
      else assert.equal(specifier, "./measure-table.mjs");
    }
  });
});

describe("describeStop", () => {
  test("our own errors show name and message, and the fixture the run stopped on", () => {
    assert.equal(describeStop(new TypeError("Interpretation requires a registry wrapper."), "clear-01-psu-c.png"),
      "The run stopped (stopped on clear-01-psu-c.png): TypeError: Interpretation requires a registry wrapper..");
    assert.equal(describeStop(new Error("boom"), ""), "The run stopped: Error: boom.");
    assert.match(describeStop(new RangeError("Too many OCR tokens."), "a.png"), /RangeError: Too many OCR tokens\./);
  });

  test("a browser or model error shows its name only, because its message can hold model output", () => {
    const model = new DOMException("the model said SERIAL-CANARY-123", "NotSupportedError");
    const text = describeStop(model, "a.png");
    assert.ok(!text.includes("SERIAL-CANARY-123"));
    assert.equal(text, "The run stopped (stopped on a.png): NotSupportedError.");
    const custom = Object.assign(new Error("SERIAL-CANARY-123"), { name: "AIError" });
    assert.ok(!describeStop(custom, "a.png").includes("SERIAL-CANARY-123"));
  });

  test("a long message is cut, and odd things that were thrown never throw here", () => {
    assert.ok(describeStop(new Error("x".repeat(5000)), "a.png").length < 320);
    for (const odd of [undefined, null, "a string", 42, {}, { name: 7 }]) assert.match(describeStop(odd, "a.png"), /^The run stopped \(stopped on a\.png\): /);
  });
});

// The whole page in headless Chrome with a stubbed LanguageModel (see scripts/measure-nano-selftest.mjs). Slow and needs Chrome and a
// free port, so it runs only on request:  PW_BROWSER_TESTS=1 npm test -- measure-nano-page.test.js
describe("the owner-run page, end to end with a stubbed model", { skip: process.env.PW_BROWSER_TESTS !== "1" && "set PW_BROWSER_TESTS=1 to run it" }, () => {
  test("Prepare model then Run reaches Done with a 20-row table", () => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/measure-nano-selftest.mjs", import.meta.url))], { encoding: "utf8", timeout: 240000 });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /status: Done\./);
    assert.match(run.stdout, /FALSE UNIQUE MATCHES: 0\./);
  });
});
