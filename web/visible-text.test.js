import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { visibleText } from "./visible-text.js";

const HIDDEN_ANYWHERE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\ud800-\udfff]/u;

describe("visibleText", () => {
  test("hidden and reordering characters become visible markers", () => {
    assert.equal(visibleText("a‮b"), "a⟨U+202E⟩b");
    assert.equal(visibleText("x​y"), "x⟨U+200B⟩y");
    assert.equal(visibleText("﻿X"), "⟨U+FEFF⟩X");
    assert.equal(visibleText("a\u0000b"), "a⟨U+0000⟩b");
    assert.equal(visibleText("a\tb\nc"), "a⟨U+0009⟩b⟨U+000A⟩c");
    assert.equal(visibleText("a b c"), "a⟨U+2028⟩b⟨U+2029⟩c");
    assert.equal(visibleText("‭‮⁦⁧⁨⁩"), "⟨U+202D⟩⟨U+202E⟩⟨U+2066⟩⟨U+2067⟩⟨U+2068⟩⟨U+2069⟩");
    assert.equal(visibleText("‍‌⁠­"), "⟨U+200D⟩⟨U+200C⟩⟨U+2060⟩⟨U+00AD⟩");
    assert.equal(visibleText("\u007f\u0085"), "⟨U+007F⟩⟨U+0085⟩");
  });

  test("unpaired surrogates become markers, and a valid pair stays whole", () => {
    assert.equal(visibleText("a\ud800b"), "a⟨U+D800⟩b");
    assert.equal(visibleText("a\udc00b"), "a⟨U+DC00⟩b");
    assert.equal(visibleText("\ud83d"), "⟨U+D83D⟩");
    assert.equal(visibleText("😀 ok"), "😀 ok");
    assert.equal(visibleText("😀\ud83d"), "😀⟨U+D83D⟩");
  });

  test("everything else is left alone: letters, spaces, RTL letters, combining marks, emoji, markup", () => {
    for (const text of ["ACME PSU-0X4F-750", "  spaced  ", "مرحبا", "אבג", "é".repeat(30), "👩‍💻".replace("‍", ""), "<img src=x onerror=alert(1)>", "\"><script>alert(1)</script>", "javascript:alert(1)", "{{7*7}}", "a'; DROP TABLE x;--"]) {
      assert.equal(visibleText(text, { max: 1000 }), text);
    }
  });

  test("the display length is capped, and the cut is said", () => {
    assert.equal(visibleText("A".repeat(10_000)).length, 200 + "… (9800 more characters)".length);
    assert.match(visibleText("A".repeat(10_000)), /^A{200}… \(9800 more characters\)$/);
    assert.equal(visibleText("abcdef", { max: 3 }), "abc… (3 more characters)");
    assert.equal(visibleText("abc", { max: 3 }), "abc");
    assert.equal(visibleText("😀".repeat(500), { max: 10 }), `${"😀".repeat(10)}… (490 more characters)`);
    assert.match(visibleText("‮".repeat(10_000), { max: 5 }), /^(⟨U\+202E⟩){5}… \(9995 more characters\)$/);
  });

  test("non-text values never throw", () => {
    assert.equal(visibleText(undefined), "");
    assert.equal(visibleText(null), "");
    assert.equal(visibleText(0), "0");
    assert.equal(visibleText(7), "7");
    assert.equal(visibleText(true), "true");
    assert.equal(visibleText(10n), "10");
    assert.equal(visibleText({}), "⟨object⟩");
    assert.equal(visibleText([1]), "⟨object⟩");
    assert.equal(visibleText(() => 1), "⟨function⟩");
    assert.equal(visibleText(Symbol("s")), "⟨symbol⟩");
    assert.equal(visibleText(NaN), "NaN");
  });

  test("property: over 3,000 random strings, the output never holds a hidden character, and is deterministic", () => {
    let seed = 20261120;
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 3000; i++) {
      let text = "";
      const length = Math.floor(next() * 40);
      for (let j = 0; j < length; j++) {
        const roll = next();
        const code = roll < 0.15 ? 0xd800 + Math.floor(next() * 0x800) : roll < 0.4 ? Math.floor(next() * 0x80) : roll < 0.5 ? 0x200b + Math.floor(next() * 5) : Math.floor(next() * 0x10ffff);
        text += String.fromCodePoint(code);
      }
      const out = visibleText(text, { max: 500 });
      assert.ok(!HIDDEN_ANYWHERE.test(out), `seed ${20261120} case ${i}: ${JSON.stringify(text)} left a hidden character`);
      assert.equal(visibleText(text, { max: 500 }), out);
    }
  });
});
