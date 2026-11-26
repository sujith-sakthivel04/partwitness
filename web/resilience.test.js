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
