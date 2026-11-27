// Seeded fuzz and property tests for the pure modules. No dependencies: a small PRNG lives here.
// A failure prints the seed and the case number. Replay with PW_FUZZ_SEED=<seed> npm test -- fuzz.test.js
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createCatalogMatcher, candidatesFor, normalize, skeleton } from "./catalog.js";
import { MAX_PROMPT_TOKENS, fieldNames, preparePromptTokens, validateProposal } from "./label-fields.js";
import { interpret as runAttempts } from "./resilience.js";
import { interpret } from "./interpret.js";
import { buildShareableTokens, normalizeTokens } from "./privacy/redact.js";
import { makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { canonicalJson, hashedFields, payloadHash } from "./outbox/hash.js";
import { buildObservation } from "./outbox/observation.js";
import { commandIdFor } from "./approve.js";
import { buildReviewModel } from "./review-model.js";
import { modelStub, payloadFor, response } from "./test/model-stub.js";

const SEED = Number(process.env.PW_FUZZ_SEED ?? 20261120);

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const api = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: list => list[Math.floor(next() * list.length)],
    chance: p => next() < p,
  };
  api.string = (maxLen, alphabet) => {
    const length = api.int(0, maxLen);
    let out = "";
    for (let i = 0; i < length; i++) out += alphabet ? api.pick(alphabet) : String.fromCodePoint(api.codePoint());
    return out;
  };
  // Any code point, including lone surrogates (String.fromCodePoint accepts them).
  api.codePoint = () => (api.chance(0.1) ? api.int(0xd800, 0xdfff) : api.chance(0.5) ? api.int(0, 0x7f) : api.int(0, 0x10ffff));
  return api;
}

// Runs `check` on `cases` generated inputs. Failures say which seed and case to replay.
function forAll(name, cases, generate, check) {
  const random = rng(SEED);
  for (let i = 0; i < cases; i++) {
    const input = generate(random);
    try {
      check(input, random);
    } catch (error) {
      const shown = typeof input === "string" ? input.slice(0, 200) : JSON.stringify(input)?.slice(0, 300);
      error.message = `[${name}] seed=${SEED} case=${i} input=${shown}\n${error.message}`;
      throw error;
    }
  }
}

async function forAllAsync(name, cases, generate, check) {
  const random = rng(SEED);
  for (let i = 0; i < cases; i++) {
    const input = generate(random);
    try {
      await check(input, random);
    } catch (error) {
      error.message = `[${name}] seed=${SEED} case=${i} input=${JSON.stringify(input)?.slice(0, 300)}\n${error.message}`;
      throw error;
    }
  }
}

const NASTY = ["", " ", "\t\n  ", "\u0000", "a\u0000b", "‮REV", "​‍﻿", "é".repeat(60), "👩‍💻🧪", "\ud800", "x\udc00y",
  "ACME", "P/N:", "P/N: ABC-1", "REV:", "REV=B", "SERIAL=SYN123", "SYN4471920", "S/N", "S/N:", ":", "...", "#", "مرحبا", "אבג", "  "];
const BIG = "A".repeat(10_000);
// Built once: the generators below would otherwise rebuild a 100,000-item reply for every case.
const HUGE_ARRAY_REPLY = `{"manufacturer":${JSON.stringify(Array.from({ length: 100_000 }, (_, i) => i))},"partNumber":[],"revision":[]}`;
const DEEP_REPLY = `{"manufacturer":${"[".repeat(5000)}${"]".repeat(5000)},"partNumber":[],"revision":[]}`;

function tokenList(random, size) {
  return Array.from({ length: size }, () => ({
    text: random.chance(0.6) ? random.pick(NASTY) : random.chance(0.004) ? BIG : random.string(12),
    confidence: random.chance(0.8) ? random.int(60, 100) : random.int(0, 59),
    ...(random.chance(0.7) && { bbox: { x0: random.int(0, 300), y0: random.int(0, 300), x1: random.int(0, 600), y1: random.int(0, 600) } }),
    ...(random.chance(0.5) && { lineIndex: random.int(0, 4) }),
  }));
}

const INDEX_POOL = ["0", "1", "2", "3", "-1", "-0", "0.5", "1.0", "1e0", "1e999", "NaN", "Infinity", "null", "true", '"1"', '"x"', "[]", "[0]", "{}",
  "9007199254740991", "9007199254740993", "4294967296", "-9007199254740991", "01"];

