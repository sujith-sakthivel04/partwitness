# PartWitness

**A part label is evidence. PartWitness reads it, shows its work, and makes a person sign off.**

Built for #BuildHybridAI 2026. Licensed under the [Apache License 2.0](LICENSE) (Copyright 2026 Sujith S).

**Live demo:** https://partwitness-dev.web.app (desktop Chrome recommended; see [The hosted demo](#the-hosted-demo) for what it writes and its limits).

## What it does

Industrial parts carry labels with a manufacturer, a part number and a revision, and worn or look-alike characters (`B`/`8`, `O`/`0`, `I`/`1`, `S`/`5`) can make two catalog parts read the same. PartWitness helps a technician record what a label says and helps a second person check it, without letting software silently pick one reading.

1. **Capture** (`/capture.html`): load a label (the Clear or Worn sample fixture, another sample, or your own PNG or JPEG). OCR runs in the browser and shows numbered words. The fields (manufacturer, part number, revision) come from those words, either through the on-device model or, without one, from the OCR text. The person can always correct the fields by hand.
2. **Catalog match:** the fields are compared with the catalog by character-skeleton keys. The page shows **UNIQUE** (exact single match), **AMBIGUOUS** (look-alike candidates, none pre-selected, the person chooses from the label) or **NEEDS_REVIEW** / no match.
3. **Observation:** the technician picks the item the label belongs to and presses **Confirm observation**. The observation is saved on the device first and synced to Firestore; it is immutable.
4. **Review** (`/review.html`): a *different* person, acting as reviewer, sees the item's observations (with the shared crop, if the technician ticked it), compares the evidence with the candidates and approves one. Approval is one revision-checked write that also records an immutable decision.
5. **Optional cloud second opinion:** after a local assessment exists, the person may ask a cloud model to read the same redacted words. The answer is shown beside the local one and never replaces, saves or approves anything.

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

Every call to Firebase AI Logic goes through one file, [`web/model-registry.js`](web/model-registry.js): `getAI(app, { backend: new GoogleAIBackend() })` then `getGenerativeModel(ai, options)` (Firebase JS SDK 12.19.0). It is the only file allowed to name `PREFER_*` inference modes or call `getGenerativeModel`; `npm run verify` fails if that appears anywhere else. No model instance is given tools.

## Hybrid routing and privacy

There are two kinds of payload, and the type decides where each may go (`web/router.js`, `web/privacy/`):

