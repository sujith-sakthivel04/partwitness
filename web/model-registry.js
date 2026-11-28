import { getApps, initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import prompt from "../contracts/prompt-v1.json" with { type: "json" };
import { indexSchema, interpretationPrompt, preparePromptTokens, selectableIndices } from "./label-fields.js";
import { PrivatePayload, ShareablePayload } from "./privacy/payloads.js";
import { buildShareableTokens } from "./privacy/redact.js";
import { initializePartWitnessAppCheck, probeAppCheckToken, refreshAppCheckToken } from "./app-check.js";

export const configuredRoute = "ONLY_ON_DEVICE";
export const modalities = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};
export const proofModalities = {
  ...modalities,
  expectedInputs: [...modalities.expectedInputs, { type: "image" }],
};
export const proofImageUrl = new URL("./synthetic_part_label.png", import.meta.url).href;

export async function loadProofImage() {
  const response = await fetch(proofImageUrl);
  if (!response.ok) throw new Error(`Synthetic label request failed (HTTP ${response.status}).`);
  return response.blob();
}

async function proofImagePart() {
  const image = await loadProofImage();
  const bytes = new Uint8Array(await image.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return { inlineData: { mimeType: image.type, data: btoa(binary) } };
}

const modes = {
  localOnly: InferenceMode.ONLY_ON_DEVICE,
  hybridLocalFirst: InferenceMode.PREFER_ON_DEVICE,
  cloudFirst: InferenceMode.PREFER_IN_CLOUD,
};

function firebaseApp() {
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  if (Object.values(config).some(value => !value?.trim())) {
    throw new Error("Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID and VITE_FIREBASE_APP_ID in web/.env.local, then restart the server.");
  }
  return getApps().find(app => app.name === "[DEFAULT]") ?? initializeApp(config);
}

function createSdkModel(options) {
  const app = firebaseApp();
  initializePartWitnessAppCheck(app);
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  return getGenerativeModel(ai, options);
}

const registryWrappers = new WeakSet();

export function isModelWrapper(value) {
  return registryWrappers.has(value);
}

// The privacy allowlist as an index test: a shareable payload is already filtered; a private one drops what the allowlist removes.
function allowedFor(payload) {
  if (ShareablePayload.has(payload)) return () => true;
  if (!PrivatePayload.has(payload)) throw new TypeError("A typed payload is required.");
  const removed = new Set(buildShareableTokens(payload.tokens).removed.map(({ index }) => index));
  return index => !removed.has(index);
}

export function modelEntries(payload) {
  const allowed = allowedFor(payload);
  return preparePromptTokens(payload.tokens, allowed);
}

// The indices a model reply may select as field values (confident and allowed). Context labels in modelEntries are not among them.
export function selectableModelIndices(payload) {
  const allowed = allowedFor(payload);
  return selectableIndices(payload.tokens, allowed);
}

export function createModelRegistry({
  runtimeProof = false,
  sdkFactory = createSdkModel,
  refreshAttestation = () => refreshAppCheckToken(firebaseApp()),
  probeAttestation = () => probeAppCheckToken(firebaseApp()),
  cloudModel,
} = {}) {
  const wrappers = new Map();
  return Object.freeze({
    reset(kind) {
      wrappers.delete(kind);
    },
    get(kind) {
      if (!Object.hasOwn(modes, kind)) throw new TypeError("Unknown model kind.");
      if (runtimeProof && kind !== "localOnly") throw new TypeError("The runtime proof uses the local model.");
      if (wrappers.has(kind)) return wrappers.get(kind);
      let sdk;
      const instance = () => {
        if (sdk) return sdk;
        const options = {
          mode: modes[kind],
          onDeviceParams: {
            createOptions: runtimeProof ? proofModalities : modalities,
            ...(runtimeProof ? {} : { promptOptions: { responseConstraint: indexSchema } }),
          },
        };
        if (kind !== "localOnly") {
          const model = (cloudModel ?? import.meta.env.VITE_CLOUD_MODEL)?.trim();
          if (!model) throw new Error("Set VITE_CLOUD_MODEL to an explicit model name.");
          options.inCloudParams = {
            model,
            generationConfig: {
              maxOutputTokens: 200,
              temperature: 0.1,
              responseMimeType: "application/json",
              responseJsonSchema: indexSchema,
            },
          };
        }
        sdk = sdkFactory(options);
        return sdk;
      };
      const wrapper = Object.freeze({
        refreshAppCheck: refreshAttestation,
        probeAppCheck: probeAttestation,
        configuredRoute: modes[kind].toUpperCase(),
        initializeDeviceModel: progress => instance().initializeDeviceModel(progress),
        /** @param {PrivatePayload | ShareablePayload} payload */
        generate(payload, { repair = false, signal } = {}) {
          const isPrivate = PrivatePayload.has(payload);
          if (kind !== "localOnly" && payload?.crop != null) throw new TypeError("Models cannot use reviewer crops.");
          if (!ShareablePayload.has(payload) && !(kind === "localOnly" && isPrivate)) {
            throw new TypeError(`${kind} does not accept this payload type.`);
          }
          // The proof uses a fixed serial-free asset. Never read image bytes from an inference payload.
          if (runtimeProof && isPrivate) {
            return proofImagePart().then(part => instance().generateContent([prompt.runtimeProof, part]));
          }
          const entries = modelEntries(payload);
          if (entries === null) throw new RangeError("Too many OCR tokens.");
          const text = interpretationPrompt(entries, repair);
          // An abort signal goes only to the cloud-capable routes. It cancels the client request on the cloud leg; the SDK's on-device
          // call takes no options, so a call that has fallen back to the on-device model is not cancelled by it. The on-device-only
          // route is called exactly as before.
          return signal && kind !== "localOnly" ? instance().generateContent([text], { signal }) : instance().generateContent([text]);
        },
      });
      registryWrappers.add(wrapper);
      wrappers.set(kind, wrapper);
      return wrapper;
    },
  });
}
