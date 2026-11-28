import assert from "node:assert/strict";
import test from "node:test";
import { validateProposal } from "./label-fields.js";
import { interpret, TimeoutError, withTimeout } from "./resilience.js";

function fakeClock() {
  const timers = new Map();
  let now = 0;
  let id = 0;
  return {
    setTimeout(callback, ms) {
      timers.set(++id, { callback, at: now + ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    now: () => now,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await new Promise(setImmediate);
        const next = [...timers].sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next || next[1].at > end) break;
        const [key, { callback, at }] = next;
        now = at;
        timers.delete(key);
        callback();
      }
      now = end;
    },
  };
}

const reply = raw => ({ response: { text: () => raw, inferenceSource: "on_device" } });
const tokens = [{ text: "ACME" }];
const validRaw = '{"manufacturer":[0],"partNumber":[],"revision":[]}';
const options = clock => ({ clock, request: repair => repair, validate: raw => validateProposal(raw, tokens) });

test("withTimeout rejects at the default deadline with a TimeoutError", async () => {
  const clock = fakeClock();
  const pending = withTimeout(new Promise(() => {}), undefined, clock);
  const rejected = assert.rejects(pending, TimeoutError);
  await clock.advance(6000);
  await rejected;
});

test("a hung SDK call returns a timeout at 6 s without retrying or waiting for settlement", async () => {
  const clock = fakeClock();
  let calls = 0;
  let result;
  let releaseCall;
  const model = {
    generate() {
      calls++;
      return new Promise(resolve => { releaseCall = resolve; });
    },
  };
  const work = interpret(model.generate.bind(model), options(clock)).then(value => { result = value; });
  await clock.advance(5999);
  assert.equal(result, undefined);
  await clock.advance(1);
  await work;
  assert.equal(result.kind, "timeout");
  let stale = true;
  result.settled.then(() => { stale = false; });
  await clock.advance(1000);
  assert.equal(stale, true);
  releaseCall(reply(validRaw));
  await result.settled;
  assert.equal(stale, false);
  assert.equal(calls, 1);
});

test("invalid then valid retries after 500 ms on the same instance", async () => {
  const clock = fakeClock();
  const requests = [];
  const model = {
    generate(repair) {
      assert.equal(this, model);
      requests.push(repair);
      return reply(repair ? validRaw : "invalid");
    },
  };
  const work = interpret(model.generate.bind(model), options(clock));
  await clock.advance(499);
  assert.deepEqual(requests, [false]);
  await clock.advance(1);
  assert.deepEqual(requests, [false, true]);
  assert.deepEqual(await work, { kind: "success", fields: validateProposal(validRaw, tokens), raw: validRaw, source: "on_device" });
});

test("invalid twice returns a failure state and the last raw response", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret(() => reply(`invalid ${++calls}`), options(clock));
  await clock.advance(500);
  const result = await work;
  assert.equal(result.kind, "failed");
  assert.equal(result.reason, "invalid-output");
  assert.equal(result.raw, "invalid 2");
  assert.equal(calls, 2);
});

test("a thrown SDK error gets one retry after 500 ms", async () => {
  const clock = fakeClock();
  let calls = 0;
  const model = { async generate() {
    assert.equal(this, model);
    if (++calls === 1) throw new Error("SDK failure");
    return reply(validRaw);
  } };
  const work = interpret(model.generate.bind(model), options(clock));
  await clock.advance(499);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal((await work).kind, "success");
  assert.equal(calls, 2);
});

test("the retry shares the first attempt's deadline", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret(() => {
    return ++calls === 1
      ? new Promise(resolve => clock.setTimeout(() => resolve(reply("invalid")), 5000))
      : new Promise(() => {});
  }, options(clock));
  await clock.advance(6000);
  assert.equal((await work).kind, "timeout");
  assert.equal(calls, 2);
});

