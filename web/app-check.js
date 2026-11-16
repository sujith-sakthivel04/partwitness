import { CustomProvider, getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

const appChecks = new WeakMap();
const b64url = value => btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

// The Functions emulator decodes App Check tokens without verifying them, but it still wants a
// token on the request. This unsigned placeholder is only ever chosen when VITE_USE_EMULATORS is "1".
export function emulatorAppCheckToken(now = Date.now()) {
  return {
    token: `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ sub: "emulator-app", iss: "emulator" })}.emulator`,
    expireTimeMillis: now + 60 * 60 * 1000,
  };
}

export const appCheckRejectionStatus = "This device couldn't verify. Draft saved on this device.";

export function initializePartWitnessAppCheck(app) {
  if (appChecks.has(app)) return appChecks.get(app);
  let provider;
  // Compared inline so a build without VITE_USE_EMULATORS=1 drops this branch entirely.
  if (import.meta.env.VITE_USE_EMULATORS === "1") {
    provider = new CustomProvider({ getToken: async () => emulatorAppCheckToken() });
  } else if (import.meta.env.DEV) {
    const token = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN?.trim();
    if (token) self.FIREBASE_APPCHECK_DEBUG_TOKEN = token;
  } else {
    const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY?.trim();
    if (siteKey) provider = new ReCaptchaEnterpriseProvider(siteKey);
  }
  // The debug exchange bypasses this provider. Without attestation config,
  // local inference still works and App Check cannot issue a usable token.
  provider ??= new CustomProvider({
    getToken: async () => {
      throw Object.assign(new Error("App Check credentials are not configured."), { code: "app-check/not-configured" });
    },
  });
  const check = initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: false });
  appChecks.set(app, check);
  return check;
}

export function refreshAppCheckToken(app) {
  return getToken(initializePartWitnessAppCheck(app), true);
}

export function isAppCheckRejection(error) {
  const details = error?.customErrorData ?? error?.customData;
  if (/(^|\/)api-not-enabled$/i.test(error?.code ?? "") ||
      details?.errorDetails?.some?.(item => item?.reason === "SERVICE_DISABLED")) {
    return false;
  }
  return /^app-check\//i.test(error?.code ?? "") ||
    /app[ _-]?check|attestation/i.test(error?.message ?? "") ||
    (details?.status === 403 && /permission[_ ]denied/i.test(error?.message ?? ""));
}