// Raw model reply text: valid shapes with mutations, wrong types, prototype keys, plain garbage.
function rawReply(random, tokenCount) {
  const roll = random.next();
  if (roll < 0.12) return random.string(random.pick([0, 5, 60]));
  if (roll < 0.18) return random.pick(["", "null", "[]", "{}", "{", "[[[[", "true", '"text"', "0", "[[0]]", "undefined", "NaN"]);
  if (roll < 0.22) return `{"__proto__":[0],"constructor":[1],"manufacturer":[0],"partNumber":[],"revision":[]}`;
  if (roll < 0.24) return `{"manufacturer":[0],"partNumber":[1],"revision":[2],"__proto__":{"polluted":true}}`;
  if (roll < 0.2605) return HUGE_ARRAY_REPLY;
  if (roll < 0.261) return DEEP_REPLY;
  const field = () => {
    const kind = random.next();
    if (kind < 0.55) {
      const n = random.int(0, 4);
      const start = random.int(0, Math.max(0, tokenCount));
      return `[${Array.from({ length: n }, (_, k) => random.chance(0.85) ? String(start + k) : random.pick(INDEX_POOL)).join(",")}]`;
    }
    if (kind < 0.85) return `[${Array.from({ length: random.int(0, 3) }, () => random.pick(INDEX_POOL)).join(",")}]`;
    return random.pick(INDEX_POOL);
  };
  const keys = [...fieldNames];
  if (random.chance(0.15)) keys.splice(random.int(0, 2), 1);
  if (random.chance(0.15)) keys.push(random.pick(["serial", "extra", "constructor", "__proto__", "toString", ""]));
  return `{${keys.map(key => `${JSON.stringify(key)}:${field()}`).join(",")}}`;
}

