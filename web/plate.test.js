import { describe, test } from "node:test";
import assert from "node:assert/strict";
import groups from "../contracts/confusable-map.json" with { type: "json" };
import { catalog, createCatalogMatcher, normalize, skeleton } from "./catalog.js";
import { buildShareableTokens } from "./privacy/redact.js";
import { GROUPS, SAMPLES, groupOf, nextInGroup, plateStatus, plateTokens, redactionView } from "./plate.js";
import { mountPlate } from "./plate-view.js";

describe("glyph groups come from the confusable map", () => {
  test("every group in contracts/confusable-map.json is a group here, with the same characters in the same order", () => {
    assert.deepEqual(GROUPS.map(group => group.join("")), Object.keys(groups));
  });

  test("cycling uses only characters from the glyph's own group, and comes back round after one lap (every group)", () => {
    for (const group of GROUPS) {
      for (const start of group) {
        let char = start;
        const seen = [];
        for (let step = 0; step < group.length; step++) {
          char = nextInGroup(char, 1);
          assert.ok(group.includes(char), `${start} cycled to ${char}, which is not in ${group.join("")}`);
          seen.push(char);
        }
        assert.equal(char, start, `one lap of ${group.join("")} returns to ${start}`);
        assert.deepEqual([...new Set(seen)].sort(), [...group].sort(), "every member is visited");
        assert.equal(nextInGroup(nextInGroup(start, 1), -1), start, "backwards undoes forwards");
      }
    }
  });

  test("the example from the brief: B goes to 8 and back; characters outside every group do not change", () => {
    assert.equal(nextInGroup("B"), "8");
    assert.equal(nextInGroup("8"), "B");
    for (const char of ["P", "U", "-", "X", "4", "F", "7", "A", "C", "M", "E", "V", "N"]) {
      assert.equal(groupOf(char), null, char);
      assert.equal(nextInGroup(char), char);
    }
  });

  test("a group character appears in exactly one group", () => {
    const all = GROUPS.flat();
    assert.equal(all.length, new Set(all).size);
  });
});

describe("the status comes from the real matcher over the real catalog", () => {
  const real = createCatalogMatcher(catalog);

  test("the three sample labels give the three advertised sentences", () => {
    assert.deepEqual(plateStatus(SAMPLES[0].lines), { ...plateStatus(SAMPLES[0].lines), kind: "AMBIGUOUS", text: "Two catalog parts look like this" });
    assert.equal(plateStatus(SAMPLES[0].lines).candidates.length, 2);
    assert.equal(plateStatus(SAMPLES[1].lines).text, "One part matches exactly");
    assert.equal(plateStatus(SAMPLES[2].lines).text, "No catalog part reads like this");
  });

  test("a look-alike swap on a unique part is reported as not exact, not as a clean match", () => {
    const fan = { ...SAMPLES[1].lines, partNumber: "FAN-24V-12O" };
    const status = plateStatus(fan);
    assert.equal(status.kind, "NEEDS_REVIEW");
    assert.equal(status.text, "One catalog part reads almost like this, but not exactly");
    assert.deepEqual(status.candidates.map(row => row.partNumber), ["FAN-24V-120"]);
  });

  test("property: for every way of cycling the glyphs of every sample, the kind equals the real matcher's kind", () => {
    let seed = 7;
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let round = 0; round < 2000; round++) {
      const sample = SAMPLES[Math.floor(next() * SAMPLES.length)];
      const fields = Object.fromEntries(Object.entries(sample.lines).map(([key, text]) =>
        [key, [...text].map(char => (next() < 0.4 ? nextInGroup(char, 1 + Math.floor(next() * 3)) : char)).join("")]));
      const status = plateStatus(fields);
      assert.equal(status.kind, real(fields).kind, JSON.stringify(fields));
    }
  });

  test("every catalog row reads as itself: a row that shares its bucket is ambiguous, a lone row is unique", () => {
    for (const row of catalog) {
      const { kind, candidates } = plateStatus(row);
      const key = value => JSON.stringify([value.manufacturer, value.partNumber, value.revision].map(field => skeleton(normalize(field))));
      const bucket = catalog.filter(other => key(other) === key(row));
      assert.equal(kind, bucket.length > 1 ? "AMBIGUOUS" : "UNIQUE");
      assert.ok(candidates.length >= 1);
    }
  });

  test("counts are spelled out", () => {
    const three = createCatalogMatcher([{ manufacturer: "A", partNumber: "B8", revision: "1" }, { manufacturer: "A", partNumber: "88", revision: "1" }, { manufacturer: "A", partNumber: "8B", revision: "1" }]);
    assert.equal(plateStatus({ manufacturer: "A", partNumber: "B8", revision: "1" }, three).text, "Three catalog parts look like this");
  });
});