test("response text errors retry and never retain an earlier attempt's output", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret(() => ++calls === 1 ? reply("first invalid reply") : {
    response: { text() { throw new Error("SDK text failed"); } },
  }, options(clock));
  await clock.advance(500);
  const result = await work;
  assert.equal(result.kind, "failed");
  assert.equal(result.reason, "sdk");
  assert.equal(result.raw, undefined);
  assert.equal(result.source, undefined);
  assert.equal(calls, 2);
});

test("a first response text error is retried with the real validator", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret(() => ++calls === 1 ? {
    response: { text() { throw new Error("SDK text failed"); } },
  } : reply(validRaw), options(clock));
  await clock.advance(500);
  assert.deepEqual((await work).fields, validateProposal(validRaw, tokens));
  assert.equal(calls, 2);
});

test("a stale SDK rejection settles the timeout lock without another attempt", async () => {
  const clock = fakeClock();
  let rejectCall;
  let calls = 0;
  const work = interpret(() => {
    calls++;
    return new Promise((_, reject) => { rejectCall = reject; });
  }, options(clock));
  await clock.advance(6000);
  const result = await work;
  assert.equal(result.kind, "timeout");
  rejectCall(new Error("stale SDK failure"));
  await result.settled;
  assert.equal(calls, 1);
});

test("the first attestation rejection still gets one recovery if it follows a normal retry", async () => {
  const clock = fakeClock();
  let calls = 0;
  let refreshes = 0;
  const work = interpret(() => {
    if (++calls === 1) return reply("invalid");
    throw Object.assign(new Error("App Check verification failed."), { code: "app-check/rejected" });
  }, { ...options(clock), refreshAppCheck: async () => { refreshes++; } });
  await clock.advance(500);
  assert.equal((await work).reason, "app-check");
  assert.equal(refreshes, 1);
  assert.equal(calls, 3);
});

test("a call that fails after the timeout reports its error through `failure`, and `settled` still resolves", async () => {
  const clock = fakeClock();
  let rejectCall;
  const work = interpret(() => new Promise((_, reject) => { rejectCall = reject; }), options(clock));
  await clock.advance(6000);
  const result = await work;
  assert.equal(result.kind, "timeout");
  const boom = new Error("late SDK failure");
  rejectCall(boom);
  await result.settled;
  assert.equal(await result.failure, boom);
});

test("a call that succeeds after the timeout has no failure, and one that rejects with nothing still gets an error", async () => {
  const clock = fakeClock();
  let settleCall;
  const work = interpret(() => new Promise(resolve => { settleCall = resolve; }), options(clock));
  await clock.advance(6000);
  const result = await work;
  settleCall(undefined);
  assert.equal(await result.failure, null);
  const clock2 = fakeClock();
  let rejectCall;
  const work2 = interpret(() => new Promise((_, reject) => { rejectCall = reject; }), options(clock2));
  await clock2.advance(6000);
  const result2 = await work2;
  rejectCall(undefined);
  assert.ok((await result2.failure) instanceof Error);
});

// ---- per-attempt mode (the cloud second opinion): each attempt has its own deadline and is aborted at it ----------------------------
const per = clock => ({ ...options(clock), perAttempt: true, timeoutMs: 8000 });
// A request that honors the abort signal the way fetch does: it rejects with the signal's reason.
const abortable = signal => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
const appCheckError = () => Object.assign(new Error("App Check verification failed."), { code: "app-check/rejected" });

test("per attempt: the deadline aborts the request with the default AbortError reason, and the timeout is final", async () => {
  const clock = fakeClock();
  const signals = [];
  const work = interpret((_repair, { signal }) => { signals.push(signal); return abortable(signal); }, per(clock));
  await clock.advance(7999);
  assert.equal(signals[0].aborted, false);
  await clock.advance(1);
  const result = await work;
  assert.equal(result.kind, "timeout");
  assert.equal(result.aborted, true);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[0].reason?.name, "AbortError", "any other reason makes @firebase/ai fall back to the uncancellable on-device call");
  assert.deepEqual(result.attemptMs, [8000]);
  await clock.advance(120000);
  assert.equal(signals.length, 1, "a timeout starts no further attempt");
  await result.settled;
  assert.equal(await result.failure, null, "our own abort is not reported as a model error");
});