describe("model and cloud reply validation", () => {
  for (const redacted of [false, true]) {
    test(`validateProposal never throws anything but Error and only returns real token indices (${redacted ? "cloud second opinion" : "on device"})`, () => {
      const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join();
      forAll("validateProposal", 3000, random => {
        const size = random.pick([0, 1, 2, 5, 80, 81]);
        const tokens = tokenList(random, size);
        const allowed = random.chance(0.5) ? new Set(tokens.map((_, i) => i).filter(() => random.chance(0.8))) : undefined;
        return { tokens, allowed, raw: rawReply(random, size) };
      }, ({ tokens, allowed, raw }) => {
        let fields;
        try {
          fields = validateProposal(raw, tokens, allowed, { redacted });
        } catch (error) {
          assert.ok(error instanceof Error, "a failure must be an Error");
          assert.ok(typeof error.message === "string" && error.message.length > 0, "a failure needs a message");
          return;
        }
        assert.deepEqual(Object.keys(fields), fieldNames);
        const seen = new Set();
        for (const name of fieldNames) {
          const { indices, value } = fields[name];
          for (const index of indices) {
            assert.ok(Number.isSafeInteger(index) && index >= 0 && index < tokens.length && !Object.is(index, -0), `index ${index} must be a real token`);
            assert.ok(!seen.has(index), "no index twice");
            assert.ok(!allowed || allowed.has(index), "index must be allowed");
            seen.add(index);
          }
          assert.equal(value, indices.map(index => tokens[index].text).join(" "), "fields are rebuilt only from token text");
        }
      });
      assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(), protoBefore, "Object.prototype was not touched");
      assert.equal({}.polluted, undefined);
    });
  }

  test("a 100,000-item array and 5,000 levels of nesting fail fast with an Error", () => {
    const tokens = tokenList(rng(1), 10_000).map((token, i) => ({ ...token, text: `t${i}`, confidence: 99 }));
    const big = HUGE_ARRAY_REPLY;
    const started = Date.now();
    assert.throws(() => validateProposal(big, tokens, undefined), Error);
    assert.throws(() => validateProposal(DEEP_REPLY, tokens, undefined), Error);
    assert.ok(Date.now() - started < 2000, "no pathological slowdown");
  });

  test("the attempt loop never throws: every reply ends as a proposal or a defined failure", async () => {
    // The retry pause (500 ms) becomes immediate. setImmediate, because a 0 ms timer still costs ~15 ms on Windows.
    const fastClock = { setTimeout: (fn, ms) => (ms === 500 ? setImmediate(fn) : setTimeout(fn, ms)), clearTimeout: handle => clearTimeout(handle) };
    await forAllAsync("resilience.interpret", 1500, random => {
      const size = random.pick([0, 1, 3, 5, 80]);
      return { tokens: tokenList(random, size), size, mode: random.pick(["text", "text", "text", "throwText", "noResponse", "rejects", "weirdText"]), seedRaw: random.int(0, 1e9) };
    }, async ({ tokens, size, mode, seedRaw }) => {
      const random = rng(seedRaw);
      const generate = () => {
        if (mode === "rejects") return Promise.reject(random.pick([new Error("x"), undefined, null, "string", 7, { code: "unavailable" }]));
        if (mode === "noResponse") return Promise.resolve(random.pick([undefined, null, {}, { response: null }, { response: {} }]));
        if (mode === "throwText") return { response: { text() { throw new Error("no text"); } } };
        if (mode === "weirdText") return { response: { text: () => random.pick([undefined, null, 42, {}, []]) } };
        return { response: { text: () => rawReply(random, size), inferenceSource: random.pick(["on_device", "in_cloud", undefined]) } };
      };
      const result = await runAttempts(generate, {
        request: repair => repair,
        validate: raw => validateProposal(raw, tokens, undefined),
        timeoutMs: 2000, clock: fastClock,
      });
      assert.ok(["success", "failed", "timeout"].includes(result.kind), `kind ${result.kind}`);
      if (result.kind === "success") {
        for (const name of fieldNames) for (const index of result.fields[name].indices) assert.ok(index >= 0 && index < tokens.length);
      } else {
        assert.ok(result.kind === "timeout" || ["sdk", "invalid-output", "app-check"].includes(result.reason), `reason ${result.reason}`);
      }
    });
  });

  test("the full interpret() path: 0, 1, 80, 81 and 10,000 tokens end in a defined state", async () => {
    const make = count => Array.from({ length: count }, (_, i) => ({ text: "ACME", confidence: 99, bbox: { x0: i, y0: 0, x1: i + 1, y1: 5 }, lineIndex: 0 }));
    for (const [count, expected] of [[0, "failed"], [81, "capped"], [10_000, "capped"]]) {
      const model = modelStub(() => response('{"manufacturer":[0],"partNumber":[],"revision":[]}'));
      const result = await interpret(model, payloadFor(make(count)), { timeoutMs: 500, opId: 1, draftVersion: 1 });
      assert.equal(result.state, expected, `${count} tokens`);
    }
    for (const count of [1, MAX_PROMPT_TOKENS]) {
      const model = modelStub(() => response('{"manufacturer":[0],"partNumber":[],"revision":[]}'));
      const result = await interpret(model, payloadFor(make(count)), { timeoutMs: 500, opId: 1, draftVersion: 1 });
      assert.equal(result.state, "proposed", `${count} tokens`);
      assert.equal(result.proposal.manufacturer.value, "ACME");
    }
    // Only catalog-like tokens are offered to the model (others are redacted), and low-confidence ones never are.
    const low = make(10_000).map(token => ({ ...token, confidence: 10 }));
    const model = modelStub(() => response("{}"));
    assert.equal((await interpret(model, payloadFor(low), { timeoutMs: 500, opId: 1, draftVersion: 1 })).state, "failed");
  });

  test("garbage replies through interpret() end in failed, never a throw", async () => {
    for (const raw of ["not json", '{"manufacturer":[99],"partNumber":[],"revision":[]}', "{".repeat(100)]) {
      const model = modelStub(() => response(raw));
      const result = await interpret(model, payloadFor([{ text: "ACME", confidence: 99 }]), { timeoutMs: 2000, opId: 1, draftVersion: 1 });
      assert.equal(result.state, "failed", raw.slice(0, 20));
    }
  });
});

