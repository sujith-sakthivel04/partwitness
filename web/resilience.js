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

export async function interpret(generate, {
  request, validate, refreshAppCheck, onRetry = () => {}, timeoutMs = 6000, clock = globalThis,
}) {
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
    const result = await attempt(false);
    if (stopped || result.kind === "success") return result;
    onRetry();
    if (result.reason === "app-check") {
      if (!refreshAppCheck) return result;
      refreshing = true;
      try {
        await refreshAppCheck();
      } catch {
        return result;
      } finally {
        refreshing = false;
      }
      if (!stopped) return attempt(false);
      return;
    }
    await new Promise(resolve => clock.setTimeout(resolve, 500));
    if (!stopped) return attempt(result.reason === "invalid-output");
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
    };
  }
}
