# M-E2 report: offline outbox, sync worker, canonical hash

## Commits
Baseline `chore: M-E2 baseline` (empty commit; the tree was already clean at `b468791`), then:
`dbdd883` rules patch (item 0), `9f42981` canonical JSON and payloadHash (1), `7d0880a` outbox store (2), `0363a36` sync worker and its tests (4, 5), `486220f` capture integration (3), `6ca8159` fixes to the capture integration (see Deviations 1). No `android/` changes. Items 4 and 5 were committed before item 3 because the capture integration builds on the worker.

## Acceptance results

### npm test
`npm test` (in `web/`) starts the Firestore emulator with `firebase emulators:exec`, runs `node --test` and then the functions tests.

```
web:        # tests 207  # pass 206  # fail 0  # cancelled 0  # skipped 1
functions:  # tests 6    # pass 6    # fail 0  # cancelled 0  # skipped 0
```
The 1 skip was already skipped before this milestone. The earlier M-E1 total was 148 web tests, so this milestone adds 59: rules +5, canonical/hash 16, store 13, sync worker 18, chips 2, capture +5. All tests pass. The `emulators:exec` wrapper exits with code 2 after the tests succeed (Deviations 6).

New and changed cases:

- **Rules, now 39** (`web/rules.test.js`): the 34 from M-E1, with these changes. Added: payloadHash must be 64 lowercase hex; missing payloadHash, promptVersion or modelId denied; promptVersion over 20 and modelId over 60 denied while `manual` is allowed; an active member can get the crop but cannot list evidence; crop get denied for a non-member, an inactive member and another workspace. The old "crop cannot be read, updated or deleted" case became "crop cannot be updated or deleted". The observation helper now carries the three new keys.
- **Canonical JSON and hash, 16** (`web/outbox/hash.test.js`, case k): 7 canonical vectors (sorted keys, nested, whitespace, string escapes, code-point key order, integers and negative zero, empty containers), 4 reject vectors (fraction, nested fraction, integer above 2^53-1, infinity), plus one test for undefined/NaN/function/class instance, 3 payloadHash vectors (including "excluded keys do not change the hash"), and one test that a changed field changes the hash. The expected hashes were computed with `crypto.createHash`, independently of the code under test.
- **Store, 13** (`web/outbox/store.test.js`), each run on both the in-memory and the IndexedDB (fake-indexeddb) backend: enqueue and createdAt order; atomic claim with two concurrent claims; claim respects nextAttemptAt; recoverExpired; SYNCED is final and REJECTED can be retried; replaceItems keeps the latest snapshot. Plus: rows and crop bytes survive closing and reopening IndexedDB.
- **Sync worker, 18** (`web/outbox/sync.test.js`, emulator through rules-unit-testing contexts):
  - a. enqueue offline, reopen the store: the row persists as PENDING
  - b. online: SYNCED, the doc matches, receivedAt is a server time
  - c. lost ack: the retry finds the same hash and ends SYNCED with exactly one doc
  - d. same opId with a different hash exists: REJECTED 'opId collision'
  - e. member revoked: REJECTED, the row is kept, no retry loop (also retry after access is restored)
  - f. transient errors: backoff 1 s, 2 s, 4 s, attempts increment, stays PENDING
  - f2. a commit that never finishes times out and goes back to PENDING
  - f3. backoff doubles with jitter and is capped at 60 s
  - g. a crash while SYNCING, then lease expiry: the row recovers to PENDING and completes
  - h. two workers racing on the same row: exactly one doc, no row in a bad state
  - h2. a stalled worker whose lease expired loses to a second worker without a duplicate
  - i. baseRevision 7 while the item is now revision 8: syncs fine and isStale is true
  - j. a crop that fails its rules: the whole batch is rejected, no orphan observation, row REJECTED
  - a valid crop is written with its observation in one batch
  - a tampered local row is REJECTED by the integrity check and never sent
  - other errors are REJECTED with the code only
  - the cross-tab lock: a pass does not run when another tab holds the lock
  - rows sync in createdAt order
  The race tests (h, h2) were run three times in a row with no failures.
- **Chips, 2** (`web/outbox/chips.test.js`): chip text per state; export JSON omits the crop.
- **Capture, +5** (`web/capture.test.js`): blocked until an item is selected; one PENDING row built from the cached item (baseRevision 7, catalogVersion v1, engine manual, modelId manual, matchResult AMBIGUOUS, tokenRefs [], actorUid) and a second save blocked; crop attached only when the toggle is on; fields edited while saving cancel the confirmation; refusal when not signed in. The mount harness gained stubs for the new imports.

