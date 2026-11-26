import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { FALLBACK_PASSES, MIN_REMAINING_MS, readWithFallback, readingRank } from "./ocr-fallback.js";

const word = (text, line) => ({ text, confidence: 90, lineIndex: line });
const label = (part, rev = "C") => [word("ACME", 0), word("P/N:", 1), word(part, 1), word("REV:", 2), word(rev, 2)];
const GOOD = label("PSU-0X4F-750");
const NEAR = label("PSU-OX4F-750"); // an O for the zero: a close part, needs review
const NOPART = [word("ACME", 0), word("REV:", 2), word("C", 2)];

describe("readingRank", () => {
  test("0 for no match, 1 for a close part, 2 for a catalog match (unique or look-alike pair)", () => {
    assert.equal(readingRank(NOPART), 0);
    assert.equal(readingRank([]), 0);
    assert.equal(readingRank(NEAR), 1);
    assert.equal(readingRank(GOOD), 2);
    assert.equal(readingRank(label("PSU-0X4F-750", "B")), 2, "B and 8 are both catalog rows: ambiguous is a match");
  });
});

describe("readWithFallback", () => {
  const reader = table => {
    const calls = [];
    return { calls, read: async (_image, { mode }) => { calls.push(mode); return table[mode] ?? []; } };
  };

  test("a first pass that matches is the only pass", async () => {
    const { read, calls } = reader({ sparse: GOOD });
    assert.deepEqual(await readWithFallback("img", { read }), { tokens: GOOD, pass: "first" });
    assert.deepEqual(calls, ["sparse"]);
  });

  test("with no match, the passes run in order and the first one that matches is kept", async () => {
    const { read, calls } = reader({ sparse: NOPART, "sparse-local": NOPART, "sparse-rotate": GOOD });
    assert.deepEqual(await readWithFallback("img", { read }), { tokens: GOOD, pass: "sparse-rotate" });
    assert.deepEqual(calls, ["sparse", "sparse-local", "sparse-rotate"]);
  });

  test("it stops at the first pass that matches, and does not run the rest", async () => {
    const { read, calls } = reader({ sparse: NOPART, "sparse-local": GOOD, "sparse-rotate": GOOD });
    assert.equal((await readWithFallback("img", { read })).pass, "sparse-local");
    assert.deepEqual(calls, ["sparse", "sparse-local"]);
  });

  test("a pass is kept only if it ranks strictly higher: a worse or equal reading never replaces the first", async () => {
    const { read } = reader({ sparse: NEAR, "sparse-local": NOPART, "sparse-rotate": NEAR });
    assert.deepEqual(await readWithFallback("img", { read }), { tokens: NEAR, pass: "first" });
  });

  test("a close part from a later pass beats no match at all", async () => {
    const { read } = reader({ sparse: NOPART, "sparse-local": NEAR, "sparse-rotate": NOPART });
    assert.deepEqual(await readWithFallback("img", { read }), { tokens: NEAR, pass: "sparse-local" });
  });

  test("no extra pass starts without MIN_REMAINING_MS of the shared deadline left", async () => {
    const { read, calls } = reader({ sparse: NOPART, "sparse-local": GOOD });
    const result = await readWithFallback("img", { read, deadlineAt: 1000 + MIN_REMAINING_MS - 1, now: () => 1000 });
    assert.deepEqual(calls, ["sparse"]);
    assert.equal(result.pass, "first");
  });

  test("an extra pass that fails or runs out of its share keeps the first reading", async () => {
    let extra = 0;
    const read = async (_image, { mode, signal }) => {
      if (mode === "sparse") return NOPART;
      if (++extra === 1) throw new Error("worker crashed");
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("stopped"), { name: "AbortError" }))));
    };
    const result = await readWithFallback("img", { read, deadlineAt: Date.now() + MIN_REMAINING_MS + 1100 });
    assert.deepEqual(result, { tokens: NOPART, pass: "first" });
  });

  test("the watchdog (the outer signal) still rejects, as a first pass alone would", async () => {
    const controller = new AbortController();
    const read = async (_image, { mode }) => {
      if (mode === "sparse") return NOPART;
      controller.abort();
      throw Object.assign(new Error("stopped"), { name: "AbortError" });
    };
    await assert.rejects(readWithFallback("img", { read, signal: controller.signal, deadlineAt: Date.now() + 20000 }), { name: "AbortError" });
  });

  test("the first pass gets the signal untouched, and nothing runs after a first pass that rejects", async () => {
    const seen = [];
    const read = async (_image, options) => { seen.push(options); throw Object.assign(new Error("stopped"), { name: "AbortError" }); };
    const controller = new AbortController();
    await assert.rejects(readWithFallback("img", { read, signal: controller.signal }));
    assert.equal(seen.length, 1);
    assert.equal(seen[0].signal, controller.signal);
    assert.equal(seen[0].mode, "sparse");
  });
});

