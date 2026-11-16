import assert from "node:assert/strict";
import test from "node:test";
import { modelReadiness } from "./readiness.js";

test("maps Chrome status, connectivity, and optional progress to readiness chips", () => {
  for (const [status, options, text, canPrepare, available] of [
    ["unavailable", {}, "Unavailable", false, false],
    ["downloadable", {}, "Downloadable", true, false],
    ["downloading", {}, "Downloading", true, false],
    ["downloading", { progress: 0.36 }, "Downloading · 36%", true, false],
    ["downloading", { progress: NaN }, "Downloading", true, false],
    ["downloadable", { online: false }, "offline: can't download", false, false],
    ["available", { online: false }, "Available", true, true],
  ]) {
    const state = modelReadiness(status, options);
    assert.deepEqual([state.text, state.canPrepare, state.available], [text, canPrepare, available]);
  }
});