test("per attempt: an invalid answer then a successful retry, each attempt with its own 8 s", async () => {
  const clock = fakeClock();
  const signals = [];
  let calls = 0;
  const reply7s = raw => new Promise(resolve => clock.setTimeout(() => resolve(reply(raw)), 7000));
  const work = interpret((_repair, { signal }) => { signals.push(signal); return reply7s(++calls === 1 ? "invalid" : validRaw); }, per(clock));
  await clock.advance(7000);
  await clock.advance(499);
  assert.equal(calls, 1, "the retry waits 500 ms");
  await clock.advance(1);
  assert.equal(calls, 2);
  await clock.advance(7000);
  const result = await work;
  assert.equal(result.kind, "success", "14.5 s in all, which a single 8 s budget could not allow");
  assert.deepEqual(result.fields, validateProposal(validRaw, tokens));
  assert.deepEqual(result.attemptMs, [7000, 7000]);
  assert.deepEqual(signals.map(signal => signal.aborted), [false, false]);
});

test("per attempt: the retry that times out reports that the first answer was unusable, and is not retried again", async () => {
  const clock = fakeClock();
  const signals = [];
  let calls = 0;
  const work = interpret((_repair, { signal }) => { signals.push(signal); return ++calls === 1 ? reply("invalid") : abortable(signal); }, per(clock));
  await clock.advance(500);
  await clock.advance(8000);
  const result = await work;
  assert.equal(result.kind, "timeout");
  assert.equal(result.after, "invalid-output");
  assert.equal(calls, 2);
  assert.deepEqual(signals.map(signal => signal.aborted), [false, true]);
  await clock.advance(60000);
  assert.equal(calls, 2);
});

test("per attempt: only an unusable answer is retried (not an SDK error)", async () => {
  const clock = fakeClock();
  let calls = 0;
  const result = await interpret(async () => { calls++; throw new Error("SDK failure"); }, per(clock));
  assert.equal(result.kind, "failed");
  assert.equal(result.reason, "sdk");
  await clock.advance(60000);
  assert.equal(calls, 1);
});

test("per attempt: a cancel (Reset) during the request aborts it and starts nothing else", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  const signals = [];
  const work = interpret((_repair, { signal }) => { signals.push(signal); return abortable(signal); }, { ...per(clock), signal: reset.signal });
  await clock.advance(1000);
  reset.abort();
  const result = await work;
  assert.equal(result.kind, "cancelled");
  assert.equal(result.aborted, true);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[0].reason?.name, "AbortError");
  await clock.advance(120000);
  assert.equal(signals.length, 1);
  await result.settled;
  assert.equal(await result.failure, null);
});

test("per attempt: a cancel during the retry pause starts no second attempt", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  let calls = 0;
  const work = interpret(() => { calls++; return reply("invalid"); }, { ...per(clock), signal: reset.signal });
  await clock.advance(100);
  reset.abort();
  const result = await work;
  assert.equal(result.kind, "cancelled");
  assert.equal(result.after, "invalid-output");
  assert.equal(result.settled, undefined, "no request was in flight");
  await clock.advance(120000);
  assert.equal(calls, 1);
});

test("per attempt: an already-cancelled signal sends nothing", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  reset.abort();
  let calls = 0;
  const result = await interpret(() => { calls++; return reply(validRaw); }, { ...per(clock), signal: reset.signal });
  assert.equal(result.kind, "cancelled");
  assert.equal(calls, 0);
});

test("per attempt: a cancel while the attestation refreshes starts no further attempt", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  let calls = 0;
  const result = await interpret(() => { calls++; throw appCheckError(); }, {
    ...per(clock), signal: reset.signal, refreshAppCheck: async () => { reset.abort(); },
  });
  assert.equal(result.kind, "cancelled");
  assert.equal(calls, 1);
});

