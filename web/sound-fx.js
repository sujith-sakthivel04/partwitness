// A tiny sound engine built on the browser's own Web Audio API: no audio files. It synthesizes a mechanical keyswitch click
// (a 120 Hz to 40 Hz thud with a short high click on top) and a soft two-note lock chime. The recipes are plain data so they
// can be tested; the player turns them into oscillators. Sound waits for a user gesture (the browser requires it), starts at
// a low master volume, and is off whenever the visitor switches it off.

export const MASTER_GAIN = 0.16;

// What a keyswitch click is made of.
export const clickRecipe = () => ({
  thud: { type: "sine", from: 120, to: 40, duration: 0.075, peak: 0.9 },
  click: { type: "square", freq: 3400, duration: 0.012, peak: 0.12 },
});

// What the lock chime is made of: two sine notes a fifth apart, the second a hair late.
export const chimeRecipe = () => ([
  { type: "sine", freq: 1318.5, at: 0, duration: 0.2, peak: 0.34 },
  { type: "sine", freq: 1975.5, at: 0.07, duration: 0.26, peak: 0.26 },
]);

export function createSoundFx({ AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext, enabled = true } = {}) {
  let on = enabled;
  let ctx = null;
  let master = null;

  function ready() {
    if (!AudioContextClass) return false;
    if (!ctx) {
      ctx = new AudioContextClass({ latencyHint: "interactive" });
      master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume?.();
    return true;
  }

  function tone({ type, freq, from, to, at = 0, duration, peak }) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from ?? freq, start);
    if (to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  return {
    get enabled() { return on; },
    get supported() { return Boolean(AudioContextClass); },
    setEnabled(value) { on = Boolean(value); return on; },
    click() {
      if (!on || !ready()) return false;
      const { thud, click } = clickRecipe();
      tone(thud);
      tone(click);
      return true;
    },
    chime() {
      if (!on || !ready()) return false;
      for (const note of chimeRecipe()) tone(note);
      return true;
    },
  };
}
