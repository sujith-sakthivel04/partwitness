import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe } from "node:test";
import { runInNewContext } from "node:vm";
import {
  LIST_FAILED_MESSAGE, REJECTION_MESSAGE, START_FAILED_MESSAGE, STORAGE_MESSAGE, bootFailure, installRejectionBanner,
} from "./boot-errors.js";
import { createRuntime, isStorageFailure } from "./outbox/runtime-core.js";

const flush = () => new Promise(setImmediate);

describe("boot failures", () => {
  test("only a marked storage failure gets the storage sentence, and it gets no retry", async () => {
    const denied = Object.assign(new Error("denied"), { name: "SecurityError" });
    await assert.rejects(createRuntime({ onChange() {}, deps: { openStorage: async () => { throw denied; } } }), error => error === denied);
    assert.equal(isStorageFailure(denied), true);
    assert.deepEqual(bootFailure(denied), { message: STORAGE_MESSAGE, retry: false });
  });

  test("any other failure gets the generic sentence with a retry, even if its text mentions storage", async () => {
    const other = new Error("local storage exploded");
    await assert.rejects(createRuntime({ onChange() {}, deps: { openStorage: async () => ({}), createOutbox: () => { throw other; } } }), error => error === other);
    assert.equal(isStorageFailure(other), false);
    assert.deepEqual(bootFailure(other), { message: START_FAILED_MESSAGE, retry: true });
    assert.deepEqual(bootFailure("a string"), { message: START_FAILED_MESSAGE, retry: true });
    assert.deepEqual(bootFailure(undefined), { message: START_FAILED_MESSAGE, retry: true });
  });
});

describe("the global unhandledrejection handler", () => {
  test("shows the fixed sentence, prevents the console print, and never reads the reason", () => {
    const target = new EventTarget();
    const shown = [];
    const remove = installRejectionBanner(target, text => shown.push(text));
    let reasonRead = false;
    const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), {});
    Object.defineProperty(event, "reason", { get() { reasonRead = true; return "OCR TEXT CANARY"; } });
    target.dispatchEvent(event);
    assert.deepEqual(shown, [REJECTION_MESSAGE]);
    assert.equal(event.defaultPrevented, true);
    assert.equal(reasonRead, false);
    remove();
    target.dispatchEvent(new Event("unhandledrejection"));
    assert.equal(shown.length, 1);
  });
});

// review-page.js is wiring: run its real source against fakes, as capture.test.js does for capture.js.
function mountReview({ startOutbox, listFails = false }) {
  const source = readFileSync(new URL("./review-page.js", import.meta.url), "utf8").replace(/^import [^;]*;$/gm, "");
  const made = () => {
    const node = {
      attrs: {}, children: [], hidden: false, textContent: "", className: "",
      setAttribute(name, value) { this.attrs[name] = value; },
      replaceChildren(...children) { this.children = children; },
      before(banner) { this.banner = banner; },
    };
    return node;
  };
  const nodes = { desk: made(), "app-nav": made() };
  const windowHandlers = {};
  const setTape = [];
  const context = {
    document: { getElementById: id => nodes[id], createElement: () => made() },
    window: { addEventListener(name, handler) { windowHandlers[name] = handler; } },
    location: { reload() { context.reloaded = true; } },
    Object, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, Blob, navigator: { onLine: true },
    collection() {}, doc() {}, getDoc: async () => ({ exists: () => false }), onSnapshot() {},
    approve: async () => {}, approveMessage: () => "", workspaceId: "demo",
    mountNav: () => ({ setRole() {}, setTape: rows => setTape.push(rows) }),
    bindNetwork() {}, renderDesk() {}, createAutoJoin: () => ({ step() {}, view: described => described }),
    createReviewDesk: () => ({ state: {}, setOnline() {}, sessionChanged() {} }),
    parseReviewLink: () => ({ itemId: null, opId: null }), LIST_FAILED_MESSAGE, bootFailure, installRejectionBanner, startOutbox,
  };
  runInNewContext(source, context);
  return { nodes, windowHandlers, setTape, context };
}

describe("review-page start-up", () => {
  test("a storage failure shows the storage sentence and no retry button", async () => {
    const denied = Object.assign(new Error("denied"), { name: "SecurityError" });
    await assert.rejects(createRuntime({ onChange() {}, deps: { openStorage: async () => { throw denied; } } }));
    const page = mountReview({ startOutbox: async () => { throw denied; } });
    await flush();
    const children = page.nodes.desk.children;
    assert.equal(children.length, 1);
    assert.equal(children[0].textContent, STORAGE_MESSAGE);
  });

  test("any other failure shows the generic sentence and a Try again button that reloads", async () => {
    const page = mountReview({ startOutbox: async () => { throw new Error("desk exploded"); } });
    await flush();
    const [text, button] = page.nodes.desk.children;
    assert.equal(text.textContent, START_FAILED_MESSAGE);
    assert.equal(button.textContent, "Try again");
    button.onclick();
    assert.equal(page.context.reloaded, true);
  });

  test("a failed outbox.list() shows a visible message instead of nothing", async () => {
    const handle = {
      db: {}, uid: () => "u", session: { state: { kind: "member" }, describe: () => ({}) },
      outbox: { list: () => Promise.reject(new Error("idb gone")) },
    };
    const page = mountReview({ startOutbox: async options => { options.onChange(); return handle; } });
    await flush();
    await flush();
    const banner = page.nodes.desk.banner;
    assert.equal(banner.hidden, false);
    assert.equal(banner.textContent, LIST_FAILED_MESSAGE);
    assert.equal(banner.attrs.role, "alert");
  });

  test("the page installs the global rejection handler on the same banner", async () => {
    const page = mountReview({ startOutbox: async () => new Promise(() => {}) });
    page.windowHandlers.unhandledrejection({ preventDefault() {}, get reason() { throw new Error("must not be read"); } });
    assert.equal(page.nodes.desk.banner.textContent, REJECTION_MESSAGE);
    assert.equal(page.nodes.desk.banner.hidden, false);
  });
});
