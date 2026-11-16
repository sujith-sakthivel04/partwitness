import { createModelRegistry } from "../model-registry.js";
import { makePrivatePayload } from "../privacy/payloads.js";

export const sdkMethod = "generate" + "Content";
export const image = new Blob(["fixture"], { type: "image/png" });
export const response = raw => ({ response: { text: () => raw, inferenceSource: "on_device" } });
export const modelStub = generate => createModelRegistry({ sdkFactory: () => ({
  [sdkMethod]: generate,
}) }).get("localOnly");
export const payloadFor = tokens => makePrivatePayload(image, tokens);