describe("OCR token lists", () => {
  test("normalizing, redacting and building payloads never throws, and output text only comes from input text", () => {
    forAll("tokens", 2000, random => tokenList(random, random.pick([0, 1, 2, 5, 80, 81])), tokens => {
      const normalized = normalizeTokens(tokens);
      for (const token of normalized) {
        assert.equal(typeof token.text, "string");
        assert.ok(tokens.some(original => original.text.includes(token.text) || original.text.trim().includes(token.text)), "token text comes from an input token");
      }
      const entries = preparePromptTokens(normalized);
      assert.ok(entries === null || entries.length <= MAX_PROMPT_TOKENS);
      const { tokens: shareable, removed } = buildShareableTokens(tokens);
      assert.ok(Array.isArray(shareable) && Array.isArray(removed));
      const payload = makePrivatePayload(new Blob(["x"]), tokens);
      const shared = makeShareablePayload(payload);
      assert.equal(shared.crop, null);
      for (const token of shared.tokens) assert.ok(normalized.some(original => original.text === token.text), "shareable tokens are allowlisted input tokens");
    });
  });

  test("10,000 tokens of every nasty kind finish quickly", () => {
    for (const text of [":", "...", " ", "\u0000", "é", "👩‍💻", "\ud800", "SERIAL", "P/N:"]) {
      const tokens = Array.from({ length: 10_000 }, () => ({ text, confidence: 99 }));
      const started = Date.now();
      normalizeTokens(tokens);
      buildShareableTokens(tokens);
      const ms = Date.now() - started;
      assert.ok(ms < 1500, `10,000 tokens of ${JSON.stringify(text)} took ${ms} ms`);
    }
  });

  test("10,000-character tokens and whole-label cases do not throw", () => {
    const tokens = [BIG, " ".repeat(10_000), "​".repeat(10_000), "é".repeat(5000), "\ud800".repeat(5000)].map(text => ({ text, confidence: 99 }));
    assert.doesNotThrow(() => buildShareableTokens(tokens));
    assert.doesNotThrow(() => makeShareablePayload(makePrivatePayload(new Blob(["x"]), tokens)));
  });
});

describe("catalog normalizing and matching", () => {
  const rows = random => Array.from({ length: random.int(0, 6) }, () => ({
    manufacturer: random.string(3, "AB0O8 "), partNumber: random.string(4, "SZ25G6 -"), revision: random.string(2, "B8CI1L ")
  }));

  test("normalize and skeleton never throw on any Unicode, are deterministic, and skeleton is idempotent", () => {
    forAll("normalize/skeleton", 4000, random => random.string(40), text => {
      assert.equal(normalize(text), normalize(text));
      assert.equal(skeleton(text), skeleton(text));
      assert.equal(skeleton(skeleton(text)), skeleton(text), "skeleton is idempotent");
      assert.equal(normalize(normalize(text)), normalize(normalize(text)));
    });
  });

  test("a bucket with more than one row is never UNIQUE; UNIQUE only on an exact normalized match; empty never matches", () => {
    forAll("matcher", 3000, random => ({ catalog: rows(random), read: { manufacturer: random.string(3, "AB0O8 a"), partNumber: random.string(4, "SZ25G6 -sz"), revision: random.string(2, "B8CI1L bi") } }),
      ({ catalog, read }) => {
        const match = createCatalogMatcher(catalog);
        const result = match(read);
        assert.deepEqual(match(read), result, "deterministic");
        const fields = [read.manufacturer, read.partNumber, read.revision].map(normalize);
        if (fields.some(value => !value)) {
          assert.equal(result.kind, "NONE", "an empty field never matches");
          return;
        }
        if (result.kind === "AMBIGUOUS") assert.ok(result.candidates.length > 1);
        if (result.kind === "UNIQUE") {
          assert.equal(result.candidates.length, 1);
          const row = result.candidates[0];
          assert.deepEqual([row.manufacturer, row.partNumber, row.revision].map(normalize), fields, "UNIQUE only on an exact normalized match");
        }
        if (result.kind === "NEEDS_REVIEW") assert.ok(result.catalogRow);
        const bucket = catalog.filter(row => [row.manufacturer, row.partNumber, row.revision].map(value => skeleton(normalize(value))).join("\u0000") === fields.map(skeleton).join("\u0000"));
        if (bucket.length > 1) assert.notEqual(result.kind, "UNIQUE");
        if (bucket.length === 0) assert.equal(result.kind, "NONE");
      });
  });

  test("candidatesFor matches the matcher's bucket and never mutates its input", () => {
    forAll("candidatesFor", 2000, random => ({ catalog: rows(random), read: { manufacturer: random.string(3, "AB0O8 "), partNumber: random.string(4, "SZ25G6 -"), revision: random.string(2, "B8CI1L ") } }), ({ catalog, read }) => {
      const before = JSON.stringify([catalog, read]);
      const found = candidatesFor(read, catalog);
      assert.equal(JSON.stringify([catalog, read]), before);
      const result = createCatalogMatcher(catalog)(read);
      const expected = result.kind === "AMBIGUOUS" ? result.candidates.length : result.kind === "NONE" ? 0 : 1;
      assert.equal(found.length, expected);
    });
  });
});

