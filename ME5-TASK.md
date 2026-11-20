# M-E5: strict hardening for judge stress testing

Read CLAUDE.md first. Everything in it applies. This file only adds to it. Also read ME3-REPORT.md and ME4-REPORT.md so you do not redo what exists.
Web only. No `android/`. Spark plan: no Cloud Functions, no billing, no new dependencies without asking, no framework, no innerHTML. Do NOT change `firestore.rules` (stop and report if a test shows a real gap). Do NOT deploy anything and do NOT touch the real Firebase project (scripts that can touch it are only written and unit tested, never run against it).

## Goal and honest limits
Judges will try to break the app: bad labels, hostile text, flaky networks, lost tabs, two reviewers at once, abuse. The goal is that every fault is (a) handled without a crash, (b) visible to the user in plain words, (c) recoverable without losing saved data, and (d) covered by a test or a recorded manual run. Zero faults cannot be promised: Spark quotas, device hardware and browser support are outside our control. For those the app must fail clearly, and `JUDGE-STRESS-CHECKLIST.md` records the known limit.

## What already exists (do not redo, only extend)
- Rules: 72+ emulator tests (join, kill switch, approval, concurrency, lost ack, list queries for the desk).
- Sync worker: lost ack, leases, crash recovery, two workers racing, backoff with cap, revoked member, tampered row, quota (REJECTED with a message).
- approve(): deterministic commandId, receipts, revision conflicts, stale confirmation, quota message.
- Capture: model timeout falls back to manual entry (the fix is in M-E4), redaction allowlist, no crop to any model.
- Reviewer desk: listeners only for the selected item, offline banner, own-observation guard, error states with Retry.
- Known gap from M-E2: `outbox/runtime.js` wiring has no unit test and runs only in smoke tests.
- Known gap from M-E2: `npm test` exits 2 on Windows after passing and orphans a Java emulator.

## Priorities
Items 0 to 5 are mandatory, in order. Item 6 and 7 follow. One commit per item. Run `npm test` before each commit. Every bug a fuzz or stress test finds gets its own regression test and a line in the report (what broke, the input that broke it, the fix). A test that finds nothing is fine; do not weaken a test to make it pass.

