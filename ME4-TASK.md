# M-E4: reviewer desk, failure states, manual-entry fix, UI polish

Read CLAUDE.md first. Everything in it applies. This file only adds to it.
Web only (Chrome-first). `android/` is out of scope. We stay on the Firebase Spark plan: no Cloud Functions, no billing, no new dependencies without asking.

## Why this milestone exists
`approve()` (web/approve.js) and the rules behind it are done and tested, but nothing in the UI calls them. This milestone adds the reviewer screen, makes every failure visible and survivable (judges will stress the app), fixes one capture bug, and gives the UI a clean look for the demo video.

## Facts about the current code (verified, do not re-derive)
- Pages: `web/index.html` (old Chrome proof) and `web/capture.html` + `web/capture.js` (the product page). `vite.config.js` lists both pages under `build.rolldownOptions.input`.
- `web/outbox/runtime.js` `startOutbox()` returns `{ outbox, uid(), session, trigger(), syncAvailable }`. It creates `db` internally and does not expose it. `approve()` needs `db`.
- `web/session.js` is pure with injected deps. States: loading, signedOut, signingIn, noMembership, joining, member (with optional `demoClosed`), inactive, closed, error. `describeError` and `MESSAGES` live there.
- `approve()` throws `ApproveError` with `reason` in: offline, revision (has `currentRevision`), stale (has `baseRevision`, `currentRevision`), self, not-found, already-exists. `approveMessage(outcome)` turns any of these (or a Firestore error code) into text. `confirmStale` must be passed explicitly after the reviewer confirms.
- Item docs: `{ revision, catalogVersion, state: "OPEN" | "DECIDED", partId?, lastDecisionId? }`. Observation docs are immutable and have: actorUid, opId, receivedAt, baseRevision, catalogVersion, manufacturer, partNumber, revision, tokenRefs, matchResult, engine, payloadHash, promptVersion, modelId. Decision docs (id = 32-hex commandId) have: opId, decidedPartId, catalogVersion, fromRevision, toRevision, actorUid, observationActorUid, stale, decidedAt. Catalog parts live at `workspaces/{wid}/catalogVersions/{v}/parts/{p}` with `{ manufacturer, partNumber, revision }`.
- Rules (do not change unless you find a real gap, and then stop and ask): any active member may read items, observations, decisions and parts, including collection list queries. Evidence crops are `get` only at `.../observations/{opId}/evidence/crop` (field `jpeg` is Bytes). Only reviewers may approve.
- `web/catalog.js` has `normalize`, `skeleton`, `createCatalogMatcher(rows)` and `matchCatalog`. The skeleton key helper is private.
- Known bug (root cause confirmed): `showManualEntry()` in `web/capture.js` copies suggestions into the manual form but never sets `localAssessment`. Only the form's `input` event does. After a model timeout the form is filled, Catalog match stays "—", and Confirm stays disabled until the user edits a field.
- CLAUDE.md invariant 6 still says "approval callable". After E3 it is the rules-enforced `approve()` batch.

