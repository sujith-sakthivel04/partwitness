# ROBUST report

All image numbers below are on **synthetic** images (computer-made from two clean sample labels), not real phone photos. Nothing was run with real Gemini Nano, a real cloud model or the real project. `partwitness-dev` was not written to.

## Commits

| Commit | Item |
|---|---|
| (checkpoint) | Baseline, empty commit |
| `cab7185` | 1. Proposal reconciliation, and the same on the owner-run page |
| `6b2498a` | 2. Tilt search |
| `3188935` | 3. `scripts/stress-judge.mjs` and checklist rows H1 to H6 |
| `2582ded` | 4. Cloud second opinion audit, one fix, `CLOUD-CHECK-STEPS.md` |
| `5f2be2f` | 5. README numbers |
| (this report) | `ROBUST-REPORT.md` |

`npm run verify` before each commit: 7 of 7 checks; the last run was 924 passed, 0 failed (1 skipped).

## What the owner must do afterwards

**Re-run `scripts/measure-nano.html` in Chrome with Gemini Nano.** I cannot run real Nano. The README's Nano column (5, 9, 9 of 18, 9 of 20) was measured *before* item 1 and is now out of date; the README says so. The page now reconciles proposals the way the app does and marks fields taken from OCR as `(from OCR)`, with a summary line `Fields shown from OCR instead of the model: N.` The self-test (`node scripts/measure-nano-selftest.mjs`, stubbed model) passes, so the page runs to the end, but it says nothing about the model.

## 1. Proposal reconciliation

How it works today (read first): `renderInterpretation` took the model's indices, built values from them, matched them with `matchCatalog` and showed them. An empty or wrong manufacturer became NONE.

Now `web/reconcile.js` compares, per field, the model's proposal with the deterministic (no-model) reading of the same OCR words:

- empty model field, or a value that is not exactly the text of its own tokens: the OCR value is shown;
- manufacturer only: a model value that disagrees with the OCR one (neither begins with the other, so `ACME` and `ACME LABS` agree) is replaced by the OCR value;
- otherwise the model's value is kept. The part number and revision are **not** replaced when the model gave a different real token: only when empty.

The model's value stays on screen beside it; nothing is confirmed on its own (an item must still be chosen and Confirm pressed); the matcher is untouched. The model's text is never copied: its `value` must equal the joined text of its own tokens or it is treated as empty; a canary test shows a hostile proposal never reaches any field. Tests: 13 for `reconcileProposal` (every field and combination, the canary, odd inputs, no mutation), 3 on the capture page, 3 on the owner-run table, plus the existing ones.

**New or changed strings (all existing lines or elements):**

- Field list (`dd` under "Extracted fields"), only for a field taken from OCR: `<value> (from OCR; the model gave <the model's value or "nothing">)`.
- Status line, only when a field came from OCR: the existing `Proposal validated in N ms.` plus ` <Field labels, comma separated> from OCR.` (for example `Manufacturer from OCR.`).
- Owner-run table: a cell suffix ` (from OCR)`, one sentence added to the header line (`Fields are reconciled with the plain OCR reading as the app does; (from OCR) marks a field taken from it instead of the model.`), and the summary line `Fields shown from OCR instead of the model: N.`

Deviations and limits: the saved observation's `engine` is still `on_device` even when one field came from OCR (the data model has no per-field source); a field from OCR adds no token references; if the plain reading's first word is not a field prefix but is garbage, that garbage can replace a model manufacturer that disagrees with it.

## 2. Tilt search

Fixed angles 5, -5, 10, -10, 15, -15 degrees, smallest first, after local thresholding and Tesseract's own deskew. Each reads a turned copy of the OCR image (`web/image-rotate.js`, an `OffscreenCanvas`, white fill); boxes are mapped back to the kept image. Same single 20 s deadline (a pass starts only with 4 s left and is stopped 1 s before the end). A turned reading is kept if it ranks strictly higher, or if it has at least 4 more words, and the search stops at the first catalog match. Tests: 3 for the geometry, 6 for the search.

**Before and after, verbatim (3 passes):**

```
Stress set, 17 images
before (end of last pass)                          after
| manufacturer | 16/17 (94%) |                     | manufacturer | 17/17 (100%) | 17/17 (100%) |
| partNumber | 15/17 (88%) | 15/17 (88%) |          | partNumber | 17/17 (100%) | 17/17 (100%) |
| revision | 16/17 (94%) |                          | revision | 17/17 (100%) | 17/17 (100%) |
Matcher verdict vs expected: 15/17 agree.          Matcher verdict vs expected: 17/17 agree.
FALSE UNIQUE MATCHES: 0                            FALSE UNIQUE MATCHES: 0
OCR p50 716 ms, p95 2626 ms                        OCR p50 586 ms, p95 4473 ms

Baseline 20 fixtures
| 18/18, 17/18, 18/18 | 20/20, FALSE UNIQUE 0      | manufacturer 18/18, partNumber 17/18, revision 18/18
OCR p50 641 ms, p95 1935 ms                        Matcher verdict vs expected: 20/20 agree.
                                                   Reads where a fallback OCR pass was kept: 0.
                                                   FALSE UNIQUE MATCHES: 0
                                                   OCR p50 533 ms, p95 4404 ms
```

The pass kept was `rotate:5` for the 8 degree label (2557 ms for the whole read in the first run) and `rotate:15` for the 15 degree one (4879 ms). The baseline 20 are unchanged. The price is time: a label that matches nothing now gets up to nine reads (about 4.5 s), still inside 20 s. In a real browser the crop of the 15 degree label lines up with its words, apart from a part of one letter (`C`) clipped by a small box error. The search covers only 5, 10 and 15 degrees either way; 17 of 17 is not a claim about real photos.

