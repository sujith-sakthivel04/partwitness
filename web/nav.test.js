import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mountNav, tapeState } from "./nav.js";

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.className = ""; this.textContent = ""; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  get offsetWidth() { return 1; }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
}
const doc = { createElement: tag => new El(tag) };
const row = (state, reason = null) => ({ state, reason });

describe("the sync tape", () => {
  test("it shows the chip text of the most pressing state, from outbox rows only", () => {
    assert.deepEqual(tapeState([]), { kind: "idle", text: "Nothing is waiting to sync" });
    assert.deepEqual(tapeState(undefined), { kind: "idle", text: "Nothing is waiting to sync" });
    assert.deepEqual(tapeState([row("SYNCED")]), { kind: "synced", text: "Synced" });
    assert.deepEqual(tapeState([row("SYNCED"), row("PENDING")]), { kind: "pending", text: "Saved on this device" });
    assert.deepEqual(tapeState([row("PENDING"), row("SYNCING")]), { kind: "syncing", text: "Syncing..." });
  });

  test("a failure wins over everything and keeps the exact failure text", () => {
    const state = tapeState([row("SYNCED"), row("PENDING"), row("REJECTED", "access removed"), row("REJECTED", "opId collision")]);
    assert.equal(state.kind, "rejected");
    assert.equal(state.text, "Not synced: access removed. Kept on this device.");
    assert.equal(state.count, 2);
  });

  test("mountNav's tape starts idle, then follows the rows, and replays its motion only when the state changes", () => {
    const container = new El("nav");
    const nav = mountNav(doc, container, "capture");
    const tape = container.all().find(node => node.className === "tape");
    const text = container.all().find(node => node.className === "tape-text");
    assert.equal(tape.attributes["data-state"], "idle");
    assert.equal(tape.attributes.role, "status");
    nav.setTape([row("PENDING")]);
    assert.deepEqual([tape.attributes["data-state"], text.textContent], ["pending", "Saved on this device"]);
    assert.ok("data-changed" in tape.attributes, "the press-in motion is triggered");
    delete tape.attributes["data-changed"];
    nav.setTape([row("PENDING"), row("PENDING")]);
    assert.ok(!("data-changed" in tape.attributes), "no motion when the state did not change");
    nav.setTape([row("SYNCED")]);
    assert.deepEqual([tape.attributes["data-state"], text.textContent], ["synced", "Synced"]);
    assert.ok("data-changed" in tape.attributes);
    nav.setTape([row("REJECTED", "access removed")]);
    assert.equal(tape.attributes["data-state"], "rejected");
    assert.equal(text.textContent, "Not synced: access removed. Kept on this device.");
  });
});
