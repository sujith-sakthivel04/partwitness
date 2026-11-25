# PartWitness

**A part label is evidence. PartWitness reads it, shows its work, and makes a person sign off.**

Built for #BuildHybridAI 2026. Licensed under the [Apache License 2.0](LICENSE).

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

Every call to Firebase AI Logic goes through one file, [`web/model-registry.js`](web/model-registry.js): `getAI(app, { backend: new GoogleAIBackend() })` then `getGenerativeModel(ai, options)` (Firebase JS SDK 12.19.0). It is the only file allowed to name `PREFER_*` inference modes or call `getGenerativeModel`; `npm run verify` fails if that appears anywhere else. No model instance is given tools.

## Hybrid routing and privacy

There are two kinds of payload, and the type decides where each may go (`web/router.js`, `web/privacy/`):

| Payload | Contains | May go to |
|---|---|---|
| `PrivatePayload` | The image and all OCR tokens, including serial numbers | Only the `ONLY_ON_DEVICE` model (Chrome's built-in Gemini Nano). If Nano is not ready, the route is manual entry. |
| `ShareablePayload` | Allowlisted tokens only (serial numbers removed), **no image** | `PREFER_ON_DEVICE` (hybrid) or `PREFER_IN_CLOUD`. A cloud call happens only after the user previews exactly what would be shared and confirms. |

The reviewer can see a cropped image of the label only if the technician ticks "Share crop with reviewers". The crop is redacted and capped at 200 KB, and it is stored for the reviewer, not sent to any model. OCR text and images are never logged. Without Nano, the app falls back to manual entry (pre-filled from OCR) and the optional confirmed cloud second opinion.

## The Android attempt

The repo also contains `android/`, a one-screen Android runtime proof. It builds the on-device model with Firebase AI Logic (`ONLY_ON_DEVICE`, Nano preview), sends a bundled synthetic label, and shows the result, the timing and the SDK's `inferenceSource`. **It has never returned a model response on a device**: the test phone reported the model as `UNAVAILABLE` (device or developer-preview enrollment), so nothing on Android is verified. The submitted product is the Chrome web app in `web/`. Android is left untouched as the start of a future port. Its setup is in [`android/README.md`](android/README.md).

## Run it

You need Node.js 22.12 or later on 22.x, or Node 24 LTS. Chrome is the target browser.

### Windows, with the local emulators (recommended)

Needs Java (JDK 17 or newer; the Firebase tools warn that a future version will want 21) on top of Node.

```powershell
cd web
npm ci
cd ..
.\start.ps1
```

This starts the Firebase Auth and Firestore emulators, seeds the demo workspace, starts the web app and opens the landing page. The pages are `/`, `/capture.html` and `/review.html` on `http://localhost:5173`. Ctrl+C stops everything. If script execution is blocked, use `cd web; npm run dev:all` instead. `start.ps1` has more switches (`-Reset`, `-KillStale`, `-NoBrowser`); `.\stop.ps1` cleans up after a closed terminal.

To act as two people, use a normal Chrome window for the technician on `/capture.html` and an Incognito window for the reviewer on `/review.html`. A reviewer cannot approve their own observation.

### No emulator, no Firebase

```powershell
cd web
npm ci
npm start
```

Open `http://localhost:5173/capture.html`. Without a Firebase config the app still reads labels (Clear fixture, Worn fixture, or your own PNG or JPEG), proposes fields, and saves observations on the device. It says that sync is not configured. Reviewing needs a backend, so use the emulators or a real project for that.

### Against a real Firebase project

Copy `web/.env.example` to `web/.env.local` and fill in the Web app's `apiKey`, `projectId` and `appId`. Then run `.\start.ps1 -Real` (**this writes to that project**). To use the cloud second opinion, also set `VITE_CLOUD_MODEL` and an App Check debug token; see [`web/README.md`](web/README.md). Never commit `.env.local`.

### Chrome's on-device model

Gemini Nano needs desktop Chrome with the Prompt API and image input enabled (`chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`). The capture page's **Check readiness** button reports what your Chrome exposes. Without it, the manual path still works end to end.

## Check the repo

```powershell
cd web
npm test          # starts and stops its own Firestore emulator
npm run verify    # tests, build, and repository checks; prints PASS or FAIL per line
```

`npm run verify` also checks that there is no `innerHTML`, that `PREFER_*` and `getGenerativeModel` appear only in `web/model-registry.js`, that no keys or local paths are tracked, and that `firestore.rules` is unchanged.

## Measured results

| Measure | Result |
|---|---|
| Reading accuracy on 20 label fixtures (OCR and on-device model) | pending 20-fixture run |
| Time per read on those fixtures | pending 20-fixture run |

Nothing is claimed here until that run is done. [`JUDGE-STRESS-CHECKLIST.md`](JUDGE-STRESS-CHECKLIST.md) lists the stress scenarios with what passed, with its evidence, and what has not been run.

## Layout

- `web/`: the product (Vite, vanilla JS, Firebase JS SDK)
- `contracts/`: the confusable-character map, the prompt and shared test vectors
- `firestore.rules`: who may write what
- `scripts/`: seed, reset and test runners
- `android/`: the unverified Android proof described above
