import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupOf } from "./plate.js";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const specimens = [...html.matchAll(/<article class="specimen[^"]*" data-pair="(\w\w)" data-title="([^"]+)" data-real="(true|false)">([\s\S]*?)<\/article>/g)]
  .map(([, pair, title, real, body]) => ({ pair, title, real: real === "true", body }));

describe("the look-alike character lab", () => {
  test("there are four specimens: B and 8, 0 and O, 1 and I, 5 and S", () => {
    assert.deepEqual(specimens.map(s => s.pair), ["B8", "0O", "1I", "5S"]);
    assert.deepEqual(specimens.map(s => s.title), ["Scratch occlusion", "Stamped serial", "Laser etch", "Worn silkscreen"]);
  });

  test("every pair is a real look-alike group in the matcher's confusable map", () => {
    for (const { pair } of specimens) {
      const [a, b] = [...pair];
      assert.ok(groupOf(a)?.includes(b), `${a} and ${b} are not a confusable pair`);
    }
  });

  test("only the B and 8 specimen claims to be the real label; the others are marked as illustrations", () => {
    assert.deepEqual(specimens.filter(s => s.real).map(s => s.pair), ["B8"]);
    for (const s of specimens) {
      assert.match(s.body, s.real ? /Real label crop/ : /Illustration/);
      assert.doesNotMatch(s.body, s.real ? /Illustration/ : /Real label crop/);
    }
  });

  test("each specimen has a keyboard-operable split curtain and a button that loads it in the workbench", () => {
    for (const s of specimens) {
      assert.match(s.body, /data-curtain/);
      assert.match(s.body, /role="slider"[^>]*aria-valuemin="0"[^>]*aria-valuemax="100"[^>]*aria-valuenow="50"/);
      assert.match(s.body, new RegExp(`data-open="${s.pair}"`));
    }
  });

  test("the kinetic hooks exist: the ambient canvas is decorative and behind the page, and the scan beam is hidden from assistive tech", () => {
    assert.match(html, /<canvas id="ambient-rig"[^>]*pointer-events-none[^>]*z-0[^>]*aria-hidden="true"/);
    assert.match(html, /id="scan-beam"[^>]*aria-hidden="true"/);
    assert.match(html, /id="specimen-context"[^>]*role="status"[^>]*hidden/);
    assert.match(html, /data-value="B"/);
  });
});