## Item 0: baseline and a test runner that exits cleanly
- Commit this file as `chore: M-E5 baseline`.
- Replace the `test` script in `web/package.json` with `node ../scripts/test.mjs` (a Node script, no new dependencies). It starts `firebase emulators:start --only firestore --project demo-partwitness` as a child process, waits until port 8080 answers, runs `node --test` with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`, then stops the emulator and its Java child on every exit path (pass, fail, crash, Ctrl+C): `taskkill /PID <pid> /T /F` on Windows, killing the process group elsewhere. The exit code is the test result. If port 8080 is already taken, fail immediately with a clear message naming the port, never run against a foreign emulator by accident, and never leave a process behind.
- Keep the old command as `test:exec` for comparison. Verify on Windows: run `npm test` twice in a row, both exit 0, and `Get-Process java` shows nothing left afterwards. Add a small unit test for the script's pure parts (argument and port handling).

## Item 1: fuzz and property tests for the pure modules
Use `node:test` and a small seeded PRNG written in the test file (print the seed on failure so a failure can be replayed; no new dependencies). At least 2,000 cases per property, each module under a few seconds.
- `interpret` and the model-reply validators (M-A/M-B): non-JSON, wrong types, nested arrays, `null`, huge strings, negative, fractional, NaN, string-numbers, duplicates, out-of-range and unsafe integers, prototype keys (`__proto__`, `constructor`), arrays of 100,000 items. Property: never throws; either returns a valid proposal built only from real token indices, or a defined failure state that leads to manual entry.
- OCR token lists: 0, 1, 80, 81 and 10,000 tokens; tokens that are whitespace-only, 10,000 characters long, RTL, zero-width, combining marks, emoji, NUL, lone surrogates. Property: the cap message appears over the limit; nothing throws; fields are rebuilt only from token text.
- `normalize`, `skeleton`, `createCatalogMatcher`: arbitrary Unicode strings. Properties: never throws, deterministic, `skeleton` idempotent, a bucket with more than one row is never UNIQUE, UNIQUE only on an exact normalized match, an empty field never matches.
- `canonicalJson` and `payloadHash`: random nested objects with shuffled key order give equal hashes; floats, `-0`, `undefined`, functions, cycles and 2^53 integers are rejected with a clear error, never a wrong hash.
- `buildObservation`, `commandIdFor`, `buildReviewModel`, `candidatesFor`: random and partially missing inputs never throw an uncaught error and never mutate their input.
- Cloud second-opinion reply parsing: the same garbage list as the model replies.

## Item 2: input limits and visible failure for images and fields
First check what `capture.js` and `ocr.js` already do for each case, then add what is missing, each with a test and a user-visible message (role="status" or "alert"). Never freeze the page.
- Image file: wrong type (renamed `.txt`), 0 bytes, larger than 10 MB, corrupt PNG or JPEG, animated GIF renamed `.png`, and a huge-pixel image (for example 20,000 x 20,000, a decompression bomb). Check dimensions before decoding and downscale or refuse above a fixed limit.
- OCR watchdog: if OCR does not finish in a fixed time (suggest 20 s), terminate the worker, show "Reading took too long. Enter the fields manually.", and show the manual form. The page stays responsive and a second image can be loaded afterwards.
- A second image while the first is still being read: the old result never overwrites the new one (extend invariant 5 to OCR results if it does not already hold).
- Manual fields: set `maxlength` 60, 40 and 12 on the three inputs to match the rules, and show a clear message if pasted text is cut. A value over a limit must never reach the outbox, because the rules would reject it later as a confusing REJECTED row.
- Evidence crop: the rules cap the crop at 204,800 bytes. Make the client JPEG-encode with decreasing quality (and, if needed, smaller size) until it fits, and if it cannot, save without the crop and say so ("Saved without the crop: too large"). A crop must never turn a good observation into a REJECTED batch.

## Item 3: storage, clock and lifecycle faults
Add fault injection to the existing fakes (`fake-indexeddb` is already a dev dependency) and test:
- IndexedDB unavailable, blocked, or throwing on open: `startOutbox` must not break the page. Show "This browser cannot save on the device. You can still read labels, but observations cannot be saved." and keep Confirm disabled. Check `startOutbox()` in `runtime.js`: the `await createIdbBackend()` call must be inside error handling.
- `QuotaExceededError` or any error on `enqueue`: "Nothing was saved: ..." with the row not half written. Reload shows no ghost row.
- localStorage blocked everywhere it is used (member hint, manual draft): the app still works.
- Clock faults: a device clock set far in the future or past must not stall sync. If a row's `nextAttemptAt` is more than a few minutes beyond now, treat it as due now; leases from a clock that jumped are recovered. Test with an injected clock.
- Auth faults: the anonymous user is deleted or its token revoked while the page is open: the session falls to the signed-out state, queued rows stay on the device, nothing is lost, "Try the demo" works again and the old rows sync once membership exists for the new uid or are marked with a clear message (decide, state the decision in the report, test it).
- Tab lifecycle: closing a tab while a row is SYNCING, reload mid-save, two tabs saving at once (the cross-tab lock exists; add a test that exercises two real worker instances on one IndexedDB backend), an `online`/`offline` event storm (50 toggles in a second) causes no duplicate documents.
- Unit tests for `outbox/runtime.js` wiring with injected Firebase fakes, closing the known M-E2 gap: the listeners, the timer, the online trigger, and cleanup.

## Item 4: adversarial data on the reviewer desk
A hostile technician can write any string up to the rule limits. The desk is the place a human decides, so it must never mislead.
- Add `web/visible-text.js` with `visibleText(value)`: converts every control, format and bidirectional character (Unicode categories Cc, Cf, Zl, Zp, and unpaired surrogates, e.g. U+202E, U+200B, U+FEFF) into a visible marker such as `⟨U+202E⟩`, collapses nothing else, and caps display length. Use it for every observation field, item id, decision id and part text rendered on the review page and in the capture outbox list.
- Render observation and part text inside an element with `unicode-bidi: isolate` (CSS, no HTML strings) so one string cannot reorder its neighbors.
- Tests: strings such as `<img src=x onerror=alert(1)>`, `"><script>`, `javascript:`, RLO-spoofed part numbers, 60-character strings of combining marks, NUL, and 10,000-character values in documents the desk reads (malformed or hostile Firestore docs from a fake listener). Assertions: no element is created from data, no attribute is set from data, the visible text shows the markers, the page still renders every other card, and approving still sends the real part id, never display text.
- Approve button labels and the stale and error messages use `visibleText` for any data they quote.

