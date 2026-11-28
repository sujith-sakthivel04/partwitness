import { isAppCheckRejection } from "./app-check.js";

export class TimeoutError extends Error {
  constructor(ms) {
    super(`Model timed out after ${ms} ms.`);
    this.name = "TimeoutError";
  }
}

export async function withTimeout(promise, ms = 6000, clock = globalThis) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = clock.setTimeout(() => reject(new TimeoutError(ms)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clock.clearTimeout(timer);
  }
}

export const RETRY_PAUSE_MS = 500;

// Per-attempt mode (the cloud second opinion). Each attempt has its own deadline, and at the deadline the client request is aborted
// (abandoned: the server may still finish its work; nothing here claims otherwise). A timeout or a cancel is terminal: no further
// attempt. Late completions are never read.
//
// AT MOST TWO generation attempts, whichever way they end. The second one happens only after the first ended with an unusable answer
// (after RETRY_PAUSE_MS) or with an App Check rejection (after one attestation refresh). Whatever the second ends with is final: a
// second unusable answer or a second rejection is returned, never retried, and never triggers another refresh.
//
// Hard ceiling, refresh included: 2 x timeoutMs + RETRY_PAUSE_MS from the start (16.5 s at 8 s). Every attempt's deadline is the
// smaller of timeoutMs and what is left of that ceiling, and the refresh is bounded by it too. The page adds a short cleanup wait
// after an abort (capture.js, 750 ms). An attestation refresh cannot be cancelled: after a cancel or its bound it is left to finish
// on its own and its outcome is ignored, but nothing waits for it and nothing follows it.
//
// The abort uses the signal's DEFAULT reason (a DOMException named "AbortError"). @firebase/ai treats only that name as a clean abort;
// any other reason is wrapped as a generic error and, on the cloud-first route, can start the (uncancellable) on-device fallback.
// Even with the default reason, a call that has ALREADY fallen back to the on-device model cannot be cancelled: its `settled` promise
// stays pending, and the caller keeps the busy lock for it.
async function interpretPerAttempt(generate, {
  request, validate, refreshAppCheck, onRetry = () => {}, timeoutMs = 6000, clock = globalThis, signal: external, singleAttempt = false,
}) {
  const tick = () => (clock.now ? clock.now() : (globalThis.performance?.now?.() ?? Date.now()));
  const attemptMs = [];
  let lastFailure;
  const startedAt = tick();
  // SINGLE ATTEMPT (singleAttempt; what the page uses for the cloud second opinion): exactly one generation attempt, so the whole ceiling is that one attempt's timeoutMs. No pause, no
  // second attempt, no attestation refresh. Everything else (abort, cancel, late results) is unchanged. Off by default.
  const ceiling = singleAttempt ? timeoutMs : 2 * timeoutMs + RETRY_PAUSE_MS;
  const remaining = () => ceiling - (tick() - startedAt);

  async function attempt(repair, previousError) {
    if (external?.aborted) return { stopped: "cancelled" };
    const deadline = Math.min(timeoutMs, remaining());
    if (deadline <= 0) return { stopped: "timeout" };
    const controller = new AbortController();
    const input = request(repair, previousError);
    const started = tick();
    let timer;
    let onExternal;
    let active;
    const stop = new Promise(resolve => {
      timer = clock.setTimeout(() => resolve("timeout"), deadline);
      onExternal = () => resolve("cancelled");
      external?.addEventListener("abort", onExternal, { once: true });
    });
    const call = (async () => {
      let response;
      let raw;
      let source;
      try {
        active = Promise.resolve(generate(input, { signal: controller.signal }));
        ({ response } = await active);
        raw = response.text();
        source = response.inferenceSource;
      } catch (error) {
        return { kind: "failed", reason: isAppCheckRejection(error) ? "app-check" : "sdk", error, raw, source };
      }
      try {
        return { kind: "success", fields: validate(raw), raw, source };
      } catch (error) {
        return { kind: "failed", reason: "invalid-output", error, raw, source };
      }
    })();
    const first = await Promise.race([call, stop]);
    clock.clearTimeout(timer);
    external?.removeEventListener("abort", onExternal);
    attemptMs.push(Math.round(tick() - started));
    if (first === "timeout" || first === "cancelled") {
      controller.abort();
      return { stopped: first, active, controller };
    }
    return first;
  }

  // A deadline or a cancel. `settled` is the in-flight call (only present when one was started); it ends when the call does, which is
  // prompt if the abort reached it and never if it is uncancellable. `failure` is null for our own abort and for a late success.
  const stopped = ({ stopped: kind, active, controller }) => ({
    kind,
    aborted: controller !== undefined,
    ...(lastFailure && { after: lastFailure }),
    attemptMs,
    settled: active?.then(() => {}, () => {}),
    failure: active?.then(() => null, error =>
      (controller.signal.aborted && error?.name === "AbortError" ? null : error ?? new Error("The model call failed."))),
  });
  const finish = result => (result.stopped ? stopped(result) : { ...result, attemptMs });

  // Waits RETRY_PAUSE_MS; false if the cancel signal fires first (Reset during the pause).
  const pause = () => new Promise(resolve => {
    let timer;
    const done = ok => {
      clock.clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
      resolve(ok);
    };
    const onAbort = () => done(false);
    timer = clock.setTimeout(() => done(true), RETRY_PAUSE_MS);
    external?.addEventListener("abort", onAbort, { once: true });
  });
  const cancelled = () => stopped({ stopped: "cancelled" });

  // Waits for the attestation refresh, but not past `ms` and not past a cancel (Reset), so neither can be held up by a refresh that
  // never ends. Resolves "done", "failed", "timeout" or "cancelled". The refresh is not started if the cancel already fired.
  const refresh = ms => new Promise(resolve => {
    let timer;
    let finished = false;
    const end = outcome => {
      if (finished) return;
      finished = true;
      clock.clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => end("cancelled");
    if (external?.aborted) return end("cancelled");
    timer = clock.setTimeout(() => end("timeout"), ms);
    external?.addEventListener("abort", onAbort, { once: true });
    let pending;
    try {
      pending = Promise.resolve(refreshAppCheck());
    } catch {
      return end("failed");
    }
    pending.then(() => end("done"), () => end("failed"));
  });

  // Generation attempt 1.
  const first = await attempt(false);
  if (first.stopped || first.kind === "success" || singleAttempt) return finish(first);
  if (first.reason === "invalid-output") {
    lastFailure = first.reason;
    onRetry();
    if (!(await pause())) return cancelled();
    return finish(await attempt(true, first.error)); // generation attempt 2, the last, whatever it ends with
  }
  if (first.reason === "app-check" && refreshAppCheck) {
    lastFailure = first.reason;
    onRetry();
    const bound = Math.min(timeoutMs, remaining());
    if (bound <= 0) return finish(first);
    const outcome = await refresh(bound);
    if (outcome === "cancelled") return cancelled();
    if (outcome !== "done") return finish(first);
    return finish(await attempt(false)); // generation attempt 2, the last, whatever it ends with
  }
  return finish(first);
}

export async function interpret(generate, {
  request, validate, refreshAppCheck, onRetry = () => {}, timeoutMs = 6000, clock = globalThis, perAttempt = false, signal, singleAttempt = false,
}) {
  if (perAttempt) return interpretPerAttempt(generate, { request, validate, refreshAppCheck, onRetry, timeoutMs, clock, signal, singleAttempt });
  let active;
  let stopped = false;
  let refreshing = false;

  async function attempt(repair) {
    const input = request(repair);
    let response;
    let raw;
    let source;
    try {
      active = Promise.resolve(generate(input));
      ({ response } = await active);
      if (stopped) return;
      raw = response.text();
      source = response.inferenceSource;
    } catch (error) {
      if (error?.name === "TimeoutError") throw error;
      return { kind: "failed", reason: isAppCheckRejection(error) ? "app-check" : "sdk", error, raw, source };
    } finally {
      active = undefined;
    }
    try {
      return { kind: "success", fields: validate(raw), raw, source };
    } catch (error) {
      return { kind: "failed", reason: "invalid-output", error, raw, source };
    }
  }

  async function run() {
    let repair = false;
    let result = await attempt(repair);
    if (stopped || result.kind === "success") return result;
    if (result.reason !== "app-check") {
      onRetry();
      await new Promise(resolve => clock.setTimeout(resolve, 500));
      if (stopped) return;
      repair = result.reason === "invalid-output";
      result = await attempt(repair);
    }
    if (stopped || result.reason !== "app-check" || !refreshAppCheck) return result;
    onRetry();
    refreshing = true;
    try {
      await refreshAppCheck();
    } catch {
      return result;
    } finally {
      refreshing = false;
    }
    if (!stopped) return attempt(repair);
  }

  try {
    return await withTimeout(run(), timeoutMs, clock);
  } catch (error) {
    if (error?.name !== "TimeoutError") throw error;
    stopped = true;
    return {
      kind: refreshing ? "failed" : "timeout",
      ...(refreshing && { reason: "app-check" }),
      settled: active?.then(() => {}, () => {}),
      // How the stuck call ended, if it ended in failure: the error, or null. Always resolves, so nobody has to catch it; it lets the
      // page say what went wrong once a call that already timed out finally fails.
      failure: active?.then(() => null, error => error ?? new Error("The model call failed.")),
    };
  }
}