test("per attempt: a late completion is never read, whether it would have been valid or not", async () => {
  for (const late of [reply(validRaw), reply("invalid"), { response: { text() { throw new Error("must not be read"); } } }]) {
    const clock = fakeClock();
    let release;
    let calls = 0;
    const work = interpret(() => { calls++; return new Promise(resolve => { release = resolve; }); }, per(clock)); // ignores the abort
    await clock.advance(8000);
    const result = await work;
    assert.equal(result.kind, "timeout");
    release(late);
    await result.settled;
    await clock.advance(60000);
    assert.equal(result.kind, "timeout");
    assert.equal(result.fields, undefined);
    assert.equal(calls, 1, "a late invalid answer is not retried");
    assert.equal(await result.failure, null);
  }
});

test("per attempt: a call that cannot be cancelled keeps `settled` pending, and its own later failure is still reported through `failure`", async () => {
  const clock = fakeClock();
  let fail;
  const work = interpret(() => new Promise((_, reject) => { fail = reject; }), per(clock));
  await clock.advance(8000);
  const result = await work;
  let settled = false;
  result.settled.then(() => { settled = true; });
  await clock.advance(5000);
  assert.equal(settled, false, "an uncancellable call keeps `settled` pending");
  const boom = new Error("the call failed by itself");
  fail(boom);
  await result.settled;
  assert.equal(await result.failure, boom);
});

test("the original shared-deadline path is unchanged: no control object is passed and no per-attempt fields appear", async () => {
  const clock = fakeClock();
  const seen = [];
  const result = await interpret((repair, control) => { seen.push(control); return reply(validRaw); }, options(clock));
  assert.deepEqual(seen, [undefined]);
  assert.deepEqual(result, { kind: "success", fields: validateProposal(validRaw, tokens), raw: validRaw, source: "on_device" });
});

// ---- per attempt: at most two generation attempts, and a hard ceiling that includes the attestation refresh -------------------------
const CEILING = 2 * 8000 + 500; // 16.5 s: two 8 s attempts and one 500 ms pause
const refreshCounter = () => { const counter = { count: 0, fn: async () => { counter.count++; } }; return counter; };

test("per attempt: an invalid first answer then an attestation rejection on the retry makes no third attempt and no refresh", async () => {
  const clock = fakeClock();
  const refresh = refreshCounter();
  let calls = 0;
  const work = interpret(() => { if (++calls === 1) return reply("invalid"); throw appCheckError(); }, { ...per(clock), refreshAppCheck: refresh.fn });
  await clock.advance(500);
  const result = await work;
  assert.equal(result.kind, "failed");
  assert.equal(result.reason, "app-check", "the second rejection is returned, not retried");
  await clock.advance(120000);
  assert.equal(calls, 2, "two generation attempts, never three");
  assert.equal(refresh.count, 0, "no refresh when no attempt is left to use it");
});

test("per attempt: a first attestation rejection gets one refresh and exactly one more attempt, whose unusable answer is not retried", async () => {
  const clock = fakeClock();
  const refresh = refreshCounter();
  let calls = 0;
  const work = interpret(() => { if (++calls === 1) throw appCheckError(); return reply("invalid"); }, { ...per(clock), refreshAppCheck: refresh.fn });
  const result = await work;
  assert.equal(result.kind, "failed");
  assert.equal(result.reason, "invalid-output");
  await clock.advance(120000);
  assert.equal(calls, 2);
  assert.equal(refresh.count, 1);
});

test("per attempt: two attestation rejections in a row stop after one refresh and two attempts", async () => {
  const clock = fakeClock();
  const refresh = refreshCounter();
  let calls = 0;
  const result = await interpret(() => { calls++; throw appCheckError(); }, { ...per(clock), refreshAppCheck: refresh.fn });
  assert.equal(result.reason, "app-check");
  await clock.advance(120000);
  assert.equal(calls, 2);
  assert.equal(refresh.count, 1);
});

