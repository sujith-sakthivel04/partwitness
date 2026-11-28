# Evaluation and limitations

What was measured, how, and what it does and does not show. The measurements are on **synthetic** labels and a few real photos; results on real, worn labels were mixed and are reported as they were. Nothing here is a general accuracy claim, and model output varies from run to run.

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

### Runs outside the 20 fixtures (run by the project owner)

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

A longer internal stress checklist was used while developing; `scripts/checklist-cdp.mjs` and `scripts/stress-judge.mjs` run some of its scenarios in real Chrome. The checklist itself is not published.

## Limitations

- **Cold-start timeouts:** the first Nano read after the page loads can exceed the 6 second model deadline and time out (one of five Clear runs did). A timed-out read falls back to manual entry.
- **Photos are unreliable:** in the three phone photos tried, extraction with glare and background text failed or gave wrong fields, and the app fell back to manual entry. There is no barcode decoding on the web build. Real, worn labels and real phone photos are not measured.
- **The manufacturer is not guessed:** the first OCR word is not taken as the maker. A maker from plain OCR must be a catalog manufacturer (exactly, or within one edit for words of 4 or more letters), found on the line directly above the first P/N or REV field (then the line above that); a catalog-supported maker chosen by the model is never replaced, and a maker that is not in the catalog is left empty for a person to type. Index validation, serial exclusion and ambiguity handling are unchanged.
- **Zero false UNIQUE is an observation, not a guarantee:** no run produced a false unique match, but the runs are on 20 and 17 synthetic labels. A person still confirms every observation, and a reviewer approves it.
- **Chrome first:** the on-device model needs desktop Chrome with Gemini Nano; phones do not expose it (the owner's phone: Prepare and Interpret unavailable by design, while OCR, manual editing and the cloud second opinion work). Firefox and Safari are untested.
- **Cloud quota and one-attempt policy:** the cloud second opinion makes one request of up to 30 seconds and does not retry on its own. The project is on a free tier (`gemini-3.5-flash-lite`: 500 requests a day and 15 a minute, shared by all visitors; whether failed attempts also count was not verified). When the limit is reached the page says so and does not invite an immediate retry; Google documents that daily request quotas reset at midnight Pacific time, and the page does not state a reset time itself.
- **Stored provenance of OCR-seeded entries:** when a person confirms a form that was pre-filled from OCR and not edited, the observation is still stored with engine `manual`, because the stored schema (and `firestore.rules`) has no separate value. The page labels it correctly on screen, but a reviewer cannot tell it from typed text in the stored record. Not fixed here (it needs a schema and rules change).
- **App Check:** automation browsers can fail the reCAPTCHA exchange (seen as an HTTP 403 and a one-day throttle); a visitor in that state cannot get a cloud second opinion but can still read, edit and save. Firestore and Authentication are in App Check monitoring, not enforcement. The browser API key is restricted to six APIs and to the hosted origins plus `http://localhost:5173` (remove the localhost entry when local testing ends).
- **Numbers are synthetic:** every measured number in this document is on computer-made labels, and the model's output varies from run to run.
