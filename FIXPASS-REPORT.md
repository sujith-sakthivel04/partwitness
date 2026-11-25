# FIXPASS report

Commits, in order (baseline first, then one per item):

| Commit | Item |
|---|---|
| `e8589f2` | Baseline: the uncommitted theme edits in five web files, plus `.claude/` and `.agents/` added to `.gitignore` (both stay untracked) |
| `fdc1c79` | 1. Built apps load the worn fixture; regression test for root-absolute asset strings |
| `e8597e9` | 2. Start-up and background error handling, with tests |
| `eb21e62` | 3. OCR resolution set so Tesseract stops logging "Estimating resolution" |
| `5f9ae55` | 4. Root README rewritten for judges |
| `bcad458` | 5. `scripts/checklist-cdp.mjs`; checklist rows updated with evidence |

## Acceptance results (verbatim)

`npm run verify` before the last commit (with `PW_TEST_PORT=8090`, see deviation 1):

```
PASS npm test exits 0 (starts and stops its own emulator) — 773 passed, 0 failed
PASS npm run build exits 0 and dist/ has the review page — dist/review.html built
PASS no innerHTML anywhere in web/ — no matches
PASS PREFER_ and getGenerativeModel appear only in web/model-registry.js — only web/model-registry.js
PASS no key shapes, UUID shapes or local paths in tracked files — no matches
PASS no .env.local, google-services.json or debug logs are tracked — none tracked
PASS firestore.rules has no diff since M-E3 — unchanged since 28d684a
all 7 checks passed
```

Test count went from 761 (before the pass) to 773: 3 in `asset-urls.test.js`, 7 in `boot-errors.test.js`, 2 in `capture.test.js`. One test is still skipped (`real-model.test.js`, no saved real model replies).

### 1. Asset path
- `specimens.js:14` is now `new URL("./fixtures/worn.png", import.meta.url).href`. It works under plain `node --test` (a file URL) and Vite rewrites it to the hashed asset in a build. No import, no change to `landing.js`.
- The new test failed on the old code (it named `specimens.js: /fixtures/worn.png` and `assets/index-qJU5gUss.js: /fixtures/worn.png`) and passes now. The source scan checks every string against `public/`; the bundle scan checks `dist/` when it exists.
- `npm run build` and `npx vite preview` (port 4173), real Chrome pane: at first paint the hero, loupe and magnifier images all loaded (`/assets/worn-CpYjEoWZ.png`, 880 px wide, `complete`); after switching to specimen `0O` all three showed the drawn label; after switching back to `B8` all three loaded the worn image again. No request to `/fixtures/` was made by the built page.

### 2. Error handling
- New `web/boot-errors.js`: fixed sentences plus `bootFailure()` and `installRejectionBanner()`. Nothing in it reads an error message or a rejection reason, and nothing logs.
- `outbox/runtime-core.js` now marks the very same error object when storage cannot open (a `WeakSet`, `isStorageFailure()`), so the page can tell storage failures from others without parsing text. The existing test that the same error is rethrown still passes.
- `review-page.js`: a storage failure shows the original storage sentence with no retry. Any other start-up failure shows "The reviewer desk could not start. Your saved observations are untouched." with a Try again button. A failed `outbox.list()` shows "Could not read the saved list on this device." in an alert line above the desk. The global `unhandledrejection` handler shows its fixed sentence in the same line.
- `capture.js`: the late model-call rejection now ends in the existing `#error` line (same format as a failed action) and releases the stale lock. The global handler uses the same `#error` line.
- Tests: `boot-errors.test.js` runs the real `review-page.js` source against fakes (storage failure, generic failure with a working Try again button, failed `list()`, the global handler on the same banner) and the handler with a reason that throws if read. `capture.test.js` has the rejection-handler test (checks the reason is never read and nothing is logged) and the late-rejection test.

### 3. Console messages
- **"The service is unable to create new session."** comes from Chrome itself, not from this app or its dependencies (no match in the repo or `node_modules`). It is printed by every `LanguageModel.availability()` call in a Chrome without the on-device model; I confirmed it by calling it by hand three times in the page, which added three messages. The app calls it once at load (`capture.js:150`, via `check()`), and the answer is "unavailable", which the app handles. It does not appear on `/review.html`. It is harmless and page code cannot silence it. I left it.
- **"Estimating resolution as 474"** was printed by Tesseract's engine on every read. `ocr.js` now sets `user_defined_dpi` to 300, so Tesseract has a resolution and does not estimate one. Before and after, on both fixtures, the tokens, confidences and boxes were identical (compared programmatically in the browser). With the change, three further reads printed no new message. There is no automated test for it (it needs a browser).