test("per attempt: a slow rejection, a slow refresh and a hanging second attempt still end by the 16.5 s ceiling", async () => {
  const clock = fakeClock();
  let calls = 0;
  const signals = [];
  let endedAt;
  const work = interpret((_repair, { signal }) => {
    signals.push(signal);
    if (++calls === 1) return new Promise((_, reject) => clock.setTimeout(() => reject(appCheckError()), 7000));
    return abortable(signal);
  }, { ...per(clock), refreshAppCheck: () => new Promise(resolve => clock.setTimeout(resolve, 6000)) }).then(result => { endedAt = clock.now(); return result; });
  await clock.advance(120000);
  const result = await work;
  assert.equal(result.kind, "timeout");
  assert.equal(calls, 2);
  assert.ok(endedAt <= CEILING, `ended at ${endedAt} ms, ceiling ${CEILING} ms`);
  assert.equal(endedAt, CEILING, "the second attempt got only what the ceiling left (3.5 s), not a fresh 8 s");
  assert.equal(signals[1].aborted, true);
});

test("per attempt: an attestation refresh that never ends is cut off at its bound, and nothing follows it", async () => {
  const clock = fakeClock();
  let calls = 0;
  let endedAt;
  const work = interpret(() => { calls++; throw appCheckError(); }, { ...per(clock), refreshAppCheck: () => new Promise(() => {}) })
    .then(result => { endedAt = clock.now(); return result; });
  await clock.advance(120000);
  const result = await work;
  assert.equal(result.reason, "app-check", "the original rejection is returned");
  assert.equal(endedAt, 8000, "bounded by one attempt's time, not left hanging");
  assert.equal(calls, 1);
});

test("per attempt: Reset during an attestation refresh that never ends returns promptly and sends nothing", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  let calls = 0;
  let refreshStarted = 0;
  let finishRefresh;
  const work = interpret(() => { calls++; throw appCheckError(); }, {
    ...per(clock), signal: reset.signal, refreshAppCheck: () => { refreshStarted++; return new Promise(resolve => { finishRefresh = resolve; }); },
  });
  await clock.advance(100);
  assert.equal(refreshStarted, 1, "the refresh is under way");
  reset.abort();
  const outcome = await Promise.race([work, new Promise(resolve => setImmediate(() => resolve("still waiting")))]);
  assert.notEqual(outcome, "still waiting", "Reset does not wait for the refresh or its 8 s bound");
  assert.equal(outcome.kind, "cancelled");
  finishRefresh(); // the refresh finishes later on its own
  await clock.advance(120000);
  assert.equal(calls, 1, "a refresh that finishes after Reset starts no request");
});

test("per attempt: an attestation refresh that fails returns the rejection and starts nothing", async () => {
  const clock = fakeClock();
  let calls = 0;
  const result = await interpret(() => { calls++; throw appCheckError(); }, { ...per(clock), refreshAppCheck: async () => { throw new Error("refresh failed"); } });
  assert.equal(result.reason, "app-check");
  await clock.advance(120000);
  assert.equal(calls, 1);
});

