# PartWitness

**A part label is evidence. PartWitness reads it, shows its work, and makes a person sign off.**

A web application for recording and reviewing the manufacturer, part number and revision on industrial part labels, where look-alike characters (`B`/`8`, `O`/`0`) can make two catalog parts read the same. Built for #BuildHybridAI 2026. Licensed under the [Apache License 2.0](LICENSE).

**Live demo:** https://partwitness-dev.web.app (desktop Chrome recommended; see [The hosted demo](#the-hosted-demo) for what it writes and its limits).

This repository is the web application only (`web/`, with the Firebase configuration, rules and helper scripts it needs). An earlier Android on-device experiment was abandoned (it never returned a model response on a device) and is not part of this project.

## What it does

Industrial parts carry labels with a manufacturer, a part number and a revision, and worn or look-alike characters (`B`/`8`, `O`/`0`, `I`/`1`, `S`/`5`) can make two catalog parts read the same. PartWitness helps a technician record what a label says and helps a second person check it, without letting software silently pick one reading.

1. **Capture** (`/capture.html`): load a label (the Clear or Worn sample fixture, another sample, or your own PNG or JPEG). OCR runs in the browser and shows numbered words. The fields (manufacturer, part number, revision) come from those words, either through the on-device model or, without one, from the OCR text. The person can always correct the fields by hand.
2. **Catalog match:** the fields are compared with the catalog by character-skeleton keys. The page shows **UNIQUE** (exact single match), **AMBIGUOUS** (look-alike candidates, none pre-selected, the person chooses from the label) or **NEEDS_REVIEW** / no match.
3. **Observation:** the technician picks the item the label belongs to and presses **Confirm observation**. The observation is saved on the device first and synced to Firestore; it is immutable.
4. **Review** (`/review.html`): a *different* person, acting as reviewer, sees the item's observations (with the shared crop, if the technician ticked it), compares the evidence with the candidates and approves one. Approval is one revision-checked write that also records an immutable decision.
5. **Optional cloud second opinion:** after a local assessment exists, the person may ask a cloud model to read the same redacted words. The answer is shown beside the local one and never replaces, saves or approves anything.

## How the AI is used

| | Local OCR only | On-device Gemini Nano | Cloud second opinion (optional) |
|---|---|---|---|
| Where it runs | In the browser | In Chrome, on this device | Firebase AI Logic, Gemini Developer API |
| Needs | Nothing | Desktop Chrome with Gemini Nano | A connection, a configured model and App Check, and the person's explicit OK |
| Gets | The image and the OCR words, inside the page | A text prompt of numbered OCR tokens that pass the filtering below (built from a `PrivatePayload`); **no image** | The same kind of text prompt from a redacted `ShareablePayload`: no image, no serial-like token |
| Returns | Numbered words | Token indices only; code rebuilds the fields | Token indices only; code rebuilds the fields, validates them and shows them as a second opinion |

Behaviour follows what the browser reports (`LanguageModel.availability`), not screen size or user agent:

- **Nano available** (supported desktop Chrome): Prepare model, then Interpret tokens reads the label on the device.
- **Nano downloadable or downloading:** Prepare model stays available; Interpret tokens waits until a model is prepared. Meanwhile the form is pre-filled from the OCR text (labeled "Read from OCR text (no model)"), so the cloud second opinion does not wait for a download.
- **Nano unavailable** (no API, as on phones, or Chrome says unavailable): the page says so, hides the model steps, keeps OCR and manual correction, and offers the consented cloud second opinion.
- **Provenance is shown plainly:** "Read from OCR text (no model)" until the person types, then "Entered manually"; "Read on device" and "Read in cloud (redacted)" name the model route with its source. A model's original result is kept and shown separately from the person's edits.

### What each model actually receives

**Capture page (Interpret tokens, and the cloud second opinion).** Each call sends one text prompt: the capture lines from `contracts/prompt-v1.json`, the retry sentence only on a repair attempt, then a JSON array of `{index, text}` entries. No image bytes are sent. A `PrivatePayload` holds the image and the OCR tokens in the page (the image is for the local preview and the optional reviewer crop), but `generate()` in `web/model-registry.js` reads only its tokens. The on-device session is created for text input and output, and its reply is constrained to the `manufacturer` / `partNumber` / `revision` index schema.

