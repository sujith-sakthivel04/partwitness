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

What it does not do: the web build reads labels by OCR only and has no barcode path. Photograph the label level; a strongly tilted label falls back to manual entry. Every number in this README was measured on synthetic labels, not on real phone photos.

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
- **Phone photos (3):** a level and a tilted photo of `clear.png` shown on a laptop, and one unrelated real package/barcode label. The level photo and the real label timed out with no catalog match; the tilted photo validated, but with wrong fields and no match. Extraction with glare and background text is unreliable, and the app falls back to manual entry. The web build has no barcode decoding.
- **Cloud second opinion:** verified once against the dev project with the redacted payload (token indices only). The verdict was AMBIGUOUS with Rev B and Rev 8; two `generateContent` calls returned HTTP 200 and the app's validation accepted the final one. This is one run, not a reliability measure, and App Check enforcement was not verified.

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
- **The manufacturer is not guessed:** reconciliation with the plain OCR reading and the manual-form prefill accept the first OCR word as a manufacturer only when it is plausible (a catalog maker, exactly or within a small edit distance, or a clear letters-only word of at least 3 letters). Otherwise the field stays empty for manual entry, so a person has to type it.
- **Zero false UNIQUE is an observation, not a guarantee:** no run produced a false unique match, but the runs are on 20 and 17 synthetic labels. A person still confirms every observation, and a reviewer approves it.
- **Chrome first:** the on-device model needs desktop Chrome with Gemini Nano. Firefox and real phone browsers are untested.
- **Numbers are synthetic:** every measured number in this README is on computer-made labels, and the model's output varies from run to run.


## Layout

- `web/`: the product (Vite, vanilla JS, Firebase JS SDK)
- `contracts/`: the confusable-character map, the prompt and shared test vectors
- `firestore.rules`: who may write what
- `scripts/`: seed, reset and test runners
- `android/`: the unverified Android proof described above
