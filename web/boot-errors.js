// Plain-language messages for failures that happen outside a user action: a page that cannot start, a list that cannot
// load, a promise nobody awaited. Nothing here reads an error's message or a rejection's reason, because those can carry
// OCR text; the messages are fixed sentences. Nothing here logs.
import { isStorageFailure } from "./outbox/runtime-core.js";

export const STORAGE_MESSAGE = "This browser cannot open local storage, so the reviewer desk cannot start.";
export const START_FAILED_MESSAGE = "The reviewer desk could not start. Your saved observations are untouched.";
export const LIST_FAILED_MESSAGE = "Could not read the saved list on this device.";
export const REJECTION_MESSAGE = "Something went wrong in the background. Your saved observations are untouched. Try the action again, or reload the page.";

// Only a storage failure gets the storage sentence and no retry (retrying cannot help). Anything else is a generic
// message with a retry.
export function bootFailure(error) {
  return isStorageFailure(error)
    ? { message: STORAGE_MESSAGE, retry: false }
    : { message: START_FAILED_MESSAGE, retry: true };
}

// One handler for promises that reject with no catch. It shows a fixed sentence through the page's own banner and calls
// preventDefault so the browser does not also print the reason (which could hold OCR text) to the console.
export function installRejectionBanner(target, show) {
  const handler = event => {
    event?.preventDefault?.();
    show(REJECTION_MESSAGE);
  };
  target.addEventListener("unhandledrejection", handler);
  return () => target.removeEventListener?.("unhandledrejection", handler);
}
