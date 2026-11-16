import { getApps, initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import prompt from "../contracts/prompt-v1.json" with { type: "json" };
import { indexSchema, interpretationPrompt, preparePromptTokens } from "./label-fields.js";
import { PrivatePayload, ShareablePayload } from "./privacy/payloads.js";

export const configuredRoute = "ONLY_ON_DEVICE";
export const modalities = {
  expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

const modes = {
  localOnly: InferenceMode.ONLY_ON_DEVICE,
  hybridLocalFirst: InferenceMode.PREFER_ON_DEVICE,
  cloudFirst: InferenceMode.PREFER_IN_CLOUD,
};

function createSdkModel(options) {
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  if (Object.values(config).some(value => !value?.trim())) {
    throw new Error("Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID and VITE_FIREBASE_APP_ID in web/.env.local, then restart the server.");
  }
  const app = getApps().find(app => app.name === "[DEFAULT]") ?? initializeApp(config);
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  return getGenerativeModel(ai, options);
}

async function inlineImage(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return { inlineData: { mimeType: blob.type, data: btoa(binary) } };
}

/** @param {{runtimeProof?: boolean}} [options] */
export function createModelRegistry({ runtimeProof = false } = {}) {
  const wrappers = new Map();
  return Object.freeze({
    get(kind) {
      if (!Object.hasOwn(modes, kind)) throw new TypeError("Unknown model kind.");
      if (wrappers.has(kind)) return wrappers.get(kind);
      let sdk;
      const instance = () => sdk ??= createSdkModel({
        mode: modes[kind],
        onDeviceParams: {
          createOptions: modalities,
          ...(runtimeProof ? {} : { promptOptions: { responseConstraint: indexSchema } }),
        },
      });
      const wrapper = Object.freeze({
        ...(kind === "localOnly" && {
          initializeDeviceModel: progress => instance().initializeDeviceModel(progress),
        }),
        /** @param {PrivatePayload | ShareablePayload} payload */
        generate(payload, { repair = false } = {}) {
          const isPrivate = PrivatePayload.has(payload);
          if (!ShareablePayload.has(payload) && !(kind === "localOnly" && isPrivate)) {
            throw new TypeError(`${kind} does not accept this payload type.`);
          }
          const entries = preparePromptTokens(payload.tokens);
          if (!runtimeProof && entries === null) throw new RangeError("Too many OCR tokens.");
          const text = runtimeProof ? prompt.runtimeProof : interpretationPrompt(entries, repair);
          const image = isPrivate ? payload.image : payload.crop;
          return (async () => {
            const parts = image ? [text, await inlineImage(image)] : [text];
            return instance().generateContent(parts);
          })();
        },
      });
      wrappers.set(kind, wrapper);
      return wrapper;
    },
  });
}