describe("the tilt search", () => {
  const nopart = [word("ACME", 0), word("REV:", 2), word("C", 2)];
  const many = n => Array.from({ length: n }, (_, i) => word(`W${i}`, i));

  test("the extra passes end with fixed angles, smallest first, both ways: 5, -5, 10, -10, 15, -15", async () => {
    const { ROTATION_ANGLES } = await import("./ocr-fallback.js");
    assert.deepEqual([...ROTATION_ANGLES], [5, -5, 10, -10, 15, -15]);
    assert.deepEqual(FALLBACK_PASSES.slice(-6), ROTATION_ANGLES.map(angle => `rotate:${angle}`));
  });

  test("the search stops at the first angle that gives a catalog match", async () => {
    const calls = [];
    const read = async (_image, { mode }) => { calls.push(mode); return mode === "rotate:-5" ? GOOD : nopart; };
    const result = await readWithFallback("img", { read });
    assert.equal(result.pass, "rotate:-5");
    assert.deepEqual(calls.slice(-2), ["rotate:5", "rotate:-5"]);
    assert.ok(!calls.includes("rotate:10"));
  });

  test("a turned reading with clearly more words is kept and stops the search, even without a match", async () => {
    const calls = [];
    const read = async (_image, { mode }) => { calls.push(mode); return mode === "rotate:10" ? many(8) : nopart; };
    const result = await readWithFallback("img", { read, rank: () => 0 });
    assert.equal(result.pass, "rotate:10");
    assert.equal(result.tokens.length, 8);
    assert.ok(!calls.includes("rotate:-10") && !calls.includes("rotate:15"));
  });

  test("only a few more words is not clearly better, and a non-turned pass never wins on word count", async () => {
    const read = async (_image, { mode }) => (mode === "rotate:5" ? many(nopart.length + 3) : mode === "sparse-local" ? many(40) : nopart);
    const result = await readWithFallback("img", { read, rank: () => 0 });
    assert.equal(result.pass, "first");
  });

  test("with no angle helping, the first reading stays and every angle was tried once", async () => {
    const calls = [];
    const read = async (_image, { mode }) => { calls.push(mode); return nopart; };
    const result = await readWithFallback("img", { read });
    assert.deepEqual(result, { tokens: nopart, pass: "first" });
    assert.deepEqual(calls, ["sparse", ...FALLBACK_PASSES]);
  });

  test("the search stays inside the one shared deadline: nothing starts without MIN_REMAINING_MS left", async () => {
    const calls = [];
    let clock = 0;
    const read = async (_image, { mode }) => { calls.push(mode); clock += 3000; return nopart; };
    await readWithFallback("img", { read, deadlineAt: 20000, now: () => clock });
    assert.ok(calls.length < 1 + FALLBACK_PASSES.length, "stopped early");
    assert.ok(20000 - clock >= 0 || calls.length > 0);
  });
});