**Which tokens become entries.** Two steps, applied to the on-device call as well as the cloud call:

1. *Privacy allowlist* (`buildShareableTokens` in `web/privacy/redact.js`). Merged tokens such as `P/N:VALUE` are first split. A token is withheld if it is serial-like (the value after an `S/N` or `SERIAL` label, or a `SYN` plus digits pattern) or not catalog-like. A token is kept if it is a field label (`P/N`, `REV`, `S/N`, `SERIAL`, with an optional `:` `=` `#` `.`), or its normalized text matches a catalog manufacturer, part number or revision by confusable-character skeleton or is within two edits of one. This is a pattern filter, so a serial number that does not look serial-like could still be kept.
2. *Prompt entries* (`preparePromptTokens` in `web/label-fields.js`). A token is selectable only if it passed step 1 and has OCR confidence of at least 60. A field label that passed step 1 but is below 60 is included as context only (a reply that selects it is rejected). Each entry carries only its original index and text. More than 80 entries means no model request is made ("Too many OCR tokens").

For the cloud call the redacted `ShareablePayload` is what the person previews, and the reviewer crop is never part of it.

**Runtime proof (`/proof.html`, `web/main.js`).** A separate page that checks the Chrome on-device runtime. It uses the local model only, creates the session with image input as well as text, and sends the `runtimeProof` prompt plus one fixed bundled image (`web/synthetic_part_label.png`, fictional values) with no response constraint. It never sends a user's label image or OCR text.

The model never decides anything: it returns numbered OCR token indices, code rebuilds the fields and matches them against the catalog, and a different person approves. Every call to Firebase AI Logic goes through one file, [`web/model-registry.js`](web/model-registry.js) (`getAI` with the Gemini Developer API backend, then `getGenerativeModel`; Firebase JS SDK 12.19.0), and no model instance is given tools. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Privacy

Two payload types decide where data may go. A `PrivatePayload` (the image and the OCR tokens) is accepted only by the on-device wrapper, and even there the model receives only the filtered text entries described above, never the image. A cloud request carries allowlisted text tokens only (a `ShareablePayload`: no serial-like token, no image), and only after the person previews exactly what would be shared and presses Send. The optional "Share crop with reviewers" image is separate: a redacted, size-capped crop stored for the human reviewer, never given to a model. Details: [docs/SECURITY-AND-PRIVACY.md](docs/SECURITY-AND-PRIVACY.md).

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

Copy `web/.env.example` to `web/.env.local` and fill in the Web app's `apiKey`, `projectId` and `appId`. Then run `.\start.ps1 -Real` (**this writes to that project**). To use the cloud second opinion, also set `VITE_CLOUD_MODEL` (the hosted demo uses `gemini-3.5-flash-lite`) and, for local development, an App Check debug token; a production build uses the reCAPTCHA Enterprise key in `VITE_RECAPTCHA_SITE_KEY` instead, and never a debug token. See [`web/README.md`](web/README.md). Never commit `.env.local`.

### The hosted demo

The web app is hosted on Firebase Hosting at https://partwitness-dev.web.app (a demo project on the free plan: anonymous sign-in only, Firebase App Check with reCAPTCHA Enterprise, Content-Security-Policy in report-only mode). The demo writes real documents: every visit creates an anonymous user and a member document, and a private window does not isolate them. The cloud second opinion uses `gemini-3.5-flash-lite` through Firebase AI Logic with the Gemini Developer API, which has a small free daily quota shared by all visitors (see Limitations). Add `?debug=1` to the capture page to see privacy-safe diagnostics (timings, HTTP status of the cloud call, whether an App Check header was sent, never a token, label text or image).

### Chrome's on-device model

Gemini Nano needs desktop Chrome with the Prompt API. The capture page asks Chrome for text input only (per `web/model-registry.js`); the separate runtime-proof page also asks for image input, which is what `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` enables. The capture page detects this by asking the browser (`LanguageModel.availability`), not by screen size or user agent, and handles each answer: checking, unavailable, downloadable, downloading and available. While the model is downloadable or downloading, the page also pre-fills the form from the OCR text, so the consent-based cloud second opinion does not wait for a download (Prepare model stays available; Interpret tokens waits for a prepared model). Where the model cannot exist (the API is missing, as on phones, or Chrome says unavailable) the page says so plainly, hides the Prepare and Interpret steps, keeps OCR running, pre-fills the form from the OCR text (labeled "Read from OCR text (no model)", and "Entered manually" only after you type), and offers the consent-based cloud second opinion. The capture page's **Check readiness** button re-checks.