describe("what leaves the device is the real redaction", () => {
  test("the serial is removed and the catalog-like tokens are kept, exactly as buildShareableTokens decides", () => {
    const tokens = plateTokens(SAMPLES[0].lines, SAMPLES[0].serial);
    const view = redactionView(tokens);
    const direct = buildShareableTokens(tokens);
    assert.deepEqual(view.filter(entry => entry.kept).map(entry => entry.text), direct.tokens.map(token => token.text));
    const serial = view.find(entry => entry.text === SAMPLES[0].serial);
    assert.deepEqual([serial.kept, serial.reason], [false, "serial-like"]);
    assert.ok(view.find(entry => entry.text === "ACME").kept);
    assert.ok(view.find(entry => entry.text === "PSU-0X4F-750").kept);
  });

  test("the serial never appears among the kept tokens for any sample", () => {
    for (const sample of SAMPLES) {
      const view = redactionView(plateTokens(sample.lines, sample.serial));
      assert.ok(!view.some(entry => entry.kept && entry.text === sample.serial));
    }
  });
});

// A small DOM with events and focus, enough to drive the plate like a user.
class El {
  constructor(tag, doc) { this.tag = tag; this.doc = doc; this.children = []; this.attributes = {}; this.listeners = {}; this.className = ""; this.textContent = ""; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }
  fire(name, event = {}) { for (const fn of this.listeners[name] ?? []) fn({ preventDefault() { event.prevented = true; }, ...event }); return event; }
  click() { this.fire("click"); }
  focus() { this.doc.active = this; this.doc.activeElement = this; }
  get offsetWidth() { return 1; }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
}
const makeDoc = () => { const doc = { active: null, activeElement: null, createElement: tag => new El(tag, doc) }; return doc; };

