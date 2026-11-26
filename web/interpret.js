import { validateProposal } from "./label-fields.js";
import { isModelWrapper, modelEntries } from "./model-registry.js";
import { ShareablePayload } from "./privacy/payloads.js";
import { interpret as runAttempts } from "./resilience.js";

const pendingCalls = new WeakMap();
const lateFailures = new WeakMap();

export function pendingModelCall(model) {
  return pendingCalls.get(model);
}

// The error a call that had already timed out finally failed with (once pendingModelCall has settled), or null.
export function lateFailureOf(model) {
  return lateFailures.get(model) ?? Promise.resolve(null);
}

export async function interpret(model, payload, { timeoutMs, opId, draftVersion } = {}) {
  if (!isModelWrapper(model)) throw new TypeError("Interpretation requires a registry wrapper.");
  const start = performance.now();
  let attempts = 0;
  const finish = (state, source, details = {}) => ({
    state, attempts, source, ms: Math.round(performance.now() - start), opId, draftVersion, ...details,
  });

  const entries = modelEntries(payload);
  if (entries === null) return finish("capped");
  if (!entries.length) return finish("failed");
  const allowedIndices = new Set(entries.map(({ index }) => index));
  const { kind, fields, raw, source, settled, failure, reason } = await runAttempts(repair => model.generate(payload, { repair }), {
    request(repair) {
      attempts++;
      return repair;
    },
    validate: raw => validateProposal(raw, payload.tokens, allowedIndices, { redacted: ShareablePayload.has(payload) }),
    refreshAppCheck: model.refreshAppCheck,
    timeoutMs,
  });
  if (settled) {
    pendingCalls.set(model, settled);
    lateFailures.set(model, failure);
    settled.then(() => {
      if (pendingCalls.get(model) === settled) pendingCalls.delete(model);
    });
  }
  const details = raw === undefined ? {} : { rawText: raw };
  if (kind === "success") return finish("proposed", source, { ...details, proposal: fields });
  return finish(kind, source, { ...details, ...(reason === "app-check" && { reason }) });
}