describe("canonical JSON and payloadHash", () => {
  function randomValue(random, depth = 0) {
    const roll = random.next();
    if (depth > 3 || roll < 0.35) return random.pick([null, true, false, random.int(-1000, 1000), random.string(8), random.string(4, NASTY)]);
    if (roll < 0.6) return Array.from({ length: random.int(0, 4) }, () => randomValue(random, depth + 1));
    return Object.fromEntries(Array.from({ length: random.int(0, 5) }, () => [random.string(5, "abcABé😀_-"), randomValue(random, depth + 1)]));
  }
  const shuffled = (value, random) => {
    if (Array.isArray(value)) return value.map(item => shuffled(item, random));
    if (value && typeof value === "object") {
      const entries = Object.entries(value).map(([k, v]) => [k, shuffled(v, random)]);
      for (let i = entries.length - 1; i > 0; i--) { const j = random.int(0, i); [entries[i], entries[j]] = [entries[j], entries[i]]; }
      return Object.fromEntries(entries);
    }
    return value;
  };

  test("shuffled key order gives the same canonical JSON and the same hash", async () => {
    await forAllAsync("canonical order", 2000, random => ({ value: randomValue(random), seed: random.int(0, 1e9) }), async ({ value, seed }) => {
      const other = shuffled(value, rng(seed));
      assert.equal(canonicalJson(other), canonicalJson(value));
      assert.equal(JSON.parse(canonicalJson(value)) !== undefined, true, "canonical output is valid JSON");
      assert.equal(await payloadHash({ a: value }), await payloadHash({ a: other }));
    });
  });

  test("floats, undefined, functions, symbols, bigint, class instances, NaN, Infinity and 2^53 are rejected with a TypeError", () => {
    for (const bad of [0.5, -1.25, NaN, Infinity, -Infinity, 2 ** 53, -(2 ** 53), 1e21, undefined, () => 1, Symbol("x"), 10n, new Date(), new Map(), /x/, { a: undefined }, [undefined], { a: 1.5 }, [[0.1]]]) {
      assert.throws(() => canonicalJson(bad), TypeError, String(bad));
    }
    assert.equal(canonicalJson(2 ** 53 - 1), "9007199254740991");
  });

  test("a cycle is rejected with a clear TypeError, not a stack overflow", () => {
    const loop = { a: [1] };
    loop.a.push(loop);
    assert.throws(() => canonicalJson(loop), error => error instanceof TypeError && /cyclic/i.test(error.message));
    const self = []; self.push(self);
    assert.throws(() => canonicalJson(self), error => error instanceof TypeError && /cyclic/i.test(error.message));
    let deep = [];
    for (let i = 0; i < 100_000; i++) deep = [deep];
    assert.throws(() => canonicalJson(deep), error => error instanceof TypeError && /deep/i.test(error.message));
  });

  test("a sparse array is rejected, not written as invalid JSON", () => {
    assert.throws(() => canonicalJson([, 1]), TypeError); // eslint-disable-line no-sparse-arrays -- the sparse array is the point of this test
    assert.throws(() => canonicalJson(new Array(3)), TypeError);
  });

  test("-0 is written as 0, as the contract says", () => {
    assert.equal(canonicalJson([-0, 0]), "[0,0]");
  });

  test("hashedFields drops exactly the excluded keys and does not mutate", () => {
    forAll("hashedFields", 1000, random => Object.fromEntries(["receivedAt", "actorUid", "payloadHash", "a", "b"].filter(() => random.chance(0.6)).map(k => [k, random.int(0, 9)])), input => {
      const before = JSON.stringify(input);
      const out = hashedFields(input);
      assert.equal(JSON.stringify(input), before);
      assert.ok(!("receivedAt" in out) && !("actorUid" in out) && !("payloadHash" in out));
    });
  });
});

