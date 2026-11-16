import assert from "node:assert/strict";
import test from "node:test";
import { redactTokens } from "./redact.js";

const words = text => text.split(" ").map(text => ({ text }));

test("sample redaction removes the serial and reports only index and reason", () => {
  const sample = words("ACME P/N: PSU-0X4F-750 REV: B S/N: SYN4471920");
  assert.deepEqual(redactTokens(sample), {
    tokens: sample.slice(0, -1),
    removed: [{ index: 6, reason: "serial-prefix" }],
  });
  assert.equal(sample.length, 7);
});

test("serial pattern is configurable and applies to each word independently", () => {
  assert.deepEqual(redactTokens(words("ACME XYZ123 XYZ456 REV: B"), /^XYZ\d+$/gi), {
    tokens: words("ACME REV: B"),
    removed: [{ index: 1, reason: "serial-pattern" }, { index: 2, reason: "serial-pattern" }],
  });
  assert.deepEqual(redactTokens(words("ACME SYN4471920")).removed, [{ index: 1, reason: "serial-pattern" }]);
});
