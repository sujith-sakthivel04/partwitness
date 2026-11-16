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

export async function interpret(model, {
  request, validate, onRetry = () => {}, timeoutMs = 6000, clock = globalThis,
}) {
  let active;
  let stopped = false;
  let raw;
  let source;

  async function attempt(repair) {
    const input = request(repair);
    let response;
    try {
      active = Promise.resolve(model.generateContent(input));
      ({ response } = await active);
      if (stopped) return;
      raw = response.text();
      source = response.inferenceSource;
    } catch (error) {
      if (error?.name === "TimeoutError") throw error;
      return { kind: "failed", reason: "sdk", error, raw, source };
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
    await new Promise(resolve => clock.setTimeout(resolve, 500));
    if (!stopped) return attempt(result.reason === "invalid-output");
  }

  try {
    return await withTimeout(run(), timeoutMs, clock);
  } catch (error) {
    if (error?.name !== "TimeoutError") throw error;
    stopped = true;
    return {
      kind: "timeout", raw, source,
      settled: active?.then(() => {}, () => {}),
    };
  }
}