### Emulator and seed commands (from `web/`)

```powershell
npm run emulators      # Auth + Firestore emulators (project demo-partwitness); needs Java
npm run seed           # seed the demo workspace into the running emulators
npm run dev:all        # the same as .\start.ps1: emulators, seed, web app
npm run dev:stop       # the same as .\stop.ps1
npm start              # web app only, http://localhost:5173
```

`npm run seed:project` and `npm run reset:demo` take `--project <id> --yes` (see the header of each script in `scripts/`); with those flags they write to a **real** project using Application Default Credentials, so do not run them against a project whose data you want to keep (the hosted demo's item 5 is already decided and must not be reseeded). `reset:demo` without them targets the emulator through `FIRESTORE_EMULATOR_HOST`.

### Deploy (Firebase Hosting)

```powershell
cd web
npm run build                                          # needs web/.env.local with the production values
cd ..
firebase deploy --only hosting --project <your-project-id>
```

Hosting serves `web/dist` and sets the security headers in `firebase.json` (the Content-Security-Policy is report-only for now). Firestore rules are deployed separately (`firebase deploy --only firestore:rules`) and were not redeployed by the latest release. The full pre-deploy and hosted-verification list, including the App Check, API-key and Authentication console settings, is in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Environment variables (names only, values go in the git-ignored `web/.env.local`; `web/.env.example` lists them): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_CLOUD_MODEL`, `VITE_RECAPTCHA_SITE_KEY` (production), `VITE_APPCHECK_DEBUG_TOKEN` (local development only, never in a production build).

## Check the repo

```powershell
cd web
npm test          # starts and stops its own Firestore emulator
npm run lint
npm run verify    # tests, build, and repository checks; prints PASS or FAIL per line
```

Last full run (2026-11-28, with the final code): `npm test` 1178 tests, 1177 passed, 0 failed, 1 skipped (a skip that was already there); lint clean; production build clean. Browser checks beyond the unit tests (the dropdown, the Nano states, the hosted flow) were run with scripts that are not part of `npm test`.

`npm run verify` also checks that there is no `innerHTML`, that `PREFER_*` and `getGenerativeModel` appear only in `web/model-registry.js`, that no keys or local paths are tracked, and that `firestore.rules` is unchanged.

## Evaluation and limitations

Measured on synthetic labels and a few real photos; results on real photos were mixed. The short version:

- Extraction from glare, tilt and background text is unreliable (three real phone photos: one timed out cold before a retry validated, one model reply was rejected so the form fell back to OCR text with misread fields and no match, one package label correctly gave no fields). The app falls back to manual correction, which stays available after every outcome. There is no barcode decoding.
- No run produced a false UNIQUE match, but that is an observation on 20 and 17 synthetic labels, not a guarantee.
- The first on-device read after page load can time out; the cloud second opinion makes one attempt of up to 30 seconds and shares a small free daily quota across visitors.
- An observation confirmed from an unedited OCR pre-fill is stored with engine `manual`, because the stored schema has no separate value.
- Chrome-first: Gemini Nano needs desktop Chrome; Firefox and Safari are untested.

Full numbers, methods and the complete list: [docs/EVALUATION.md](docs/EVALUATION.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design, invariants, stack, repository layout
- [docs/SECURITY-AND-PRIVACY.md](docs/SECURITY-AND-PRIVACY.md): data boundary, consent, App Check, keys, rules
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production build, Firebase console settings, hosted verification, rollback
- [docs/EVALUATION.md](docs/EVALUATION.md): measurements and limitations
- [web/README.md](web/README.md): web package setup and Chrome Gemini Nano notes
- [contracts/README.md](contracts/README.md): the shared prompt, confusable map and test vectors

## AI assistance and acknowledgments

This project was built with AI assistance (Claude Code was used for implementation and review) under the author's direction. It uses Tesseract.js (Apache-2.0) with its English data, the Firebase JS SDK, Vite and Tailwind CSS; the bundled web fonts are under their own open licenses (see `web/public/fonts/OFL-*.txt`).

## License

Apache License 2.0, see [`LICENSE`](LICENSE). Copyright 2026 Sujith S.
