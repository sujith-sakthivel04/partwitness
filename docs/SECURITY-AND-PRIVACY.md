# Security and privacy

## What leaves the device, and when

There are two kinds of payload, and the type decides where each may go (`web/router.js`, `web/privacy/`):

| Payload | Contains | May go to |
|---|---|---|
| `PrivatePayload` | The image and the OCR tokens (including serial-like ones), held in the page | Only the `ONLY_ON_DEVICE` wrapper (Chrome's built-in Gemini Nano). The wrapper builds a text prompt from the filtered tokens only: serial-like and non-catalog-like tokens are withheld even here, and the image is never sent to the model. If Nano is not ready, the route is manual entry. |
| `ShareablePayload` | Allowlisted tokens only (serial numbers removed), **no image** | `PREFER_ON_DEVICE` (hybrid) or `PREFER_IN_CLOUD`. A cloud call happens only after the user previews exactly what would be shared and confirms. |

**Runtime-proof page.** `/proof.html` is a separate check of Chrome's on-device runtime: it sends one fixed, bundled synthetic image (fictional values) with its prompt to the local model, and never a user's label or OCR text.

**Cloud input versus reviewer evidence.** What a cloud model may receive is only the numbered, allowlisted text tokens, after the person previews them and presses Send; the image is never sent to a model. Separately, the technician may tick "Share crop with reviewers": that optional crop is redacted (only the allowed words stay visible), capped at 200 KB and stored in Firestore for the human reviewer. It is evidence for a person, not model input. OCR text and images are never logged. Without Nano, the app falls back to manual entry (pre-filled from OCR) and the optional confirmed cloud second opinion.

What it does not do: the web build reads labels by OCR only and has no barcode path. Photograph the label level; a strongly tilted label falls back to manual entry. The measured numbers below come from synthetic labels; the few real phone photos tried gave mixed results (see Limitations).

## Controls

- **Consent.** Nothing is sent to a cloud model until the person has seen exactly which numbered words would be shared and presses **Send for second opinion**. Nothing is sent automatically. One request is made (up to 30 seconds, no automatic retry), and its answer never replaces, saves or approves an observation.
- **Authentication and rules.** Anonymous Firebase Authentication. `firestore.rules` rejects self-approval, forged actors, edits to observations and decisions, and approvals against a stale revision.
- **App Check.** Production uses reCAPTCHA Enterprise; Firebase AI Logic requests are enforced, Firestore and Authentication are in monitoring only. A debug token is read only in local development and is never part of a production build.
- **Browser API key.** The Web app's key (`apiKey` in the Firebase config) is an identifier, not a secret, but it should be restricted: HTTP-referrer restriction to the hosted origins (and `http://localhost:5173` while developing) and an API restriction to the six APIs the app calls (Identity Toolkit, Token Service, Cloud Firestore, Firebase Installations, Firebase App Check, Firebase AI Logic).
- **Headers.** `firebase.json` sets a Content-Security-Policy (currently report-only), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy`.
- **Secrets.** `web/.env.local` (git-ignored) holds your project's configuration; `web/.env.example` lists the variable names with empty values. Service-account keys, debug tokens, `google-services.json` and `.env*` files are git-ignored, and `npm run verify` fails if key shapes, UUIDs, local paths or such files are tracked. That check is a safeguard, not proof that nothing sensitive is anywhere in history.
- **Logging.** OCR text and images are never logged. The optional `?debug=1` diagnostics record only timings, HTTP status, whether an App Check header was sent, and sanitized error text.
- **Known gaps.** See Limitations in [EVALUATION.md](EVALUATION.md): the content-security-policy is not yet enforcing, Firestore App Check is not enforced, and an OCR-seeded observation is stored as `manual`.