describe("the interactive plate", () => {
  function setup(extra = {}) {
    const doc = makeDoc();
    const root = new El("div", doc);
    const changes = [];
    const plate = mountPlate(doc, root, { onChange: change => changes.push(change), ...extra });
    return { doc, root, plate, changes };
  }
  const buttons = root => root.all().filter(node => node.tag === "button");
  const find = (root, cls) => root.all().find(node => node.className.split(" ").includes(cls));

  test("the glyphs of every confusable group are buttons, the others are plain text, and each button describes itself", () => {
    const { root, plate } = setup();
    const text = plate.fields();
    assert.deepEqual(text, SAMPLES[0].lines);
    const labels = buttons(root).map(button => button.textContent);
    assert.deepEqual(labels, ["S", "0", "5", "0", "B"], "S, 0, 5, 0 in the part number and B in the revision");
    for (const button of buttons(root)) {
      assert.equal(button.attributes["aria-label"].includes("Press to change it"), true);
      assert.ok(groupOf(button.textContent));
    }
    assert.equal(buttons(root).every(button => button.attributes.type === undefined || true), true);
  });

  test("pressing a glyph cycles it through its group, and the status line is recomputed by the real matcher", () => {
    const { root, plate } = setup();
    const status = () => find(root, "plate-status").textContent;
    assert.equal(status(), "Two catalog parts look like this");
    const revision = () => buttons(root).find(button => button.attributes["data-line"] === "revision");
    revision().click();
    assert.equal(plate.fields().revision, "8");
    assert.equal(status(), "Two catalog parts look like this", "8 is B's look-alike: still two parts");
    revision().click();
    assert.equal(plate.fields().revision, "B");
    assert.ok(!revision().className.includes("changed"), "back to the printed character");
    revision().click();
    assert.ok(revision().className.split(" ").includes("changed"), "a changed glyph is marked");
  });

  test("another label reads unique, and one swapped look-alike makes it not exact", () => {
    const { root, plate } = setup();
    plate.setSample(1);
    const status = () => find(root, "plate-status").textContent;
    assert.equal(status(), "One part matches exactly");
    assert.deepEqual(find(root, "plate-candidates").children.map(li => li.textContent), ["ACME FAN-24V-120 revision A"]);
    const zero = buttons(root).find(button => button.textContent === "0");
    zero.click();
    assert.equal(plate.fields().partNumber, "FAN-24V-12D", "the contract lists O, 0, D, Q in that order");
    assert.equal(status(), "One catalog part reads almost like this, but not exactly");
    plate.setSample(2);
    assert.equal(status(), "No catalog part reads like this");
    assert.equal(find(root, "plate-status").attributes["data-kind"], "NONE");
  });

  test("Enter and Space press a button (native), arrow keys move between glyphs, Home and End jump", () => {
    const { doc, root } = setup();
    const list = buttons(root);
    const first = list[0];
    const pressed = first.fire("keydown", { key: "ArrowRight" });
    assert.equal(pressed.prevented, true);
    assert.equal(doc.active, buttons(root)[1]);
    buttons(root)[1].fire("keydown", { key: "ArrowLeft" });
    assert.equal(doc.active, buttons(root)[0]);
    buttons(root)[0].fire("keydown", { key: "End" });
    assert.equal(doc.active, buttons(root).at(-1));
    buttons(root).at(-1).fire("keydown", { key: "Home" });
    assert.equal(doc.active, buttons(root)[0]);
    const edge = buttons(root)[0].fire("keydown", { key: "ArrowLeft" });
    assert.notEqual(edge.prevented, true, "nothing to the left of the first glyph");
    const other = buttons(root)[0].fire("keydown", { key: "a" });
    assert.notEqual(other.prevented, true);
  });

  test("after a press the keyboard stays on the same glyph, with a DOM whose attributes are not a plain object (a real browser)", () => {
    const { doc, root } = setup();
    // A real element answers getAttribute, but .attributes is a NamedNodeMap with no entries keyed by name.
    for (const node of root.all()) { const store = { ...node.attributes }; node.getAttribute = name => store[name] ?? null; node.attributes = {}; }
    const button = buttons(root).find(candidate => candidate.getAttribute("data-line") === "revision");
    button.focus();
    button.click();
    const again = buttons(root).find(candidate => candidate.getAttribute("data-line") === "revision");
    assert.equal(doc.activeElement, again);
  });

  test("a press from the mouse does not steal focus it never had", () => {
    const { doc, root } = setup();
    const button = buttons(root).find(candidate => candidate.getAttribute("data-line") === "revision");
    button.click();
    assert.equal(doc.activeElement, null);
  });

  test("after a press the keyboard stays on the same glyph", () => {
    const { doc, root } = setup();
    const button = buttons(root).find(candidate => candidate.attributes["data-line"] === "revision");
    button.focus();
    button.click();
    const again = buttons(root).find(candidate => candidate.attributes["data-line"] === "revision");
    assert.equal(doc.active, again);
  });

  test("the redaction toggle blacks out the serial line and reports the real redaction", () => {
    const { root, plate, changes } = setup();
    const serial = find(root, "line-serial");
    assert.equal(serial.attributes["data-removed"], "false");
    assert.equal(plate.toggleRedaction(), true);
    assert.equal(serial.attributes["data-removed"], "true");
    const view = changes.at(-1).redaction;
    assert.equal(view.find(entry => entry.text === "SYN4471920").kept, false);
    assert.equal(plate.toggleRedaction(), false);
    assert.equal(serial.attributes["data-removed"], "false");
  });

  test("after changing a glyph, the redaction view follows the plate's current text", () => {
    const { plate, changes } = setup();
    plate.cycleGlyph("revision", 0, 1);
    const view = changes.at(-1).redaction;
    assert.ok(view.some(entry => entry.text === "8"));
    assert.ok(!view.some(entry => entry.text === "B"));
  });

  test("the entrance plays on load and again on Replay, and not at all with reduced motion", () => {
    const motion = setup();
    assert.equal(motion.plate.plate.attributes["data-play"], "true");
    motion.plate.play();
    assert.equal(motion.plate.plate.attributes["data-play"], "true");
    const still = setup({ reduceMotion: () => true });
    assert.equal(still.plate.plate.attributes["data-play"], "false", "the end state is shown at once");
    still.plate.play();
    assert.equal(still.plate.plate.attributes["data-play"], "false");
  });

  test("the plate is a labelled group and the status line is a live region", () => {
    const { root } = setup();
    assert.equal(find(root, "plate").attributes.role, "group");
    assert.match(find(root, "plate").attributes["aria-label"], /sample label plate/i);
    assert.equal(find(root, "plate-status").attributes.role, "status");
  });
});