### Build and greps
- `npm run build`: exit 0 (only the existing chunk-size warning).
- `git grep -n innerHTML` over code: empty. The only hits are in `CLAUDE.md` and earlier reports, as text.
- `PREFER_` and `getGenerativeModel`: only in `web/model-registry.js`.
- Tokens and keys: the existing test "tracked files have no debug-token or key-shaped literals" passes. `git grep -Ei "AIza|BEGIN (RSA|PRIVATE)|6L...|UUID shape"` finds only `ME1-REPORT.md:75`, which quotes the search pattern itself. `.env.local`, `google-services.json` and debug logs are not tracked. The Firebase app in emulator mode uses the placeholder strings `emulator-placeholder`, not credentials.

### Chrome smoke against the emulators
Run in the app's built-in browser pane against `firebase emulators:start --only auth,firestore` and `VITE_USE_EMULATORS=1 npm start`, with the seeded demo workspace. The page signed in anonymously to the Auth emulator. I granted that uid membership with an Admin SDK one-off from the scratchpad, since real members are never created from the client.

1. Network off (see Deviations 5): loaded the clear fixture, OCR read 7 tokens, the item picker showed `item-1 · revision 7` through `item-3`, chose item-1, clicked Confirm observation. Chip: **Saved on this device**. It stayed that way across a timer tick (7 s), and the emulator had no observation.
2. Reconnected (online event): the chip changed to **Synced**. The emulator holds one observation: engine manual, baseRevision 7, a payloadHash, and a server receivedAt.
3. Revoked the member (`active: false`), edited the revision field, confirmed again: chip **Not synced: access removed. Kept on this device.** with Retry and Export JSON buttons. The first row stayed Synced.

## Deviations
1. **A commit with failing tests.** I committed the capture integration (`486220f`) with 9 failing tests because my command chained the commit after the test run with `;` instead of `&&`. The failures were `import.meta` in `capture.js` under the test harness and UUID-shaped opIds in the vector file, which the key-shape test flags. `6ca8159` fixes both (model id resolution moved to `outbox/observation.js`; vector opIds are now `op-demo-0001` and `op-demo-0002`, with hashes recomputed) and adds the capture tests. `486220f` alone does not pass `npm test`.
2. **Baseline commit is empty.** The working tree was clean, so there was nothing to commit.
3. **Store interface has one extra method.** The spec lists get/put/list/delete. I added `update(key, fn)`, an atomic read-modify-write, because the 30 s lease must be claimed in one IndexedDB transaction. With only get/put two tabs can both claim a row.
4. **Auth is emulator-only.** The page signs in anonymously only when `VITE_USE_EMULATORS=1`. Outside the emulator there is no sign-in flow yet, so syncing needs a signed-in user from elsewhere, and saving shows "Not signed in yet" without one. Observations then stay on the device. The item picker needs membership, so real use depends on whatever grants it.
5. **Offline was simulated, not toggled in DevTools.** The browser pane has no DevTools network switch. I overrode `navigator.onLine` to false and dispatched `offline`/`online`, which is what the worker's gate and the app read. Firestore's own connection stayed up. The worker's real network failure handling is covered by the fault-injection tests (c, f, f2).
6. **`npm test` exits 2 on Windows after the tests pass.** `firebase emulators:exec` prints "An unexpected error has occurred" while shutting down, and leaves its Java Firestore emulator running. That orphan blocks the next run with "port taken". I stopped the orphans with your approval (4 in this milestone: three left from earlier runs and one from the final run). On a machine with JDK 21 and firebase-tools 15 this may not happen, but 15 was not usable here.
7. **modelId literals are my choice.** On-device observations use `gemini-nano`, manual uses `manual`, cloud uses `VITE_CLOUD_MODEL` (cut to 60 characters, or `cloud`). `engine` is taken from the SDK `inferenceSource`; if it is neither `on_device` nor `in_cloud` and the route is not `ONLY_ON_DEVICE`, saving is refused with a message. `barcode` is allowed by the rules but unused.
8. **Rules cannot verify payloadHash.** They check only its shape. The worker recomputes the hash before sending and the retry path compares hashes. tokenRefs element types still cannot be checked in rules (as in M-E1); the client validates at most 80 safe integers.
9. **Worker behaviour beyond the spec.** A pass stops after the first transient retry instead of hammering a dead network. Expired leases are recovered at the start of every pass, not only at startup. A local row whose recomputed hash differs from its stored hash is REJECTED ("the saved copy failed its integrity check"). The lease token guards retry and reject writes so a stalled worker cannot overwrite a row another worker now holds. Reasons used: `opId collision`, `access removed`, `the server rejected this observation`, the integrity message, or the bare error code.
10. **Runtime wiring has no unit test.** `outbox/runtime.js` (Firebase init, auth listener, items snapshot, timer and online trigger) is exercised only by the smoke run. The chips list shows the latest 10 rows. Export JSON omits the crop.
11. **Rules-unit-testing detail.** `withSecurityRulesDisabled` does not return the callback's value, so the tests capture it in a variable.