### 4. README
Root `README.md` rewritten: problem, read/interpret/decide, where AI Logic is called, routing and privacy, the Android attempt, Apache-2.0, run steps (Windows with emulators, no emulator and no Firebase, real project, Chrome's on-device model), and "Measured results" with "pending 20-fixture run". No numbers invented.

### 5. Checklist rows (real Chrome over CDP, `scripts/checklist-cdp.mjs`)
| Row | Result | Evidence in the script's output |
|---|---|---|
| B1 | PASS | Real DevTools offline; "Saved on this device"; documents 1 / 1 / 2 (before / offline / after); Synced after going online; same page (no reload) |
| B4 | PASS | Two tabs, one identity, confirmed at once: 2 new documents, 2 distinct ids; both Synced |
| C7 | PASS | Banner "You are offline. Approving needs a connection."; Approve enabled 3 / 0 / again; no reload |
| F6 | PASS | All 17, 8 and 31 enabled, visible, focusable controls on `/capture.html`, `/review.html` and `/` reached by Tab with a visible focus style; Enter and Space activate buttons |
| F7 | PASS | Reduced motion: 0 running CSS animations and 0 animation frames in 2 s on all three pages (200 to 240 normally); 200% zoom: no overflow and nothing cut off |
| B2 | NOT RUN | A true offline reload cannot load the page (no service worker). Partial evidence recorded: backend blocked for real, reload, no "no membership" text, row kept, synced afterwards |
| G6 | NOT RUN | Partial: clean clone, `npm ci`, `npm run verify` all pass (772 passed, 0 failed). The README's `start.ps1` step was not run |
| A1, E2, F1, F3, F4, G4, G5, G7 | NOT RUN | Reasons are in the checklist: needs Nano, a person's eye, Firefox/Safari/Edge, or a hosted build, or only 2 fixtures exist |

## Deviations and why

1. **`npm run verify` was run with `PW_TEST_PORT=8090`.** Port 8080 was held by a Java process (PID 15792, a `demo-partwitness` Firestore emulator with no parent) that I believe was left behind by one of my own `npm run test:exec` runs in the audit step. The tool refused my request to stop it, so I used the runner's supported port option instead. It is still running and should be stopped by hand (`Stop-Process -Id 15792`). I did use its Firestore, together with an Auth emulator I started and then stopped, to run the B and C rows.
2. **The rows ran against the dev server in emulator mode, in a headless Chrome with `LanguageModel` deleted.** This Chrome reports the on-device model as downloadable, which would stop the manual path. Deleting it matches checklist row A2 (a Chrome without Nano). So these runs say nothing about the on-device model.
3. **B2 and G6 are NOT RUN, not PASS**, because what I could run is not what the Expected column says. I did not change the Expected column.
4. **F6 and F7 ran against the built app** (`vite preview`), the rest against the dev server. The first F6 run showed some controls missing from the page at 1.5 s after load; they were present by 6 s, so the script waits 6 s. I did not investigate why the controls appear late.
5. **Task item 3, "silence only if it can be done without logging OCR text":** the Tesseract message is silenced by a parameter, not by intercepting the console, so nothing new is logged or read.
6. **Part of the earlier real-mode smoke is still on `partwitness-dev`** (from the audit, not this pass): one observation and one decision on item-1, now at revision 8. `npm run reset:demo` would put it back.
7. **`review-page.js` has no element for a failure banner**, so the code adds one `<p class="error" role="alert">` before the desk, hidden until needed. It uses the existing `.error` class; no visible change when nothing fails.
8. **I did not touch `capture.js`'s own start-up `.catch`** (`capture.js:909`), which still shows the storage message for any start-up failure. Only `review-page.js` was in the task. The same `isStorageFailure()` check would fix it.
9. `package.json` for the root and `web/` is unchanged; no dependencies were added, and `firestore.rules` is unchanged.
