import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createModelRegistry } from "./model-registry.js";
import { PrivatePayload, ShareablePayload, makePrivatePayload, makeShareablePayload } from "./privacy/payloads.js";
import { route } from "./router.js";
import { sdkMethod } from "./test/model-stub.js";

const image = new Blob(["image"], { type: "image/png" });
const tokens = [{ text: "ACME", bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } }, { text: "S/N:" }, { text: "SYN4471920" }];

test("payload factories brand and freeze their snapshots and redact before sharing", async () => {
  const input = structuredClone(tokens);
  const privatePayload = makePrivatePayload(image, input);
  input[0].text = "changed";
  assert.equal(privatePayload.tokens[0].text, "ACME");
  assert.ok(Object.isFrozen(privatePayload) && Object.isFrozen(privatePayload.tokens[0].bbox));
  assert.throws(() => new PrivatePayload(null, image, tokens), TypeError);
  assert.throws(() => new ShareablePayload(null, tokens), TypeError);
  const shareable = await makeShareablePayload(privatePayload);
  assert.ok(ShareablePayload.has(shareable) && Object.isFrozen(shareable));
  assert.deepEqual(shareable.tokens.map(token => token.text), ["ACME", "S/N:"]);
  assert.deepEqual(shareable.removed, [{ index: 2, reason: "serial-like" }]);
  assert.equal(shareable.crop, null);
  assert.equal(Object.hasOwn(shareable, "image"), false);
});

test("both hybrid wrappers reject private and forged payloads before creating an SDK model", () => {
  const registry = createModelRegistry();
  const privatePayload = makePrivatePayload(image, tokens);
  for (const kind of ["hybridLocalFirst", "cloudFirst"]) {
    const model = registry.get(kind);
    assert.throws(() => model.generate(privatePayload), /does not accept/);
    assert.throws(() => model.generate(Object.create(ShareablePayload.prototype)), /does not accept/);
    const forgedCrop = Object.assign(Object.create(ShareablePayload.prototype), { crop: image, tokens });
    assert.throws(() => model.generate(forgedCrop), TypeError);
  }
  assert.throws(() => registry.get("localOnly").generate({ image, tokens }), /does not accept/);
});

test("routing covers private readiness and shareable second-opinion branches", async () => {
  const privatePayload = makePrivatePayload(image, tokens);
  const shareable = await makeShareablePayload(privatePayload);
  for (const [payload, ctx, expected] of [
    [privatePayload, { nanoReady: true, online: true, reviewerAskedSecondOpinion: true }, "localOnly"],
    [privatePayload, { nanoReady: false, online: true, reviewerAskedSecondOpinion: true }, "MANUAL"],
    [shareable, { online: true, reviewerAskedSecondOpinion: true }, "cloudFirst"],
    [shareable, { online: false, reviewerAskedSecondOpinion: true }, "hybridLocalFirst"],
    [shareable, { online: true, reviewerAskedSecondOpinion: false }, "hybridLocalFirst"],
  ]) {
    assert.equal(route(payload, ctx), expected);
  }
  assert.throws(() => route({}, {}), /Unknown payload/);
});

test("registered models receive text only and exclude serial tokens", () => {
  const requests = [];
  const registry = createModelRegistry({ cloudModel: "test-model", sdkFactory: () => ({
    [sdkMethod]: parts => requests.push(parts),
  }) });
  const privatePayload = makePrivatePayload(image, ["ACME", "REV:", "C", "SERIAL=8", "S/N:SYN4471920"]
    .map(text => ({ text, confidence: 99 })));
  const shared = makeShareablePayload(privatePayload);
  registry.get("localOnly").generate(privatePayload);
  registry.get("hybridLocalFirst").generate(shared);
  registry.get("cloudFirst").generate(shared);
  assert.equal(requests.length, 3);
  for (const parts of requests) {
    assert.equal(parts.length, 1);
    assert.match(parts[0], /"text":"C"/);
    assert.doesNotMatch(parts[0], /SYN4471920|"text":"8"/);
  }
});

// The recursive counterpart of the test below. Exactly two files may name the SDK's modes and model factory: the registry, and the one
// test-only SDK contract test (scripts/verify.mjs exempts that same exact path). No other file anywhere under web/ may, and no
// production module may import or mention the contract test, so the allowance cannot leak into shipped code.
test("the SDK names appear only in the registry and the one SDK contract test, which no production code references", () => {
  const names = new RegExp(["Inference" + "Mode", "getGenerative" + "Model", "generate" + "Content", "PREFER" + "_"].join("|"));
  const contract = "test/sdk-contract/abort-route.test.js";
  const web = fileURLToPath(new URL("./", import.meta.url));
  const files = [];
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (["node_modules", "dist"].includes(entry.name) || entry.name.startsWith(".")) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(js|mjs|html)$/.test(entry.name)) files.push(relative(web, path).split("\\").join("/"));
    }
  };
  walk(web);
  assert.ok(files.includes(contract), "the SDK contract test exists");
  assert.ok(contract.endsWith(".test.js") && contract.startsWith("test/"), "it is a test file in a test-only directory");
  const naming = files.filter(file => names.test(readFileSync(join(web, file), "utf8"))).sort();
  assert.deepEqual(naming, ["model-registry.js", contract]);
  const production = files.filter(file => !file.endsWith(".test.js") && !file.startsWith("test/"));
  const mentioning = production.filter(file => readFileSync(join(web, file), "utf8").includes("sdk-contract"));
  assert.deepEqual(mentioning, [], "no production file references the contract test");
});

test("only the model registry names SDK modes or the SDK model factory", () => {
  const forbidden = new RegExp(["Inference" + "Mode", "getGenerative" + "Model", "generate" + "Content"].join("|"));
  for (const directory of [new URL("./", import.meta.url), new URL("./privacy/", import.meta.url)]) {
    for (const name of readdirSync(directory)) {
      if (!name.endsWith(".js") || name === "model-registry.js") continue;
      assert.doesNotMatch(readFileSync(new URL(name, directory), "utf8"), forbidden, name);
    }
  }
});