describe("builders and models take any input without throwing or mutating", () => {
  const junk = random => random.pick([undefined, null, 0, -1, 1.5, NaN, "", "x", "x".repeat(100), [], [1, "a"], {}, { revision: "x" }, { itemId: 1 }, true, Symbol.iterator, () => 1, NASTY[random.int(0, NASTY.length - 1)]]);
  const maybe = (random, value) => (random.chance(0.75) ? value : junk(random));

  test("buildObservation returns a row or throws an Error; the input is untouched", async () => {
    await forAllAsync("buildObservation", 2500, random => ({
      item: maybe(random, { itemId: "item-1", revision: random.int(-2, 20), catalogVersion: "v1" }),
      actorUid: maybe(random, "uid"), wid: maybe(random, "demo"),
      fields: maybe(random, { manufacturer: maybe(random, random.string(70)), partNumber: maybe(random, random.string(50)), revision: maybe(random, random.string(15)) }),
      tokenRefs: maybe(random, Array.from({ length: random.pick([0, 3, 80, 81]) }, () => maybe(random, random.int(0, 99)))),
      matchResult: maybe(random, random.pick(["UNIQUE", "NONE", "BAD"])), engine: maybe(random, random.pick(["manual", "on_device", "x"])),
      modelId: maybe(random, "manual"), opId: maybe(random, "op-1"),
    }), async input => {
      const before = JSON.stringify(input, (_, v) => (typeof v === "function" || typeof v === "symbol" ? String(v) : v));
      try {
        const row = await buildObservation(input);
        assert.match(row.payloadHash, /^[0-9a-f]{64}$/);
        assert.ok(row.observation.manufacturer.length <= 60 && row.observation.partNumber.length <= 40 && row.observation.revision.length <= 12, "limits hold");
        assert.ok(row.observation.tokenRefs.length <= 80);
      } catch (error) {
        assert.ok(error instanceof Error && error.message, "a refusal is an Error with a message");
      }
      assert.equal(JSON.stringify(input, (_, v) => (typeof v === "function" || typeof v === "symbol" ? String(v) : v)), before);
    });
  });

  test("commandIdFor returns 32 hex characters or throws an Error; the input is untouched", async () => {
    await forAllAsync("commandIdFor", 2500, random => ({
      wid: maybe(random, "demo"), itemId: maybe(random, "item-1"), opId: maybe(random, "op"), decidedPartId: maybe(random, "p01"),
      expectedItemRevision: maybe(random, random.int(0, 20)),
    }), async input => {
      const before = JSON.stringify(input, (_, v) => (typeof v === "function" || typeof v === "symbol" ? String(v) : v));
      try {
        assert.match(await commandIdFor(input), /^[0-9a-f]{32}$/);
      } catch (error) {
        assert.ok(error instanceof Error);
      }
      assert.equal(JSON.stringify(input, (_, v) => (typeof v === "function" || typeof v === "symbol" ? String(v) : v)), before);
    });
  });

  test("buildReviewModel and candidatesFor never throw and never mutate", () => {
    const timestamp = random => random.pick([undefined, null, 5, "x", new Date(random.int(0, 1e12)), { toMillis: () => random.int(0, 1e12) }, { toMillis: () => NaN }]);
    forAll("buildReviewModel", 2500, random => ({
      item: maybe(random, { itemId: "item-1", revision: maybe(random, random.int(0, 12)), catalogVersion: maybe(random, "v1") }),
      observations: maybe(random, Array.from({ length: random.int(0, 6) }, () => maybe(random, {
        opId: maybe(random, `op-${random.int(0, 3)}`), actorUid: maybe(random, "u"), baseRevision: maybe(random, random.int(0, 12)),
        receivedAt: timestamp(random), manufacturer: maybe(random, random.string(8)), partNumber: maybe(random, "PSU-0X4F-750"), revision: maybe(random, "B"),
        catalogVersion: maybe(random, "v1"),
      }))),
      decisions: maybe(random, Array.from({ length: random.int(0, 3) }, () => maybe(random, { opId: maybe(random, `op-${random.int(0, 3)}`) }))),
      parts: maybe(random, Array.from({ length: random.int(0, 5) }, () => maybe(random, { id: "p", manufacturer: "ACME", partNumber: maybe(random, "PSU-0X4F-750"), revision: maybe(random, random.pick(["B", "8"])) }))),
      uid: maybe(random, "u"),
    }), input => {
      const clone = list => JSON.stringify(list, (_, v) => (typeof v === "function" || typeof v === "symbol" ? String(v) : typeof v === "number" && Number.isNaN(v) ? "NaN" : v));
      const before = clone(input);
      const rows = buildReviewModel(input);
      assert.ok(Array.isArray(rows));
      for (const row of rows) {
        assert.equal(typeof row.canApprove, "boolean");
        assert.ok(row.canApprove === (row.reason === null));
        assert.ok(Array.isArray(row.candidates));
      }
      assert.equal(clone(input), before);
      assert.ok(Array.isArray(candidatesFor(input.observations?.[0], input.parts)) );
    });
  });
});
