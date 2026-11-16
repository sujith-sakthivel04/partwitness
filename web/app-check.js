import { CustomProvider, getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

const appChecks = new WeakMap();
export const appCheckRejectionStatus = "This device couldn't verify. Draft saved on this device.";

export function initializePartWitnessAppCheck(app) {
  if (appChecks.has(app)) return appChecks.get(app);
  let provider;
  if (import.meta.env.DEV) {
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
