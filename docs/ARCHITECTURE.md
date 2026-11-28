# Architecture

How PartWitness is built and why. See also [SECURITY-AND-PRIVACY.md](SECURITY-AND-PRIVACY.md), [EVALUATION.md](EVALUATION.md) and [DEPLOYMENT.md](DEPLOYMENT.md).

## Architecture and technology

| Piece | What it is |
|---|---|
| Web app (`web/`) | Vite 8, vanilla JavaScript ES modules (no UI framework), Tailwind CSS 4. Three pages: landing, capture, review. |
| OCR | Tesseract.js 7 in a browser worker, with the English data from `@tesseract.js-data/eng` (copied into `web/public/ocr/` by `web/prepare-ocr.mjs` before `npm start` and `npm run build`; that folder is generated and not committed). |
| On-device model | Chrome's built-in Gemini Nano (Prompt API), reached through Firebase AI Logic in `ONLY_ON_DEVICE` mode. |
| Cloud model (optional) | Firebase AI Logic with the Gemini Developer API (`GoogleAIBackend`), model named by `VITE_CLOUD_MODEL`; the hosted demo is configured with `gemini-3.5-flash-lite`. |
| Backend | Firebase JS SDK 12.19.0: anonymous Authentication, Cloud Firestore, App Check (reCAPTCHA Enterprise in production, a debug token only in local development), Firebase Hosting. |
| Offline | An outbox in IndexedDB keeps observations until they sync. |
| Rules | `firestore.rules` enforces who may write what (no self-approval, immutable observations and decisions, revision-checked approval). |
| Tests | `node --test`, Firestore rules tests against the emulator, ESLint 10. |

Where the code lives: `web/capture.js` (the capture page), `web/router.js` and `web/privacy/` (payload routing), `web/model-registry.js` (every Firebase AI Logic call), `web/catalog.js` (the bundled demo catalog and matcher), `web/review-*.js` (the reviewer desk), `web/outbox/` (offline outbox and sync), `contracts/` (confusable-character map and prompt).

## Three ways a label can be read

| | Local OCR only | On-device Gemini Nano | Cloud second opinion (optional) |
|---|---|---|---|
| Where it runs | In the browser | In Chrome, on this device | Firebase AI Logic, Gemini Developer API |
| Needs | Nothing | Desktop Chrome with Gemini Nano | A connection, a configured model and App Check, and the person's explicit OK |
| Gets | The image (never leaves the page) | The image and all OCR tokens (a `PrivatePayload`) | Allowlisted tokens only: no image, no serial number (a `ShareablePayload`) |
| Returns | Numbered words | Token indices only; code rebuilds the fields | Token indices only; code rebuilds the fields, validates them and shows them as a second opinion |

Behaviour follows what the browser reports (`LanguageModel.availability`), not screen size or user agent:

- **Nano available** (supported desktop Chrome): Prepare model, then Interpret tokens reads the label on the device.
- **Nano downloadable or downloading:** Prepare model stays available; Interpret tokens waits until a model is prepared. Meanwhile the form is pre-filled from the OCR text (labeled "Read from OCR text (no model)"), so the cloud second opinion does not wait for a download.
- **Nano unavailable** (no API, as on phones, or Chrome says unavailable): the page says so, hides the model steps, keeps OCR and manual correction, and offers the consented cloud second opinion.
- **Provenance is shown plainly:** "Read from OCR text (no model)" until the person types, then "Entered manually"; "Read on device" and "Read in cloud (redacted)" name the model route with its source. A model's original result is kept and shown separately from the person's edits.

## The problem

A worn label can read `REV B` or `REV 8`. In a catalog where both exist, guessing wrong means the wrong part gets installed or reordered. OCR cannot settle that, and a language model that "just answers" is worse: it sounds sure. PartWitness is built so that the model never decides anything. It points at words OCR already found, code works out what those words mean, and a second person approves the result.

## The design: read, interpret, decide

| Layer | What happens | Who decides |
|---|---|---|
| **Read** | Tesseract OCR runs in a browser worker and returns numbered words with boxes. The original image stays the source of truth. | Code |
| **Interpret** | A model gets only the numbered words and returns **token indices**, nothing else. Code rebuilds manufacturer, part number and revision from those indices, then matches them against the catalog. | Code. The model proposes. |
| **Decide** | A technician saves an observation. A different person (a reviewer) compares the evidence with the candidates and approves one. Approval is one revision-checked write that also records an immutable decision. | A human, enforced by `firestore.rules` |

Rules the code holds to (they are tested):

- The model returns indices only. Every index is validated, and fields are rebuilt from the OCR text in code.
- Ambiguity comes from the catalog, not the model. Look-alike characters (B/8, O/0, I/1, S/5) share a skeleton key. A bucket with more than one row is **AMBIGUOUS**; a single row is **UNIQUE** only on an exact match, otherwise **NEEDS_REVIEW**. Both candidates are shown and neither is pre-selected.
- Observations never change. An item changes only through `approve()`, and the rules reject self-approval, forged actors and replayed decisions.
- A model result that arrives late never overwrites what the person has typed.

## Where Firebase AI Logic is called

Every call to Firebase AI Logic goes through one file, [`web/model-registry.js`](../web/model-registry.js): `getAI(app, { backend: new GoogleAIBackend() })` then `getGenerativeModel(ai, options)` (Firebase JS SDK 12.19.0). It is the only file allowed to name `PREFER_*` inference modes or call `getGenerativeModel`; `npm run verify` fails if that appears anywhere else. No model instance is given tools.

## Design invariants

These hold across the code and are covered by tests (some by `npm run verify`):

1. **The model proposes; code and a person decide.** The model returns OCR token indices only. Fields are rebuilt in code from the OCR text.
2. **Ambiguity comes from the catalog.** Look-alike characters share a skeleton key. A bucket with more than one row is AMBIGUOUS; a single row is UNIQUE only on an exact match, otherwise NEEDS_REVIEW.
3. **Payload types decide where data may go.** A `PrivatePayload` goes only to the on-device wrapper. Cloud-capable wrappers accept a `ShareablePayload` (allowlisted tokens, no image) only. No model instance is given tools.
4. **One place names the inference modes.** `PREFER_*` modes and `getGenerativeModel` appear only in `web/model-registry.js` (plus one SDK contract test).
5. **A late model result never overwrites typed text.** Every model result is guarded by an operation id and a draft version.
6. **Observations are immutable.** An item changes only through `approve()`: one revision-checked batch that also writes an immutable decision, enforced by `firestore.rules`.
7. **No `innerHTML`, and no logging of OCR text or images.** Real credentials and local paths are never committed.

## Repository layout

- `web/`: the product (Vite, vanilla JavaScript, Firebase JS SDK) and its tests
- `contracts/`: the confusable-character map, the prompt and shared test vectors
- `firestore.rules`, `firestore.indexes.json`, `firebase.json`: Firestore rules and indexes, Hosting configuration and headers
- `scripts/`: test runner, repository verification, seed and reset scripts, measurement and Chrome-based check scripts, local start/stop helpers
- `tools/`: Python (Pillow) generators for the synthetic label fixtures
- `docs/`: these documents and the current screenshots
