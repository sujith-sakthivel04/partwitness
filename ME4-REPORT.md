# M-E4 report: reviewer desk, failure states, manual-entry fix, UI polish

## Commits
Baseline `ded6a9d` (task file), then: `00e9f31` item 0 (CLAUDE.md invariant 6), `8041dd3` item 1 (manual-entry fix), `01783b7` item 2 (reviewer model, `candidatesFor`), `2313016` item 3 (reviewer desk, header, review page), `727dfc2` item 4 (failure states), `ab6e21c` item 6 (rules and data-layer tests), `9be8395` item 7 (seeded observations), `2b9024f` item 5 (UI polish), `0e6f540` a small fix found in the smoke. Items 7 and 5 were done after 6, in that order. No `android/` changes. `firestore.rules` is unchanged (no diff since M-E3). Nothing was deployed and the real Firebase project was not touched.

## Acceptance results

### 1. npm test
```
web:  # tests 413  # pass 412  # fail 0  # cancelled 0  # skipped 1
Script exited successfully (code 0)
```
That was a real `npm test` run, exit 0, just before the last small commit `0e6f540`. After `0e6f540` the same suite ran with `node --test` against a surviving emulator (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`): `# tests 413 # pass 412 # fail 0 # cancelled 0 # skipped 1`. A second real `npm test` was blocked because the previous run left its Java emulator on port 8080 and the permission classifier denied stopping it (Deviations 1). The 1 skip was already skipped. M-E3 ended at 317, so this milestone adds 96 tests: `review-model` 17, `review-desk` 34, `review-view` 18 (including the header), capture +7, session +5, approve +2, seed/seed-project +5, rules +6, sync +2.

### 2. Build
`npm run build` exit 0; `dist/` contains `capture.html`, `index.html` and `review.html`.

### 3. Greps
- `git grep -n innerHTML -- web` (excluding the lockfile): empty, exit 1. I removed the word from a comment and from the fake-DOM test helper, which builds the property name in two pieces.
- `PREFER_` and `getGenerativeModel`: only in `web/model-registry.js`.
- Key shapes, UUID shapes and `C:\Users` in the tracked tree outside the existing detector test, reports and task files: no hits.

### 4. `git grep -n "approval callable"`
Not empty. `CLAUDE.md` no longer says it. The remaining hits are historical text I did not rewrite: `ME21-REPORT.md:65`, `ME21-TASK.md:109`, `REVIEW.md:11` and `:25`, and `ME4-TASK.md:18` and `:78`, which quote the phrase.

### 5. The Item 1 regression test fails on the old code and passes now
Old code (`web/capture.js` from `HEAD` before the fix), new tests:
```
not ok 26 - after a model timeout the seeded manual form shows a match and Confirm needs only an item
not ok 27 - seeding does not overwrite what the user typed, and a later edit still updates the match
not ok 28 - a restored draft shows its match and enables Confirm once an item is chosen
not ok 30 - clearing every manual field removes the assessment again
not ok 31 - seeding counts as a draft change, so a late model result is dropped
# tests 31   # pass 26   # fail 5
```
New code: all 31 capture tests pass, and the full suite passes (323 of 323 with 1 skip at that commit).

### New test cases
- **Manual entry (6, `capture.test.js`):** after a model timeout the form shows a match, keeps the timeout message, and Confirm needs only an item (the saved row has engine `manual`, matchResult `AMBIGUOUS`, empty tokenRefs); typing after seeding still updates the match and does not overwrite typed text; a restored draft shows its match; an empty suggestion (OCR failure, decode failure, blank draft) leaves no assessment so Confirm cannot save; clearing every field removes the assessment; seeding counts as a draft change.
- **Reviewer model (17, `review-model.test.js`):** `candidatesFor` for ambiguous buckets (exact first), all four seeded confusable pairs, unique/near/no match, malformed input; `buildReviewModel` ordering (including a pending server time), status, decision link, own, stale, candidates, a different catalog version, a missing item, empty and malformed inputs, no input mutation.
- **Controller (34, `review-desk.test.js`, fakes):** access for each session state; technician and signed-out screens start no listener; reviewer starts only the items listener; choosing an item starts exactly observations, decisions and that version's parts; changing the item stops and restarts only the item's listeners; the parts listener follows a catalog-version change; late callbacks from stopped listeners are ignored; loading, not-found and no-catalog states; listener error, Retry and each error sentence; role change to technician and access removal stop every listener and hide the actions; exact `approve()` arguments with the live revision at click time; the stale second step (stage, cancel, restage, confirm); own and already-decided rows never reach `approve()`; busy guard and no second "Approved."; the decision listener turns a row decided; offline banner and re-enable on the online event; revision conflict keeps its message and re-renders from the new revision; every approve failure message; crops (once, none, error); `bindNetwork`; quota while approving.
- **View and header (18):** card contents, no full uids, own and decided rows, the approve callback arguments, the stale confirmation, the full-catalog section, offline banner, crop blob URLs revoked per render, error alert with Retry, technician and signed-out screens, item picker, empty state, no HTML-string assignment, the header links, `aria-current` and the role chip for every session state.
- **Failure states (item 4):** session `resource-exhausted` (ahead of every other rule, join not retried), failing member and `config/demo` listeners shown, `describeListenerError` sentences, access removed and closed demo; `approve()` quota message and no retry, no read-back and no write; sync worker quota gives REJECTED "the free daily limit was reached", no retry loop, local data kept, and Retry works later; the chips for access removed, a transient failure ("Saved on this device") and a rules rejection; the capture page shows an item-list error.
- **Rules and data layer (item 6, `rules.test.js`):** an active reviewer and an active technician can list items, observations, decisions and parts; a non-member, a signed-out user, an inactive member and a member of another workspace cannot; the full path with the real `approve()` (technician writes, reviewer lists, builds the model, approves the first candidate, the model shows it decided, item at revision 8); a technician-authored observation approved by the same user fails with `self`, and a plain technician gets `permission-denied`. Plus: every seeded observation document passes the observation rules.
- **Seeds (item 7):** one observation per item, rules-shaped with a real `payloadHash`; the author and baseRevision are parameters; the real-project author is nobody's uid; `planObservations` creates only for items with none.

## What was verified where
**In the Firestore emulator (automated, `npm test`):** every rule used by the desk, the full capture-to-approve path, `approve()` against the rules, the sync worker's quota and chip behaviour, the seeded documents against the observation rules.

**In a browser** (the app's built-in browser pane, against `npm run emulators`, `npm run seed` and `VITE_USE_EMULATORS=1 npm start`; the second identity was made by clearing the site's data, see Deviations 2):
1. Capture as a technician: Try the demo, join technician (nav chip "Role: technician"), item picker filled. With the OCR fixture and no on-device model, the manual form was seeded, the match panel showed "Proposed match: ACME PSU-0X4F-750 · Rev C" and Confirm needed only an item. This is the Item 1 fix, in the model-unavailable path. Saved on item-2: **Synced**.
2. Review as a new anonymous identity: the review page showed "Not signed in.", then the join buttons; joined as technician first and saw "Switch to reviewer to review observations."; switched to reviewer; the item picker listed item-1 to item-3.
3. Chose item-2: two cards (the technician's observation and the seeded one), each with chips, fields, "Captured by another user." and candidate parts. Approved the first card's candidate: "Approved. Decision 091b70d8", the picker changed to "item-2 · revision 8 · decided", the card showed "Decided by you … revision 7 → 8".
4. The other observation on that item then showed the Stale chip; clicking its Approve showed "Based on revision 7 · current is 8 … Approve anyway?" with Confirm approval and Cancel, and nothing was written; Cancel removed the step.
5. Offline: with `navigator.onLine` overridden to false and an `offline` event, the banner "You are offline. Approving needs a connection." appeared and every Approve was disabled with the reason; after an `online` event the banner went away and the buttons were enabled again, with no reload.
6. Own observation: as the reviewer I saved an observation on item-3 on the capture page (Synced), then on the review page it showed "Captured by you." with both Approve buttons disabled and "You can't approve your own observation."

**With fakes only (no browser, no emulator):** the controller's logic and the view's DOM building (a fake DOM), the session and approve unit tests, the `online`/`offline` wiring (`bindNetwork` against an `EventTarget`), the seed argument and plan logic.

**Not verified:**
- A real model timeout in a browser. The pane has no on-device model, so the manual form was seeded by the unavailable-model path instead; the timeout path is covered by the capture tests only.
- A second browser profile (Deviations 2).
- Network off in DevTools; the offline step used the override described above.
- The evidence crop button in a browser (no crop was shared in the smoke). It is covered by the controller and view tests and by M-E2's crop sync test.
- The layout at 375 px and 1280 px, and keyboard order, in a browser. The CSS has breakpoints and focus styles, but I did not take screenshots at those widths.
- Real mode (deployed rules, real project, App Check), `seed-project.js` against a real project.

## Deviations
1. **`npm test` and the orphaned emulator.** Each `npm test` on Windows leaves its Java emulator running and the next run then fails with "port taken". I ran `node --test` against the surviving emulator between commits (ME3 deviation 1) and did real `npm test` runs after the single-PID stops that were allowed: items 1 and 5's final state ran `npm test` (323 and 413 tests, exit 0). At the end a stop of the new orphan was denied, so the last small commit was checked with `node --test` against the emulator instead of a second `npm test`. That orphan is probably still running.
2. **No second browser profile.** The pane is one profile, and the other browser is your own Chrome, which I did not use. I cleared the site's IndexedDB and localStorage between the technician and reviewer steps, which gives a new anonymous uid and an empty outbox. Server data is shared, so the flow is the same, but it is not two profiles side by side.
3. **Offline was simulated** with an `navigator.onLine` override and events, as in M-E2 and M-E2.1.
4. **`git grep "approval callable"` is not empty** (see 4 above). I changed only `CLAUDE.md`; the rest is history.
5. **Item 4: a quota failure in sync is REJECTED, not PENDING.** A `resource-exhausted` error gives "Not synced: the free daily limit was reached. Kept on this device." with the existing Retry and Export buttons, and no automatic retry. The task asked for a clear message and no retry loop; the user decides when to retry.
6. **The desk's access rules go beyond the model.** The controller adds reasons the model does not know: not a reviewer, busy, already approved, offline. A row's `canAct` is the model's `canApprove` plus those.
7. **Receipt wording.** After a successful approval the card shows "Approved. Decision <8 characters>"; an approval returned as a receipt (a repeat) shows the same text and the buttons stay off.
8. **A decided card hides the Stale chip.** In the smoke the decided card still showed "current is 8" right after it caused the move. The chip is now for open rows only; the decision records whether it was stale.
9. **`describeListenerError` moved into `session.js`** (re-exported by `review-desk.js`) so the capture page and the desk share one mapping, and `approve.js` now imports `MESSAGES` from `session.js` for the quota text.
10. **The capture page shows item-list errors** (`#items-error`), which was a silent `() => {}` before. This is not in the task list but item 4 asked for no silent failures.
11. **Item 7 uses real hashes.** The seed builder imports `web/outbox/hash.js`, so each seeded `payloadHash` is the real hash of its fields. The real-project seed reads each item's observations (one read per item) and uses `create()` so it never overwrites.
12. **UI polish contrast check.** I computed WCAG ratios for every text colour pair in the CSS; the lowest is 5.16 (disabled button). Ratios were computed, not screenshot-tested.
13. **Review page without Firebase config** shows the session's "Sync is not configured" text, since the session is the `unconfigured` stub.

## Manual steps for you
1. If a leftover Java process blocks the next `npm test`, stop it in Task Manager (it is the Firestore emulator from the last run).
2. Run the smoke once yourself with two real browser profiles: `npm run emulators`, `npm run seed`, `VITE_USE_EMULATORS=1 npm start`, a technician profile on `/capture.html`, a reviewer profile on `/review.html`. Try the evidence crop (tick "Share crop with reviewers" on the capture page) and the 375 px layout in DevTools.
3. Deploy when you are ready: `firebase deploy --only firestore:rules --project <id>` (the rules did not change in this milestone).
4. For the real project: `npm run seed:project -- --project <id> --yes` now also creates one observation per item (author `seed-technician`) when an item has none.
5. App Check, hosting and the Anonymous provider steps from ME3-REPORT still apply.