test("per attempt: no outcome sequence can exceed two generation attempts or the 16.5 s ceiling", async () => {
  const outcomes = ["invalid", "app-check", "sdk-error", "valid", "hang", "slow-invalid"];
  const sequences = outcomes.flatMap(a => outcomes.flatMap(b => outcomes.map(c => [a, b, c])));
  let checked = 0;
  for (const sequence of sequences) {
    for (const refreshMode of ["fast", "slow", "never"]) {
      const clock = fakeClock();
      let calls = 0;
      let refreshes = 0;
      let endedAt;
      const generate = (_repair, { signal }) => {
        const kind = sequence[Math.min(calls++, sequence.length - 1)];
        if (kind === "invalid") return reply("invalid");
        if (kind === "valid") return reply(validRaw);
        if (kind === "app-check") throw appCheckError();
        if (kind === "sdk-error") throw new Error("SDK failure");
        if (kind === "slow-invalid") return new Promise(resolve => clock.setTimeout(() => resolve(reply("invalid")), 7900));
        return abortable(signal); // hang
      };
      const refreshAppCheck = () => {
        refreshes++;
        if (refreshMode === "fast") return Promise.resolve();
        if (refreshMode === "slow") return new Promise(resolve => clock.setTimeout(resolve, 6000));
        return new Promise(() => {});
      };
      const work = interpret(generate, { ...per(clock), refreshAppCheck }).then(result => { endedAt = clock.now(); return result; });
      await clock.advance(200000);
      await work;
      const label = `${sequence.join(">")} refresh ${refreshMode}`;
      assert.ok(calls <= 2, `${label}: ${calls} generation attempts`);
      assert.ok(endedAt <= CEILING, `${label}: ended at ${endedAt} ms`);
      assert.ok(refreshes <= 1, `${label}: ${refreshes} refreshes`);
      checked++;
    }
  }
  assert.equal(checked, 6 * 6 * 6 * 3);
});

// ---- DIAGNOSTIC single-attempt mode (hosted cloud diagnostic): one request, up to timeoutMs, no app retry ------------------------------
const single = clock => ({ ...options(clock), perAttempt: true, singleAttempt: true, timeoutMs: 30000 });

test("single attempt: a request that answers at 29.9 s is used (the 16.5 s ceiling does not apply), and one request is made", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret((_repair, { signal }) => new Promise((resolve, reject) => {
    calls++;
    signal.addEventListener("abort", () => reject(signal.reason));
    clock.setTimeout(() => resolve(reply(validRaw)), 29900);
  }), single(clock));
  await clock.advance(29900);
  const result = await work;
  assert.equal(result.kind, "success");
  assert.equal(calls, 1);
  assert.deepEqual(result.attemptMs, [29900]);
});

test("single attempt: the deadline is 30 s, it aborts with the default reason, and nothing follows it", async () => {
  const clock = fakeClock();
  const signals = [];
  const work = interpret((_repair, { signal }) => { signals.push(signal); return abortable(signal); }, single(clock));
  await clock.advance(29999);
  assert.equal(signals[0].aborted, false);
  await clock.advance(1);
  const result = await work;
  assert.equal(result.kind, "timeout");
  assert.equal(result.aborted, true);
  assert.equal(signals[0].reason?.name, "AbortError");
  assert.deepEqual(result.attemptMs, [30000]);
  await clock.advance(120000);
  assert.equal(signals.length, 1);
});

test("single attempt: an unusable answer or an App Check rejection is returned as it is, with no retry and no refresh", async () => {
  for (const [label, thrower, kind, reason] of [
    ["unusable answer", () => reply("invalid"), "failed", "invalid-output"],
    ["App Check rejection", () => { throw appCheckError(); }, "failed", "app-check"],
  ]) {
    const clock = fakeClock();
    let calls = 0;
    let refreshes = 0;
    const result = await interpret(async () => { calls++; return thrower(); }, { ...single(clock), refreshAppCheck: async () => { refreshes++; } });
    assert.equal(result.kind, kind, label);
    assert.equal(result.reason, reason, label);
    await clock.advance(120000);
    assert.equal(calls, 1, `${label}: one generation attempt`);
    assert.equal(refreshes, 0, `${label}: no attestation refresh`);
  }
});

test("single attempt: a cancel (Reset) still stops it at once and a late answer is never read", async () => {
  const clock = fakeClock();
  const reset = new AbortController();
  let calls = 0;
  const work = interpret((_repair, { signal }) => { calls++; return abortable(signal); }, { ...single(clock), signal: reset.signal });
  await clock.advance(5000);
  reset.abort();
  const result = await work;
  assert.equal(result.kind, "cancelled");
  await clock.advance(120000);
  assert.equal(calls, 1);
});
