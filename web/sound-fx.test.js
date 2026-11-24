import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MASTER_GAIN, chimeRecipe, clickRecipe, createSoundFx } from "./sound-fx.js";

// A fake AudioContext that records what the engine asks of it.
function fakeAudio() {
  const log = { contexts: 0, oscillators: [], resumed: 0 };
  class Param { constructor() { this.calls = []; } setValueAtTime(v, t) { this.calls.push(["set", v, t]); } exponentialRampToValueAtTime(v, t) { this.calls.push(["ramp", v, t]); } }
  class Ctx {
    constructor() { log.contexts++; this.currentTime = 1; this.state = "suspended"; this.destination = {}; }
    resume() { log.resumed++; this.state = "running"; }
    createGain() { return { gain: new Param(), connect() {} }; }
    createOscillator() { const o = { type: "", frequency: new Param(), connect() {}, start(t) { o.started = t; }, stop(t) { o.stopped = t; } }; log.oscillators.push(o); return o; }
  }
  return { log, Ctx };
}

describe("click and chime recipes", () => {
  test("the click is a 120 Hz to 40 Hz thud with a short high click on top", () => {
    const { thud, click } = clickRecipe();
    assert.equal(thud.from, 120);
    assert.equal(thud.to, 40);
    assert.ok(thud.duration > 0 && thud.duration < 0.12);
    assert.ok(click.freq > 2000 && click.duration < 0.03);
  });

  test("the chime is two notes, the second later and higher", () => {
    const [first, second] = chimeRecipe();
    assert.ok(second.at > first.at && second.freq > first.freq);
    for (const note of [first, second]) assert.ok(note.peak > 0 && note.peak < 1);
  });
});

describe("the sound engine", () => {
  test("nothing is created until a sound is asked for, and the context is resumed from its suspended state", () => {
    const { log, Ctx } = fakeAudio();
    const fx = createSoundFx({ AudioContextClass: Ctx });
    assert.equal(log.contexts, 0);
    assert.equal(fx.click(), true);
    assert.equal(log.contexts, 1);
    assert.equal(log.resumed, 1);
    fx.click();
    assert.equal(log.contexts, 1, "one context is reused");
  });

  test("a click plays two oscillators (thud and click), a chime plays two notes", () => {
    const { log, Ctx } = fakeAudio();
    const fx = createSoundFx({ AudioContextClass: Ctx });
    fx.click();
    assert.equal(log.oscillators.length, 2);
    assert.equal(log.oscillators[0].frequency.calls.some(c => c[0] === "ramp" && c[1] === 40), true, "the thud sweeps down to 40 Hz");
    fx.chime();
    assert.equal(log.oscillators.length, 4);
  });

  test("when it is switched off nothing is created or played, and switching it back on works", () => {
    const { log, Ctx } = fakeAudio();
    const fx = createSoundFx({ AudioContextClass: Ctx, enabled: false });
    assert.equal(fx.click(), false);
    assert.equal(fx.chime(), false);
    assert.equal(log.contexts, 0);
    assert.equal(fx.setEnabled(true), true);
    assert.equal(fx.click(), true);
    assert.equal(fx.setEnabled(false), false);
    assert.equal(fx.click(), false);
  });

  test("a browser without Web Audio is a quiet no-op, never an error", () => {
    const fx = createSoundFx({ AudioContextClass: undefined });
    assert.equal(fx.supported, false);
    assert.equal(fx.click(), false);
    assert.equal(fx.chime(), false);
  });

  test("the master volume is low", () => {
    assert.ok(MASTER_GAIN > 0 && MASTER_GAIN <= 0.25);
  });
});