## Priorities
Items 0 to 4 and 6 are mandatory. Items 5 and 7 come last and may be cut if time runs out (say so in the report). Do items in order. One commit per item. Run `npm test` in `web/` before each commit (on Windows an orphaned Java emulator may block the next run; if so run `node --test` against the surviving emulator with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`, as in ME3-REPORT deviation 1, and do a real `npm test` at the end).

## Item 0: baseline and invariant wording
Commit any edit to this file as `chore: M-E4 baseline`. In CLAUDE.md change invariant 6 to: "Observations are immutable. An item changes only through approve(): one revision-checked batch that also writes an immutable decision, enforced by firestore.rules." Nothing else in CLAUDE.md changes.

## Item 1: manual-entry fix
- Extract the body of the manual form `input` handler in `web/capture.js` into one function (for example `applyManualValues()`), used by the handler, by `showManualEntry()` right after it seeds the form, and by `restoreManualDraft()` after it fills saved values.
- Invariant 5 must hold: seeding must never overwrite text the user already typed (`manualSeeded` stays), and every call bumps `draft.draftVersion` so late model results are still ignored.
- Seeding with an empty suggestion must leave `localAssessment` unset or NONE-matching so Confirm cannot save a blank observation. Check what `matchManualEntry` returns for empty fields and keep Confirm disabled for all-empty values.
- Regression tests in the existing capture tests' style: after a simulated model timeout with OCR tokens and no user edit, the match panel shows a result, `localAssessment` is set with engine "manual", and Confirm enables once an item is chosen. Also test restored drafts and the empty-suggestion case.

## Item 2: reviewer model (pure) and catalog candidates
New `web/review-model.js`, no Firebase imports, fully unit tested with plain objects.
- Export `candidatesFor(fields, rows)` from `web/catalog.js` (reuse the private skeleton key; do not duplicate the confusable logic). It returns the rows whose skeleton key equals the fields' key, exact matches first.
- `buildReviewModel({ item, observations, decisions, parts, uid })` returns rows sorted newest first (sort in memory by `receivedAt`; do NOT use orderBy in queries, so no composite index is ever needed). Each row: the observation, `status` ("pending" | "decided"), `decision` if one has the same opId, `stale` (observation.baseRevision < item.revision), `own` (actorUid === uid), `candidates` (from `candidatesFor`, falling back to an empty list), and `canApprove` plus a `reason` text when false (own observation, already decided, item not found).
- Handle every malformed or partial input without throwing: missing receivedAt (pending serverTimestamp), missing fields, empty lists, observations whose catalogVersion differs from the item's current one.
- Tests: statuses, ordering, own/stale flags, candidates with ambiguous buckets (use the seeded confusable pairs), empty and malformed inputs.

## Item 3: reviewer desk UI
New `web/review.html`, `web/review-page.js` (wiring) and a shared header `web/nav.js`. Add `review.html` to the `vite.config.js` inputs.
- Expose `db` in the handle returned by `startOutbox()` (the only change to runtime.js). Do not add a second sign-in path: the review page calls `startOutbox()` and uses its `session`.
- Page states, all with visible text: signed out or not a member (show the same session panel and buttons as capture, reuse the describe logic), technician role ("Switch to reviewer to review observations."), reviewer with no items, item chosen with no observations ("No observations yet. Save one on the Capture page."), loading, and listener errors (message plus a Retry button; never a blank screen).
- Reviewer flow: an item picker (live from `workspaces/{wid}/items`), then listeners ONLY for the selected item's `observations`, `decisions` and its catalog version `parts` (Spark read quota: never listen to all observations). Stop old listeners when the item changes or the session stops being an active reviewer.
- Each observation card shows the engine and match chips, the three fields as text, a Stale chip with `staleMessage` text, who captured it (own or other, never show full uids), the decision if any, and the candidate parts. A collapsed "Choose from the full catalog" lets the reviewer pick any part of the item's catalog version when there are no candidates.
- Approve button per candidate. `expectedItemRevision` is the item's live revision read at click time, `opId` is the observation's opId, `decidedPartId` is the part doc id. Disabled with a visible reason for: own observation, already decided, offline, a busy approval, a non-reviewer. A stale observation requires a second explicit confirmation step in the UI before calling `approve()` with `confirmStale: true`. Guard double clicks with a per-observation busy flag (the deterministic commandId already makes a repeat harmless; the UI must not show a second "Approved").
- Show results with `approveMessage()`. On a `revision` conflict, the live listener has already moved the item on: re-render from the new revision and keep the message visible. After success show "Approved." and the short decision id (first 8 characters).
- Optional evidence crop: a "Show evidence crop" button doing one `getDoc` of `.../evidence/crop`; render with `URL.createObjectURL` of a Blob built from the Bytes, revoke the URL when the card re-renders. A missing crop shows "No crop shared." No innerHTML anywhere; build the DOM with createElement and textContent.
- Header (`nav.js`): links Capture and Review, current page marked with `aria-current`, and the session role as a chip. Use it on both pages.
- Logic tests with fakes (no browser): the exact arguments passed to `approve()`, own and stale handling, offline disabling, busy guard, revision-conflict re-render, listeners stopped and restarted on item change, role change to technician hiding the actions.

## Item 4: failure states (judge stress)
Every failure below needs a clear, human message and a test. No silent failures, no stuck spinners.
- Add `resource-exhausted` (Spark daily quota reached) to `describeError` in session.js and to `approveMessage` in approve.js: "The free daily limit was reached. Try again tomorrow." It must never be retried by approve() (check the TRANSIENT set) and must not clear local data.
- A listener `onError` on the review page shows the message and Retry (see Item 3).
- Session `inactive` (access removed) hides every review action and says so; session `closed` says the demo is closed.
- Capture page: a failed sync after the save keeps "Saved on this device" truthfully; verify the existing text for permission-denied and quota cases and add what is missing.
- Offline then online: review page shows an offline banner, disables Approve, re-enables it on the `online` event without a reload.
- Tests for each mapping and for the banner behavior.

## Item 5 (stretch): UI polish, no framework
In `web/style.css` and the page HTML only.
- Shared header from Item 3, consistent chip styles for engine, match, stale and role, readable spacing, a visible focus ring on every control, and contrast that passes WCAG AA for text.
- Usable at 375 px width and at 1280 px. Controls reachable by keyboard in a sensible order. Status text lives in `role="status"` elements.
- No webfonts or assets from a CDN (the app must work offline), no new dependencies, no framework. Keep class names simple and do not restructure the capture page.

## Item 6: rules and data-layer tests
- In `web/rules.test.js` add cases proving the exact queries the desk makes: an active reviewer and an active technician can list `observations`, `decisions` and `parts` for an item; a non-member and a signed-out user cannot; an inactive member cannot. Do not change firestore.rules. If a case fails because of a real rules gap, stop and report it instead of editing the rules.
- One emulator test of the full path with the real `approve()`: technician writes an observation (valid shape), reviewer lists observations, builds the model, approves the first candidate, and the model then shows it decided with the item at revision + 1. A technician-authored observation approved by the same technician fails with `self`.
- Existing tests stay unchanged and green.

## Item 7 (stretch): seeded observations
So a reviewer has something to review without a second browser. In `scripts/seed-emulator.js` add one observation per seeded item, authored by uid `tech-demo` (emulator) with a valid shape: opId like `seed-op-1`, `baseRevision` equal to the item's revision, matchResult NEEDS_REVIEW or AMBIGUOUS, engine "manual", a 64-hex `payloadHash`, `receivedAt` a server timestamp. Share the document builder with `scripts/seed-project.js`, which must create it only when the item has no observations yet (never overwrite, never reopen anything). In the real project use author uid `seed-technician` so any reviewer may approve it. Test the builder and the argument checks as the existing seed tests do.

## Acceptance (paste results verbatim in ME4-REPORT.md)
1. `npm test` in `web/` exits 0. Report the totals and how many tests are new.
2. `npm run build` exits 0 and `dist/` contains the review page.
3. `git grep -n innerHTML -- web` is empty. `PREFER_` and `getGenerativeModel` appear only in `web/model-registry.js`. No key-shape, UUID or local-path hits in the diff.
4. `git grep -n "approval callable"` returns nothing.
5. The Item 1 regression test fails on the old code and passes now (show both, using git stash or a temporary revert).
6. Browser smoke against the emulators (`npm run emulators`, then `npm run seed`, then `VITE_USE_EMULATORS=1 npm start`): technician profile saves an observation on /capture.html; a second browser profile (not a tab: anonymous identities are per browser profile) joins as reviewer on /review.html, sees it, approves a candidate and sees the revision move. Also check own-observation approval is disabled, the offline banner appears with the network off, and the manual-entry fix works after a model timeout. If the browser pane cannot do a step, say exactly which and why. Do not claim a step you did not run.

## Report
Write `ME4-REPORT.md` in the format of `ME3-REPORT.md`: commits, acceptance results, what was verified in the emulator versus a browser versus only with fakes, every deviation with a reason, and the manual steps left for me. Do not deploy anything and do not touch the real Firebase project.

## Out of scope
App Check, hosting, rate limits, Android, a framework, any change to firestore.rules (tests only), new dependencies. If something here conflicts with the code, make the most reasonable choice, note it in the report, and keep going; stop and ask only for an irreversible decision.