## Item 5: privacy canary end to end
Add a test that runs the whole capture flow with fakes for both models and a recording fake for every network and SDK call. Put distinctive canary strings in the serial line, in a crop and in a free-text OCR token. Assert that the canaries never appear in any request body, log call, error message, `console` output, localStorage entry or exported JSON, except the redacted crop exactly where the design allows it (reviewer evidence, only when the user ticks the box). Include the paths: second opinion, offline save, export JSON, error toasts, debug copy buttons (debug off by default), and sync. This is the privacy claim judges can check, so make failures loud and specific.

## Item 6: reset-demo script and a one-command verification
- `scripts/reset-demo.js`: Admin SDK, requires `--project <id> --yes` (or the emulator variables). Restores the demo workspace to the seeded state: removes all decisions and every observation not authored by the seed author, restores each item to `{ revision: 7, state: 'OPEN', catalogVersion }` with no `partId` or `lastDecisionId`, recreates the seeded observation if missing, and never touches `config/demo`, `members`, or the catalog. It prints exactly what it will delete before doing it, deletes in bounded batches, is safe to run twice, and refuses when the project id looks wrong (empty, or `--yes` missing). Document in its header that a browser holding a queued row with a higher `baseRevision` will see "Not synced" with the existing message. Unit test its planning functions with fakes. Do not run it against a real project.
- `npm run verify` (a Node script in `scripts/`, no dependencies): runs the new `npm test`, `npm run build`, the grep checks from the acceptance list below, and prints one PASS or FAIL line per check and exits non-zero on any FAIL. A judge or reviewer must be able to run it cold.

## Item 7: run the stress checklist
`JUDGE-STRESS-CHECKLIST.md` (in the repo root next to this file) lists every scenario with an ID. Work through it:
- For every row that can be automated, make sure a test exists and put the test name in the Evidence column.
- For rows that need a real browser, run them in the browser pane where it can (say what it cannot do and why), mark the rest NOT RUN for the owner, never PASS.
- Fix every FAIL you find, with a regression test, and re-run the row. Rows you cannot fix are listed in the report with the user-visible behavior.
- Do not edit the Expected column to match a fault.

## Acceptance (paste results verbatim in ME5-REPORT.md)
1. `npm test` in `web/` exits 0 twice in a row on Windows, and no Java process remains afterwards. Report the totals and the number of new tests.
2. `npm run build` exits 0.
3. `git grep -n innerHTML -- web` is empty (lockfile excluded). `PREFER_` and `getGenerativeModel` appear only in `web/model-registry.js`. No key shapes, UUID shapes or local paths in the diff.
4. `npm run verify` prints only PASS lines.
5. `firestore.rules` has no diff since M-E3.
6. Every bug found has a regression test that fails on the old code; list them with the input that broke each.
7. The checklist table with a Status for every row (PASS, FAIL, NOT RUN) and evidence, and a short list of known limits with their user-visible behavior.

## Report
Write `ME5-REPORT.md` in the format of `ME4-REPORT.md`: commits, acceptance results, bugs found and fixed, what was verified in the emulator, in a browser, or only with fakes, every deviation with a reason, and the manual steps left for me. If something in this task conflicts with the code, make the most reasonable choice, note it, and keep going; stop and ask only for an irreversible decision.

## Out of scope
App Check, hosting, CSP headers, README and demo video (M-F), Android, any change to rules, new dependencies, running anything against the real project.