## 3. `scripts/stress-judge.mjs`

Real headless Chrome over CDP, the emulators only (it refuses a `BASE_URL` that is not localhost and a missing or unseeded emulator, and never uses a project id other than `demo-partwitness`). Needs `.\start.ps1`. Run on 2026-11-26, all in one run:

```
PASS (a) 4 tabs on one profile save at once ... 4 new documents, 4 distinct ids, all 4 documents on the server after 57 s, every tab showed Synced after 57 to 62 s [67 s]
PASS (b) two profiles approve the same item at once ... 1 decision, revision 9 to 10, the other saw "Item changed to revision 10. Review again?" [12 s]
PASS (c) network dropped mid-save and restored ... row Synced, 1 new document (0 written during the drop) [6 s]
PASS (d) a revoked member's row ends Rejected and stays visible ... "Not synced: access removed. Kept on this device.", 0 documents written [2 s]
PASS (e) 3 captures with the share-crop box ticked ... crops 19523 B, 19580 B, 19523 B (all under 200,000), keys actorUid/jpeg/redacted only [9 s]
PASS (f) reload during a model read ... after the reload no control is disabled and a new label reads normally [6 s]
All scenarios passed.
```

Checklist section H (rows H1 to H6) has this evidence.

**A finding, not a failure: scenario (a) takes about a minute.** Four tabs saving at once leave exactly 4 documents, but they reach the server after about 57 s and every tab shows Synced only then. With 2 and 3 tabs (same script, `TABS=2` and `TABS=3`) it takes 3 s. I did not find the cause. A plausible one is Chrome's limit of 6 connections to one host over plain HTTP (the emulator): each tab holds several streams, and the fourth starves until one times out. That would not apply to a real project over HTTP/2, but I have not shown it. There is no data problem.

Deviations: scenario (b) creates its own observation to approve (so it can be run twice); (d) picks the identity this run's profile created, not "any non-seed member" (my first version revoked the wrong one and the row correctly synced); (f) uses a stubbed `LanguageModel` that takes 8 s, not real Nano. Scenarios change the emulators' data (restart `.\start.ps1 -Reset` for a clean run). I stopped at each first failure while building it, as the script does.

## 4. Cloud second opinion audit

Read: `model-registry.js`, `app-check.js`, `second-opinion.js` and the second-opinion code in `capture.js`. What the user sees for each failure mode:

| Failure mode | What the user sees | Stuck? Misleading? |
|---|---|---|
| App Check not configured, or the token rejected | The App Check rejection is refreshed once and retried once, then: `This device couldn't verify. Draft saved on this device.`, the manual form opens, and the draft is saved | Not stuck. It does not say the *second opinion* failed, and it replaces the model's assessment with the plain-OCR manual one. That is the designed behaviour from an earlier milestone and an existing test asserts it exactly, so I did **not** change it. Flagged for you. |
| Quota exhausted | `Second opinion failed. The local assessment is still available.` | Not stuck; generic, because `interpret()` does not expose the reason |
| Offline, no on-device model | **Was** a vague failure after a network error. **Now** `You are offline. The cloud second opinion needs a connection. The local assessment is still available.` and nothing is sent | Fixed (new string, test) |
| Offline, with Nano ready | The on-device model gives the second opinion, and the engine line says `Read on device (source: on_device)` | Honest |
| Timeout (8 s) | `Second opinion timed out. The local assessment is still available.` and a "Reset model session" control until the late call settles | Not stuck (tested) |
| Any other cloud error | `Second opinion failed. The local assessment is still available.` | Not stuck (tested) |
| `VITE_CLOUD_MODEL` not set | The same generic failure line (the SDK error text is not shown anywhere) | Not stuck; unhelpful. `CLOUD-CHECK-STEPS.md` names it as the first thing to check. I did not fix it: knowing it needs `model-registry.js` to expose the setting. |
| Firefox without Nano | The route is cloud-first and the manual path provides the local assessment, so it works if the cloud is configured | Not stuck |

There is no spinner element: the status line is the only progress indicator and every path above ends with a final sentence. Change made: the offline guard in `capture.js` only. `CLOUD-CHECK-STEPS.md` gives the owner steps (create and register a debug token in the console, put it and the model name in the ignored `web/.env.local`, run the Worn fixture, and what a correct result looks like). It uses placeholders only; no token or key was used or asked for.

## 5. Final

- `npm run verify`: 7 of 7, 924 passed, 0 failed.
- `scripts/measure.mjs`, 3 passes, both sets: above. The README's measured and stress sections have these numbers and say the stress set is synthetic.
- `scripts/checklist-cdp.mjs` on the emulator stack: B1, B4, C7, F6, F7 pass as before; B2 still partial (a true offline reload cannot load the page); G6 (a clean clone) passes all 7 checks with 923 tests.
- **`node scripts/reset-demo.js --project partwitness-dev --dry-run`:**

```
Project partwitness-dev: the demo workspace is already in its seeded state. Nothing to do.
```

I did not run it with `--yes` and did not push.

## Other deviations

1. The final measure runs rewrote the committed measurement files (`measure-results.json`, `stress-results.json`, `ocr-tokens.json`) with new timings; I restored them, so those files in the repository still hold older timings (their verdicts and false-UNIQUE counts match). The README has the new numbers.
2. `web/image-rotate.js` uses `OffscreenCanvas` (Chrome, Edge and Firefox support it); there is no fallback for a browser without it, and a failing pass is simply ignored.
3. The previous pass's `OWNER-TALLY.md` prefill idea (use the OCR manufacturer when the model's is empty or different) is now partly in the app through item 1, which you asked for here. The tally sheet is unchanged.
4. All my servers, emulators and scratch dev servers are stopped.