| Payload | Contains | May go to |
|---|---|---|
| `PrivatePayload` | The image and all OCR tokens, including serial numbers | Only the `ONLY_ON_DEVICE` model (Chrome's built-in Gemini Nano). If Nano is not ready, the route is manual entry. |
| `ShareablePayload` | Allowlisted tokens only (serial numbers removed), **no image** | `PREFER_ON_DEVICE` (hybrid) or `PREFER_IN_CLOUD`. A cloud call happens only after the user previews exactly what would be shared and confirms. |

**Cloud input versus reviewer evidence.** What a cloud model may receive is only the numbered, allowlisted text tokens, after the person previews them and presses Send; the image is never sent to a model. Separately, the technician may tick "Share crop with reviewers": that optional crop is redacted (only the allowed words stay visible), capped at 200 KB and stored in Firestore for the human reviewer. It is evidence for a person, not model input. OCR text and images are never logged. Without Nano, the app falls back to manual entry (pre-filled from OCR) and the optional confirmed cloud second opinion.

What it does not do: the web build reads labels by OCR only and has no barcode path. Photograph the label level; a strongly tilted label falls back to manual entry. The measured numbers below come from synthetic labels; the few real phone photos tried gave mixed results (see Limitations).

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

Copy `web/.env.example` to `web/.env.local` and fill in the Web app's `apiKey`, `projectId` and `appId`. Then run `.\start.ps1 -Real` (**this writes to that project**). To use the cloud second opinion, also set `VITE_CLOUD_MODEL` (the hosted demo uses `gemini-3.5-flash-lite`) and, for local development, an App Check debug token; a production build uses the reCAPTCHA Enterprise key in `VITE_RECAPTCHA_SITE_KEY` instead, and never a debug token. See [`web/README.md`](web/README.md). Never commit `.env.local`.

### The hosted demo

The web app is hosted on Firebase Hosting at https://partwitness-dev.web.app (a demo project on the free plan: anonymous sign-in only, Firebase App Check with reCAPTCHA Enterprise, Content-Security-Policy in report-only mode). The demo writes real documents: every visit creates an anonymous user and a member document, and a private window does not isolate them. The cloud second opinion uses `gemini-3.5-flash-lite` through Firebase AI Logic with the Gemini Developer API, which has a small free daily quota shared by all visitors (see Limitations). Add `?debug=1` to the capture page to see privacy-safe diagnostics (timings, HTTP status of the cloud call, whether an App Check header was sent, never a token, label text or image).

### Chrome's on-device model

Gemini Nano needs desktop Chrome with the Prompt API and image input enabled (`chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`). The capture page detects this by asking the browser (`LanguageModel.availability`), not by screen size or user agent, and handles each answer: checking, unavailable, downloadable, downloading and available. While the model is downloadable or downloading, the page also pre-fills the form from the OCR text, so the consent-based cloud second opinion does not wait for a download (Prepare model stays available; Interpret tokens waits for a prepared model). Where the model cannot exist (the API is missing, as on phones, or Chrome says unavailable) the page says so plainly, hides the Prepare and Interpret steps, keeps OCR running, pre-fills the form from the OCR text (labeled "Read from OCR text (no model)", and "Entered manually" only after you type), and offers the consent-based cloud second opinion. The capture page's **Check readiness** button re-checks.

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

Hosting serves `web/dist` and sets the security headers in `firebase.json` (the Content-Security-Policy is report-only for now). Firestore rules are deployed separately (`firebase deploy --only firestore:rules`) and were not redeployed by the latest release. The full pre-deploy and hosted-verification list, including the App Check, API-key and Authentication console settings, is in [`DEPLOY-CHECKLIST.md`](DEPLOY-CHECKLIST.md). Environment variables (names only, values go in the git-ignored `web/.env.local`; `web/.env.example` lists them): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_CLOUD_MODEL`, `VITE_RECAPTCHA_SITE_KEY` (production), `VITE_APPCHECK_DEBUG_TOKEN` (local development only, never in a production build).

## Check the repo

```powershell
cd web
npm test          # starts and stops its own Firestore emulator
npm run lint
npm run verify    # tests, build, and repository checks; prints PASS or FAIL per line
```

Last full run (2026-11-28, with the final code): `npm test` 1178 tests, 1177 passed, 0 failed, 1 skipped (a skip that was already there); lint clean; production build clean. Browser checks beyond the unit tests (the dropdown, the Nano states, the hosted flow) were run with scripts that are not part of `npm test`.

`npm run verify` also checks that there is no `innerHTML`, that `PREFER_*` and `getGenerativeModel` appear only in `web/model-registry.js`, that no keys or local paths are tracked, and that `firestore.rules` is unchanged.

## Measured results

Measured on 2026-11-25 with `node scripts/measure.mjs`: real Tesseract OCR and the real catalog matcher, in headless Chrome 158 on Windows 11 (12th Gen Intel Core i5-12500H), served by the Vite dev server (unminified code). It reads 20 **synthetic** labels from `web/test/fixtures/measure/` (`manifest.json` holds the true values and the expected verdict for each): 5 clear, 7 look-alike pairs (B/8, 5/S, 1/I, Z/2, G/6, 0/O, plus a clear "8"), 4 degraded (low contrast, tilted, scratched, blurred), 2 parts that are not in the catalog, and 2 unreadable. They are clean computer renders, so these numbers say nothing about how real, worn labels will do.

"No-model reading" below is what the capture page shows when there is no model: the first OCR token is the manufacturer, and the part number and revision follow their `P/N` and `REV` prefixes. The on-device model (Gemini Nano) needs Chrome with Nano, so its column comes from an owner run, described under the table.

| Measure (18 labels with a true value) | OCR and no-model reading | On-device model (Nano) |
|---|---|---|
| Manufacturer: true value present among OCR tokens | 18 of 18 | not measured |
| Part number: true value present among OCR tokens | 17 of 18 (one `I` read as `1`) | not measured |
| Revision: true value present among OCR tokens | 18 of 18 | not measured |
| Matcher verdict equals the expected verdict (all 20) | 20 of 20 | not measured |
| **False UNIQUE matches** (UNIQUE for a label that is not that exact catalog part) | **0** | 0 observed (every Nano run below) |
| OCR time per read (60 reads, a fresh worker each time) | p50 533 ms, p95 4404 ms (the p95 is the labels that match nothing, which now get up to nine reads; p50 has ranged from 389 to 641 ms between runs on this machine) | n/a |
| Tokens to verdict (normalize, read fields, match) | p50 0.004 ms, p95 0.008 ms | n/a |
| Model time per read | n/a | not measured (see below) |
| Valid model proposals (of 20 reads) | n/a | baseline run 8 of 20; label-context variant 12, 13 and 12 (37 of 60) |

Nano runs (2026-11-26 onward), Chrome 158, Gemini Nano via Firebase AI Logic `ONLY_ON_DEVICE`, the same 20 synthetic labels and OCR tokens, one warm-up read excluded:

- **Baseline run:** 8 of 20 reads gave a valid proposal; 12 gave none (10 `invalid-output`, where the model replied but the reply failed the app's own checks, and 2 `no-usable-tokens`, the unreadable labels, where no model request is made). 0 false UNIQUE matches.
- **Label-context variant, three runs:** 12, 13 and 12 valid proposals, 37 of 60 reads. 0 false UNIQUE matches observed.
- The model's output varies from run to run, so single runs should not be compared closely.
- **Timing:** model latency is **not measured** for these runs. Percentiles use nearest rank, so with 8 to 13 proposed reads a "p95" is effectively the slowest read; if latency is reported, report p50 and the maximum.
- **When these were measured:** before the manufacturer plausibility check (OCR fills or overrides the manufacturer only when its word is plausible as a maker). Model-only counts (valid proposals, false UNIQUE) are not affected by that check. Counts of correct fields after reconciliation with the plain OCR reading were **not re-measured**, so the table says "not measured" for them. Earlier Nano figures in this section came from a different run and are withdrawn; they are not repeated here.
- **What these are:** reconciled pipeline results on synthetic labels, not pure Nano accuracy and not real-world reliability. "0 false UNIQUE observed" is what happened in these runs, not a safety guarantee.

### Owner runs outside the 20 fixtures

- **Capture page tally** (local emulator, owner run, 2 synthetic fixtures, 5 runs each): Clear fixture 4 of 5 Nano proposals (run 1 was a cold-start timeout, counted as a failure); Worn fixture 5 of 5 proposals, always offering Rev B and Rev 8 with nothing pre-selected; 9 of 10 in all. In 6 of those 9 the manufacturer came from OCR. Per-run timings: not measured.
- **Offline:** one owner-performed run with Wi-Fi off, Clear fixture: validated in 1968 ms on device, manufacturer from OCR. The network state is owner-attested, not independently verified. One run is not a reliability measure.
- **Phone photos (3):** a level and a tilted photo of `clear.png` shown on a laptop, and one unrelated real package/barcode label (original results, kept as recorded). The level photo and the real label timed out with no catalog match; the tilted photo validated, but with wrong fields and no match. In those runs the maker field was wrongly set from background OCR words ("en", "a1", "$5"). The manufacturer rule was tightened afterwards (see Limitations) and covered by regression tests built from the recorded OCR words; **The three phone photos were rechecked in a browser after that fix (2026-11-28, owner-uploaded, one run each, local stack, Nano, no cloud request), with mixed results: the level photo timed out cold, then its built-in single retry validated ACME / PSU-0X4F-750 / C with a unique catalog match; the tilted photo's model reply was rejected by validation, so the form was seeded from OCR (maker ACME, but part number and revision were OCR misreads and there was no catalog match); the package label validated as an all-Unreadable abstention with nothing invented (the manual editor now stays available after such an outcome). No noise word was used as a maker in any of them. One run each: not an accuracy measure.** Extraction with glare and background text is unreliable, and the app falls back to manual entry. The web build has no barcode decoding.
- **Hosted end-to-end (2026-11-28, one run, a deliberate real-demo write):** the Nano-capable desktop path validated; one observation was saved on the demo's item 6 and reached Synced; "Open in Review" opened it (engine `on_device`, pending, not approvable by its own author); one seeded observation of another user on item 5 was approved by a reviewer (decision recorded). With the model API removed, the same page read the label by OCR, pre-filled the form, and offered the cloud action without sending anything until consent.
- **Cloud second opinion:** with the redacted payload only (token indices). Earlier, on the dev project, one run gave AMBIGUOUS with Rev B and Rev 8 (two `generateContent` calls, HTTP 200, validated). On the hosted site (2026-11-28, one Worn-fixture run each, with `?debug=1`): `gemini-3.8-flash` first returned HTTP 429 (its free daily limit of 20 requests was used up) and later no response within 30 s, and the page said so without calling the Nano fallback a second opinion; `gemini-3.5-flash-lite` returned a validated `in_cloud` answer twice (HTTP 200, 2.6 s and 2.5 s, the same verdict as the local assessment). The owner also confirmed the cloud second opinion works on a real phone. These are a few runs, not a reliability measure. The cloud answer never replaces or approves the saved observation.

The one part-number miss still gave the right verdict: the look-alike pair makes `VLV-1I20-9` and `VLV-1120-9` the same skeleton key, so the matcher called it AMBIGUOUS, as expected. Repeat the OCR run with `node scripts/measure.mjs` (it also writes `measure-results.json`). The model column comes from `node scripts/measure.mjs --nano-url`: open the printed address in Chrome with Gemini Nano, press Prepare model, then Run. The result is in the paragraph above.

### Stress set (synthetic)

A second set of 17 images in `web/test/fixtures/stress/` tries to look like the trouble a phone photo brings: the two sample labels shrunk to 320 and 480 px wide, saved as JPEG at quality 40 and 60, put in a 4000 x 3000 and a 4032 x 3024 frame on a noisy desk-coloured background (and a 3024 x 4032 portrait frame), stored with EXIF orientation 6 and 3, turned by 8 and 15 degrees, and lit with glare and with a dark-to-light gradient. `python tools/make_stress.py` builds them, `node scripts/measure.mjs --set stress` measures them. **They are synthetic: a script made them from clean renders. They are not real phone photos and do not replace testing with real ones.**

Measured on 2026-11-26 (3 passes, same machine and method as above). "Before" is the state at the end of the second hardening pass; "After" adds the tilt search:

| Measure (17 images) | Before | After |
|---|---|---|
| Part number: true value present among OCR tokens | 15 of 17 | 17 of 17 |
| Part number exact in the no-model reading | 15 of 17 | 17 of 17 |
| Manufacturer exact in the no-model reading | 16 of 17 | 17 of 17 |
| Revision exact in the no-model reading | 16 of 17 | 17 of 17 |
| Matcher verdict equals the expected verdict | 15 of 17 | 17 of 17 |
| **False UNIQUE matches** | **0** | **0** |
| OCR reads that hit the 20 s limit | 0 | 0 |
| OCR time per read, p50 / p95 | 716 / 2626 ms | 586 / 4473 ms |

What the fallback does: when the first OCR read finds no catalog match, the page reads again, one pass at a time, inside the same 20 s limit: local (Sauvola) thresholding (fixed the uneven-lighting label), Tesseract's own deskew (fixed two of the large photos), then a bounded search over fixed angles of 5, -5, 10, -10, 15 and -15 degrees on a turned copy of the image (fixed the labels turned by 8 and by 15 degrees, found at +5 and +15 degrees). A fallback reading is kept only if it ranks strictly higher (no match, then a close part, then a catalog match), or, for a turned copy, if it has at least 4 more words; the search stops at the first catalog match. The kept image, the preview and the evidence crop are never replaced: boxes found on a turned copy are mapped back to the kept image. The 20 baseline fixtures above did not change: 20 of 20 verdicts, 0 false UNIQUE, and no fallback reading was kept for any of them. The cost is time: a label that matches nothing (an unknown part, an unreadable one) now gets up to nine reads, so the 20-fixture OCR p95 is about 4.4 s, still inside the 20 s limit.

These 17 images are synthetic, made by a script from two clean renders. 17 of 17 says the fallback handles the specific tilts, glare, blur, size and noise I made, not that real phone photos will do as well; the angle search only covers 5, 10 and 15 degrees either way, and a real photo can be turned by anything and also be out of focus, curved or partly hidden.

Separately, the picture shared with the reviewer keeps pixels only inside the padded boxes of the words that are allowed to leave the device; everything else in the crop, including a serial number OCR never detected, is masked grey before the blur step. The owner judges the result by eye: `docs/screenshots/e2-shared-crop-v2.png` and `e2-serial-zoom-v2.png`.

[`JUDGE-STRESS-CHECKLIST.md`](JUDGE-STRESS-CHECKLIST.md) lists the stress scenarios with what passed, its evidence, and what has not been run.

## Limitations

- **Cold-start timeouts:** the first Nano read after the page loads can exceed the 6 second model deadline and time out (one of five Clear runs did). A timed-out read falls back to manual entry.
- **Photos are unreliable:** in the three phone photos tried, extraction with glare and background text failed or gave wrong fields, and the app fell back to manual entry. There is no barcode decoding on the web build. Real, worn labels and real phone photos are not measured.
- **The manufacturer is not guessed:** the first OCR word is not taken as the maker. A maker from plain OCR must be a catalog manufacturer (exactly, or within one edit for words of 4 or more letters), found on the line directly above the first P/N or REV field (then the line above that); a catalog-supported maker chosen by the model is never replaced, and a maker that is not in the catalog is left empty for a person to type. Index validation, serial exclusion and ambiguity handling are unchanged.
- **Zero false UNIQUE is an observation, not a guarantee:** no run produced a false unique match, but the runs are on 20 and 17 synthetic labels. A person still confirms every observation, and a reviewer approves it.
- **Chrome first:** the on-device model needs desktop Chrome with Gemini Nano; phones do not expose it (the owner's phone: Prepare and Interpret unavailable by design, while OCR, manual editing and the cloud second opinion work). Firefox and Safari are untested.
- **Cloud quota and one-attempt policy:** the cloud second opinion makes one request of up to 30 seconds and does not retry on its own. The project is on a free tier (`gemini-3.5-flash-lite`: 500 requests a day and 15 a minute, shared by all visitors; whether failed attempts also count was not verified). When the limit is reached the page says so and does not invite an immediate retry; Google documents that daily request quotas reset at midnight Pacific time, and the page does not state a reset time itself.
- **Stored provenance of OCR-seeded entries:** when a person confirms a form that was pre-filled from OCR and not edited, the observation is still stored with engine `manual`, because the stored schema (and `firestore.rules`) has no separate value. The page labels it correctly on screen, but a reviewer cannot tell it from typed text in the stored record. Not fixed here (it needs a schema and rules change).
- **App Check:** automation browsers can fail the reCAPTCHA exchange (seen as an HTTP 403 and a one-day throttle); a visitor in that state cannot get a cloud second opinion but can still read, edit and save. Firestore and Authentication are in App Check monitoring, not enforcement. The browser API key is restricted to six APIs and to the hosted origins plus `http://localhost:5173` (remove the localhost entry when local testing ends).
- **Numbers are synthetic:** every measured number in this README is on computer-made labels, and the model's output varies from run to run.


## Layout

- `web/`: the product (Vite, vanilla JS, Firebase JS SDK)
- `contracts/`: the confusable-character map, the prompt and shared test vectors
- `firestore.rules`: who may write what
- `scripts/`: seed, reset and test runners
- `android/`: the unverified Android proof described above (not part of the deployed web app)
- `DEPLOY-CHECKLIST.md`: hosted deployment steps and what was verified; the other `*-REPORT.md` / `*-REVIEW.md` files are milestone records

## License

Apache License 2.0, see [`LICENSE`](LICENSE). Copyright 2026 Sujith S.
