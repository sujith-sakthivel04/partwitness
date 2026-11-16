import assert from "node:assert/strict";
import test from "node:test";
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
const options = clock => ({ clock, request: repair => repair, validate: JSON.parse });

test("withTimeout rejects at the default deadline with a TimeoutError", async () => {
  const clock = fakeClock();
  const pending = withTimeout(new Promise(() => {}), undefined, clock);
  const rejected = assert.rejects(pending, TimeoutError);
  await clock.advance(6000);
  await rejected;
});

test("a hung SDK call releases the work lock at 6 s, keeps the stale lock, and never retries", async () => {
  const clock = fakeClock();
  let calls = 0;
  let busy = true;
  let releaseCall;
  const model = {
    generateContent() {
      calls++;
      return new Promise(resolve => { releaseCall = resolve; });
    },
  };
  const work = interpret(model, options(clock)).finally(() => { busy = false; });
  await clock.advance(5999);
  assert.equal(busy, true);
  await clock.advance(1);
  const result = await work;
  assert.equal(busy, false);
  assert.equal(result.kind, "timeout");
  let stale = true;
  result.settled.then(() => { stale = false; });
  await clock.advance(1000);
  assert.equal(stale, true);
  releaseCall(reply("{}"));
  await result.settled;
  assert.equal(stale, false);
  assert.equal(calls, 1);
});

test("invalid then valid retries after 500 ms on the same instance", async () => {
  const clock = fakeClock();
  const requests = [];
  const model = {
    generateContent(repair) {
      assert.equal(this, model);
      requests.push(repair);
      return reply(repair ? '{"ok":true}' : "invalid");
    },
  };
  const work = interpret(model, options(clock));
  await clock.advance(499);
  assert.deepEqual(requests, [false]);
  await clock.advance(1);
  assert.deepEqual(requests, [false, true]);
  assert.deepEqual(await work, { kind: "success", fields: { ok: true }, raw: '{"ok":true}', source: "on_device" });
});

test("invalid twice returns a failure state and the last raw response", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret({ generateContent: () => reply(`invalid ${++calls}`) }, options(clock));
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
  const model = { async generateContent() {
    assert.equal(this, model);
    if (++calls === 1) throw new Error("SDK failure");
    return reply("{}");
  } };
  const work = interpret(model, options(clock));
  await clock.advance(499);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal((await work).kind, "success");
  assert.equal(calls, 2);
});

test("the retry shares the first attempt's deadline", async () => {
  const clock = fakeClock();
  let calls = 0;
  const work = interpret({ generateContent() {
    return ++calls === 1
      ? new Promise(resolve => clock.setTimeout(() => resolve(reply("invalid")), 5000))
      : new Promise(() => {});
  } }, options(clock));
  await clock.advance(6000);
  assert.equal((await work).kind, "timeout");
  assert.equal(calls, 2);
});
