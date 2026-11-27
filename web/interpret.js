import { validateProposal } from "./label-fields.js";
import { isModelWrapper, modelEntries, selectableModelIndices } from "./model-registry.js";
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

// `perAttempt` and `signal` are for the cloud second opinion (see resilience.js): each attempt gets its own deadline and is aborted at it,
// and `signal` lets the page cancel (Reset). Left out, the behavior is the original one, which is what the Nano path uses.
export async function interpret(model, payload, { timeoutMs, opId, draftVersion, perAttempt = false, signal } = {}) {
  if (!isModelWrapper(model)) throw new TypeError("Interpretation requires a registry wrapper.");
  const start = performance.now();
  let attempts = 0;
  const finish = (state, source, details = {}) => ({
    state, attempts, source, ms: Math.round(performance.now() - start), opId, draftVersion, ...details,
  });

  const entries = modelEntries(payload);
  if (entries === null) return finish("capped");
  // Only confident, allowed tokens can be selected; label-context entries are shown to the model but never selectable. With nothing
  // selectable no model request is made (same as before for a page with no usable tokens).
  const allowedIndices = selectableModelIndices(payload);
  if (!allowedIndices.size) return finish("failed");
  const { kind, fields, raw, source, settled, failure, reason, aborted, after, attemptMs } = await runAttempts(
    (repair, control) => model.generate(payload, { repair, signal: control?.signal }), {
      request(repair) {
        attempts++;
        return repair;
      },
      validate: raw => validateProposal(raw, payload.tokens, allowedIndices, { redacted: ShareablePayload.has(payload) }),
      refreshAppCheck: model.refreshAppCheck,
      timeoutMs,
      perAttempt,
      signal,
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
  return finish(kind, source, {
    ...details,
    ...(reason === "app-check" && { reason }),
    // Cloud mode only: the client request was aborted; what the earlier attempt ended with; whole-number milliseconds per attempt.
    ...(aborted && { aborted }), ...(after && { after }), ...(attemptMs && { attemptMs }),
  });
}
