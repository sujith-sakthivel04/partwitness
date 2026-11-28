// Debug-only (?debug=1) evidence about a failing cloud call, recorded WITHOUT touching what the SDK does or reading anything private.
// It never records a token, a header value, a request body, label text or an image. What it keeps: HTTP status, milliseconds to the response
// headers, whether the App Check header was present on the request (a yes or no), and, for an error response only, the server's own error
// status, code, reason names and a short sanitized message. The page's trace shows it in the debug diagnostics panel.

// The two Google hosts whose calls matter here, by what they are called in the trace.
const WATCHED = new Map([
  ["firebasevertexai.googleapis.com", "cloud request"],
  ["firebaseappcheck.googleapis.com", "app check exchange"],
]);

// Anything shaped like a key, a token or a long opaque id is replaced; the rest is cut to a short single line.
const OPAQUE = /AIza[0-9A-Za-z_-]{20,}|eyJ[0-9A-Za-z_-]{10,}|[0-9A-Za-z_-]{40,}/g;
export function sanitizeMessage(value, max = 160) {
  return String(value ?? "").replace(OPAQUE, "[redacted]").replace(/\s+/g, " ").trim().slice(0, max);
}

const short = (value, max = 40) => String(value).slice(0, max);

// The error body a Google API sends with a non-2xx response: { error: { code, status, message, details: [{ reason }] } }.
export function summarizeErrorBody(text) {
  let error;
  try { error = JSON.parse(text)?.error; } catch { return { body: "not JSON" }; }
  if (!error || typeof error !== "object") return { body: "no error object" };
  const reasons = (Array.isArray(error.details) ? error.details : []).map(detail => detail?.reason).filter(reason => typeof reason === "string");
  return {
    ...(error.code != null && { errorCode: short(error.code) }),
    ...(error.status && { errorStatus: short(error.status) }),
    ...(error.message && { errorMessage: sanitizeMessage(error.message) }),
    ...(reasons.length && { reasons: reasons.slice(0, 4).map(reason => short(reason)) }),
  };
}

// What the page keeps of an error thrown by the model call: its name and code, the HTTP status the SDK attached, and a sanitized message.
export function summarizeError(error) {
  if (!error) return undefined;
  const data = error.customErrorData ?? error.customData ?? {};
  const reasons = (Array.isArray(data.errorDetails) ? data.errorDetails : []).map(detail => detail?.reason).filter(reason => typeof reason === "string");
  return {
    name: short(error.name ?? "Error"),
    ...(error.code != null && { code: short(error.code) }),
    ...(data.status != null && { httpStatus: Number(data.status) || short(data.status, 12) }),
    ...(reasons.length && { reasons: reasons.slice(0, 4).map(reason => short(reason)) }),
    ...(error.message && { message: sanitizeMessage(error.message) }),
  };
}

function hasHeader(headers, name) {
  if (!headers) return false;
  if (typeof headers.has === "function") return headers.has(name);
  if (Array.isArray(headers)) return headers.some(([key]) => String(key).toLowerCase() === name);
  return Object.keys(headers).some(key => key.toLowerCase() === name);
}

function labelFor(url) {
  let parsed;
  try { parsed = new URL(url, globalThis.location?.href); } catch { return undefined; }
  const label = WATCHED.get(parsed.hostname);
  if (!label) return undefined;
  // The App Check exchange names its operation after a colon in the path; that name is safe to show.
  const operation = parsed.hostname.startsWith("firebaseappcheck") ? /:([A-Za-z]{1,60})$/.exec(parsed.pathname)?.[1] : undefined;
  return operation ? `${label} ${operation}` : label;
}

// Wraps fetch once. Calls to any other host return the original promise untouched. For the two watched hosts the original promise is also
// returned untouched; the record is made on the side, so nothing is delayed and nothing about the call changes.
export function observeFetch(record, { target = globalThis, now = () => performance.now() } = {}) {
  const original = target.fetch;
  if (typeof original !== "function" || target.__pwFetchObserved) return false;
  target.__pwFetchObserved = true;
  target.fetch = function observedFetch(input, init) {
    const call = original.apply(this, arguments);
    const label = labelFor(typeof input === "string" ? input : input?.url ?? String(input));
    if (!label) return call;
    const started = now();
    const cloud = label === "cloud request";
    const appCheckHeader = cloud ? { appCheckHeader: hasHeader(init?.headers ?? input?.headers, "x-firebase-appcheck") } : {};
    call.then(response => {
      const detail = { status: response.status, headersMs: Math.round(now() - started), ...appCheckHeader };
      if (response.ok) { record(`${label} http`, detail); return; }
      response.clone().text().then(text => record(`${label} http`, { ...detail, ...summarizeErrorBody(text) }), () => record(`${label} http`, detail));
    }, error => record(`${label} failed`, { name: short(error?.name ?? "Error"), ms: Math.round(now() - started), ...appCheckHeader }));
    return call;
  };
  return true;
}
