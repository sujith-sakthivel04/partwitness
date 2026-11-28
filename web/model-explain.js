// Plain words for the on-device model's state, kept apart from OCR: OCR (Tesseract, in the page) works whatever this says.
// `reason` is why the model is unavailable, as the page learned it: "no-api" (the browser has no Prompt API at all, as on most phones),
// "api-unavailable" (the API exists and says "unavailable" for this device or profile), "error" (the readiness check itself threw).

export const OCR_ONLY_LABEL = "Read from OCR text (no model)";
export const RESTORED_LABEL = "Restored draft (not read by a model)";

const WHAT_STILL_WORKS = "OCR and manual entry still work, and you can ask for a cloud second opinion (redacted text only, with your OK).";

export function unavailableReason(api, answer) {
  if (!api) return "no-api";
  return answer === "unavailable" ? "api-unavailable" : "";
}

export function explainUnavailable(reason) {
  switch (reason) {
    case "no-api":
      return "This browser does not offer Chrome's on-device AI. That is normal on phones and in some Chrome profiles.";
    case "api-unavailable":
      return "Chrome says the on-device model is unavailable on this device (it needs a supported desktop with enough free storage).";
    case "error":
      return "The browser could not report whether the on-device model is ready.";
    default:
      return "The on-device model is not available here.";
  }
}

// The one line under the model buttons when Prepare is off, saying why. Nothing for states where Prepare is on.
export function readinessReason(stateName, reason) {
  if (stateName === "checking") return "Checking whether this browser has the on-device model…";
  if (stateName === "unavailable") return `${explainUnavailable(reason)} ${WHAT_STILL_WORKS}`;
  if (stateName === "offline") return `You are offline, so the on-device model cannot be downloaded. ${WHAT_STILL_WORKS}`;
  return "";
}

// The route line under the model card. With no on-device model it must not say "on this device first": it says what happens instead.
export function routeNote(stateName) {
  if (stateName === "unavailable") {
    return "On-device AI is not available in this browser, so there is no model step here. The label is read by OCR in this page: check and edit the fields, and, only if you choose to, ask the cloud model for a second opinion (redacted text words only, with your OK, in Catalog match).";
  }
  return "Route: on this device first. A cloud second opinion is optional, shares redacted text words only, and needs your OK.";
}

// What a failed or substituted cloud second opinion says. Never invents a reset time; never encourages an immediate retry after a
// limit or service problem. `retry` is whether the Try again button is offered.
export function cloudFailureMessage(httpStatus) {
  const status = Number(httpStatus);
  if (status === 429) {
    return { heading: "The cloud model's usage limit was reached", retry: false,
      message: "The cloud model refused the request because its usage limit was reached (HTTP 429), so there is no second opinion. Trying again straight away will not help: close this window and try again later. Your local assessment is still available." };
  }
  if (status >= 500 && status <= 599) {
    return { heading: "The cloud service had a problem", retry: false,
      message: `The cloud service had a problem (HTTP ${status}), so there is no second opinion. Close this window and try again in a little while. Your local assessment is still available.` };
  }
  if (status >= 400 && status <= 499) {
    return { heading: "The cloud service refused the request", retry: false,
      message: `The cloud service refused the request (HTTP ${status}), so there is no second opinion. Your local assessment is still available.` };
  }
  return undefined;
}

export const CLOUD_FALLBACK_MESSAGE = "The cloud request did not work (for example its usage limit was reached or the service had a problem), so there is no second opinion. Your local assessment is unchanged. The on-device model answered instead, which is not a second opinion. Close this window and try again later.";
