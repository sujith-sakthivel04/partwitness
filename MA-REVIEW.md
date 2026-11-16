# M-A review (`git diff 7965b60..HEAD`)

Read-only pass. I ran the tests, build and audit, and I re-ran OCR on both fixtures in the in-app browser. I did not edit any source file.

**Assumptions to check.** I did not have the M-A brief itself. I used the six items listed in `MA-REPORT.md` (catalog match, timeout/retry/stale lock, proposal validation, prompt cap/confidence, debug raw copy, hygiene). They overlap with the M-A items in `REVIEW.md` (BL1, BL2, H2, H3, L1, H4, M1).
**History note.** `7965b60` is a separate root commit, not an ancestor of HEAD (`git log --format='%h %p'` shows HEAD's root is `05f474c`). So I compared trees, which is what `git diff 7965b60..HEAD` does. The commit hashes in `MA-REPORT.md` (`7cf04c9`, `dc1c509`, `521915f`, `9fb3bb9`, `b478058`) do not exist in this history; the real ones are `6a46793`, `171dfad`, `514f2f6`, `d8afd70`, `b2f7c22`.

## 1. Result per item

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Exact vs confusable catalog match (BL2) | **DONE** | `catalog.js:37-47`: a skeleton hit becomes `UNIQUE` only when every normalized field equals the catalog row (`:43`); otherwise `NEEDS_REVIEW` with the read and the catalog row (`:46`). Buckets with more than one row stay `AMBIGUOUS` (`:41`). Verified with `PSU-OX4F-750`/`C`, which returns `NEEDS_REVIEW`. Tests: `label-flow.test.js:97-124`. |
| 2 | Timeout, retry, stale-call lock (BL1, H2) | **DONE for timeout, retry and lock. Manual entry still missing.** | 6 s budget covers both attempts and the backoff (`resilience.js:59`, `:54`); one retry on invalid output or an SDK throw, same instance (`:50-56`); a stale reply is dropped (`:34`); the stale call keeps Interpret and Prepare disabled (`capture.js:30`, `:32`, `:251-259`). "Manual entry" is only a status string (`capture.js:230`, `:234`, `:252`), not editable fields pre-filled from OCR as `REVIEW.md` H2 asked. `MA-REPORT.md` says this is a scope decision. |
| 3 | Proposal validation (H3, L1) | **PARTIAL** | Done: consecutive indices (`label-fields.js:58`), same OCR line (`:37-41`, `:67`), prefix tokens (`:63`), `-0` (`:56`), allowed-index set (`:57`). Not done: the serial guard is positional only, so three verified bypasses exist (N1), and the serial field can never be filled (N2). |
| 4 | Confidence filter and prompt cap (M1) | **DONE** | `label-fields.js:17-22` keeps `confidence >= 60`, keeps original indices, returns `null` above 80 entries; `ocr.js:18-20` now returns `confidence` and `lineIndex`; `capture.js:228-236` handles both failure cases. Checked on real OCR: every fixture token has confidence 79 to 96, so all 7 tokens are kept (the worn `B` is 92). |
| 5 | Debug-only raw copy | **DONE** | Gated by `?debug=1` (`capture.js:12-13`), stored only in debug (`:246`), copy button at `:207-215`, hidden by default (`capture.html` `#copy-output`). `console.error` calls were removed from `capture.js` and `main.js:55`. The raw reply is still shown in `#proposal` for everyone (`capture.js:249`), as before; it contains index JSON only. |
| 6 | Vite pin, Kotlin hygiene, licence, copy | **DONE, with two caveats** | `package.json:18` pins `vite` 8.3.8; the lockfile and installed copy agree. `android/.gitignore` adds `.kotlin/`; the stray log is gone from the tree. `LICENSE` is the Apache-2.0 text with `Copyright 2026 Sujith S` on line 1. No "Gemini" strings remain in `web/capture.*` (grep). Caveats: the deleted `.kotlin` log (local paths) is still in history in the snapshot commits, and `npm audit` still reports 4 high (the `@grpc/grpc-js` to `firebase` chain). |

## 2. After a timeout, can Interpret be re-enabled while the stale call is pending?

**No path does, by the code. I traced it; I did not run the real UI against a hanging model.**

- `modelBusy` is set to `true` in the timeout branch (`capture.js:254`) before `perform` runs its `finally`, so the first `updateButtons()` (`:52`) already disables Interpret.
- Every call that recomputes button state goes through `updateButtons` (`:28-35`), and `modelBusy` is in the Interpret and Prepare conditions (`:30`, `:32`). The only clear is `settled.then` (`:255-258`), which runs when the SDK promise settles.
- Load, fixture, file and Check all use `perform`, which calls the same `updateButtons`. A disabled button does not dispatch clicks, so there is no other entry point.
- If the timeout fires while no SDK call is pending (during the 500 ms backoff), `active` is `undefined` (`resilience.js:41`, `:65`), `settled` is `undefined`, and Interpret re-enables immediately. That is correct, because nothing is pending.
- **Gaps:** (a) the Interpret handler and `perform` do not check `modelBusy` themselves (`capture.js:37-38`, `:226`). The lock is only the `disabled` attribute, so a future second caller would bypass it. (b) The lock is not covered by a test that touches `capture.js` (see section 4).

## 3. New bugs and risks

| ID | Sev | Where | Problem | Failure scenario |
|---|---|---|---|---|
| N1 | **Medium** | `label-fields.js:64-66` | The serial guard checks only whether the **previous token** is an `S/N`-style prefix. Verified bypasses: (1) one merged token `S/N:SYN4471920` is accepted as `partNumber`; (2) a `SERIAL` / `SERIAL NO` word before the serial; (3) a bare serial-looking token with no prefix. | OCR merges `S/N:SYN4471920`; the model picks it for `partNumber`; the serial appears in a field that the spec p.7 treats as shareable. The commit message claims "serial token cannot be selected" but only the split-token case is covered. |
| N2 | Medium | `label-fields.js:64-66`, test `label-flow.test.js:33-36`, schema `:9-15` | `serialNumber` can **never** be populated: selecting the token after `S/N` throws for every field, including `serialNumber`. The schema and prompt still require the key. | The UI shows "Unreadable" for the serial on every label with no explanation. A product decision, but it is silent and contradicts the schema and the original test (which had `serialNumber:[6]`). |
| N3 | Medium | `capture.js:253-258` | `modelBusy` clears only when the stale call settles. A call that never settles leaves Interpret and Prepare disabled until reload. The only hint is "Model busy" (`capture.html`). | A truly hung Nano call: load/clear still work, but the demo cannot interpret again without a reload. Probably the intended trade-off, but not a recovery path. |
| N4 | Low | `resilience.js:64`, `capture.js:245-250` | The timeout result carries `raw` and `source` from an **earlier** attempt. | Attempt 1 invalid, attempt 2 hangs: the proposal panel shows attempt 1's invalid reply and its source while the status says "timed out". |
| N5 | Low | `resilience.js:38`, `:61` | Timeouts are detected by `error.name === "TimeoutError"`. An SDK or DOM error with that name is treated as our deadline (`settled` is then `undefined`). | A real SDK `TimeoutError` skips the retry and reports "Model timed out". Harmless but imprecise. |
| N6 | Low | `catalog.js:46` | `NEEDS_REVIEW` has no `candidates` property; the other kinds do. Tests pin the shape with `deepEqual`. | A future consumer that reads `result.candidates.length` throws on this kind. |
| N7 | Low | `catalog.js:14` | Whitespace is stripped before the exact comparison, so `PSU -0X4F-750` is `UNIQUE` (verified). | Probably acceptable, but it means "exact" is "exact after case and whitespace". |
| N8 | Low | `MA-REPORT.md` | The report's commit table lists hashes that do not exist, and its smoke test used a simulated model. | The acceptance record cannot be traced to real commits. |

## 4. Tests that pass only because the mock is too friendly

- **`resilience.test.js:42-68`**: the "stale lock" is a local `let busy` variable in the test, not `modelBusy`/`updateButtons` in `capture.js`. It proves `result.settled` stays pending, **not** that Interpret stays disabled. The headline guarantee from your question is untested.
- **`resilience.test.js:32`**: `validate: JSON.parse` and `request: repair => repair` replace the real `validateProposal` and prompt builder, so retry tests never hit the real validator or an `allowedIndices` rejection.
- **`resilience.test.js:31`**: replies are plain objects whose `text()` always succeeds. There is no case where `response.text()` throws, a blocked or empty reply, or a stale call that **rejects** after the timeout.
- **`resilience.test.js:42-68`**: the hung call never settles until the test releases it, so a timeout during the 500 ms backoff, and a timeout in attempt 2 after attempt 1 returned invalid, are only partly covered (`:116-127` covers the second).
- **`label-flow.test.js:8-11`**: the main token fixture has no `bbox`, `confidence` or `lineIndex`, so `onSameLine` returns `true` (`label-fields.js:38`, fail-open) and the line rule only runs in the one dedicated test (`:38-45`). The serial test (`:33-36`) uses a clean split `S/N:` token, the only case the guard handles.
- **`MA-REPORT.md` smoke test**: real OCR with a **simulated** on-device model, so no real Nano reply has exercised the validator, the retry, or `responseConstraint`.

## 5. Can a `PREFER_*` model now receive image bytes?

- **No `PREFER_*` or `ONLY_IN_CLOUD` mode exists anywhere in `web/` or `android/`.** The only modes are `ONLY_ON_DEVICE` at `local-model.js:17`, `main.js:94` and `OnDeviceProof.kt:60` (plus a comment at `:116`).
- Image bytes are built at `capture.js:238` (`inlineImage`) and passed only to the model made by `createLocalModel` (`capture.js:217`).
- **New surface:** `interpret(model, ...)` (`resilience.js:20`) takes any object with `generateContent`, and `request` can return image parts. Nothing there stops a future `PREFER_*` instance from being passed in. This is `REVIEW.md` H1 (no payload types, no router, no test); M-A did not change it, but `interpret` is now the obvious place to bypass the boundary.
- The model prompt still includes the serial token text (`label-fields.js:33`, `entries` includes index 6). That is correct for an `ONLY_ON_DEVICE` instance, and it is the data a `PREFER_*` instance must never see.

## 6. Commands run

```
npm test           tests 21  pass 21  fail 0  cancelled 0
npm run build      built in 129ms, exit 0
npm audit          4 high severity vulnerabilities (@grpc/grpc-js chain via @firebase/firestore, firebase)
```

OCR on both fixtures (real, in-app browser): `ACME@96, P/N:@92, PSU-0X4F-750@90, REV:@92, B@92 (worn) or C@91 (clear), S/N:@79, SYN4471920@86`. All 7 tokens are above the 60 threshold.

## 7. Could not verify

- Real on-device model behaviour: the in-app Chrome reports the model as unavailable, and `test/fixtures/real-model/` contains only a README, so no real reply has been captured.
- The stale-lock behaviour in the real page against a hanging model (traced in code only).
- Whether the history rewrite (separate root commits `7965b60` and `05f474c`) matters to you.
