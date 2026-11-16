import { preparePromptTokens, validateProposal } from "./label-fields.js";
import { makePrivatePayload } from "./privacy/payloads.js";
import { interpret as runAttempts } from "./resilience.js";

const pendingCalls = new WeakMap();

export function pendingModelCall(model) {
  return pendingCalls.get(model);
}

export async function interpret(model, tokens, image, { timeoutMs, opId }) {
  const start = performance.now();
  let attempts = 0;
  const finish = (state, source, details = {}) => ({
    state, attempts, source, ms: Math.round(performance.now() - start), opId, ...details,
  });

  const entries = preparePromptTokens(tokens);
  if (entries === null) return finish("capped");
  if (!entries.length) return finish("failed");
  const allowedIndices = new Set(entries.map(({ index }) => index));
  let payload;
  try {
    payload = makePrivatePayload(image, tokens);
  } catch {
    return finish("failed");
  }
  const { kind, fields, raw, source, settled } = await runAttempts({
    generateContent: repair => model.generate(payload, { repair }),
  }, {
    request(repair) {
      attempts++;
      return repair;
    },
    validate: raw => validateProposal(raw, tokens, allowedIndices),
    timeoutMs,
  });
  if (settled) {
    pendingCalls.set(model, settled);
    settled.then(() => {
      if (pendingCalls.get(model) === settled) pendingCalls.delete(model);
    });
  }
  const details = raw === undefined ? {} : { rawText: raw };
  if (kind === "success") return finish("proposed", source, { ...details, proposal: fields });
  return finish(kind, source, details);
}
