# M-E3 report: Spark plan, rules-enforced join and approval

## Commits
Baseline `chore: M-E3 baseline` (committed the edited `ME3-TASK.md`), then: `5f4b6e8` item 0 (remove functions, direct writes), `85b3639` item 1 (self-join, kill switch), `89219ce` item 2 (approval rules and `web/approve.js`, with their rules tests), `d231b67` item 3 (`approve()` unit tests). The rules tests for items 1 and 2 landed in those items' commits instead of a separate item 3 commit, so each rule ships with its proof. No `android/` changes. Nothing was deployed and the real Firebase project was not touched. Every commit followed a passing test run (Deviations 1).

## Acceptance results

### npm test
```
web:  # tests 317  # pass 316  # fail 0  # cancelled 0  # skipped 1
Script exited successfully (code 0)
```
`npm test` exited 0. The 1 skip was already skipped. There is no functions run any more: ME21 ended at 259 web and 6 functions tests; this milestone's web total is 317 (+58 web, 6 functions tests deleted with the codebase).

New cases:
- **Rules, 72 in total** (`web/rules.test.js`, +32; the 40 existing cases are unchanged).
  - **Self-join and kill switch (9):** an open demo lets a signed-in user create their own member doc; create denied for an extra key, a missing key, `admin`, `active: false` or a wrong source; denied for another uid, another workspace and signed-out users; a member can switch their own role and only the role (`active`, `source`, extra keys and another uid's doc denied); a revoked member can neither re-create nor update (nor delete); a closed switch denies join and role switch; a missing or non-`true` `config/demo` fails closed; a non-demo workspace cannot be self-joined even when open; `config/demo` is readable when signed in, `config/other` and listing `config` are not, and no client writes anywhere under `config`.
  - **Approval (14 rule cases):** reviewer approves (decision + item in one batch); stale observation approved when `stale: true` is recorded; decision alone and item update alone denied; item +2 and +0 denied; mismatched `lastDecisionId` or `partId` denied; technician, inactive reviewer, inactive member and non-member denied; self-approval denied; forged `observationActorUid` denied; missing observation denied; a part only in an older catalog version, an unknown part, and a wrong `catalogVersion` denied; wrong `stale` flag denied both ways; forged `actorUid` and `decidedAt` not equal to the request time denied; ids that are not 32 lowercase hex characters denied (31, 33, 32 non-hex, 32 uppercase); decision update, delete, re-create and a replayed batch denied; an item update touching `catalogVersion` or another key denied; a decision with an extra or missing key denied; item edits without a decision denied.
  - **Concurrency and lost ack (4 + 3 through `approve()`):** two reviewers approving the same item and revision at once with `Promise.allSettled`: exactly one wins, the other gets `revision` (current revision 8), and there is exactly one decision. The test runs the scenario 3 times in one run, and the whole rules file was run 3 more times in a row with 72 of 72 passing each time. A second case with different parts per reviewer gives the same result. Lost ack: approving again with the same arguments returns the same decision id with `receipt: true`, and the item is +1 only. Lost ack in flight: the commit lands, the reply is dropped with `unavailable`, and the retry finds its own decision. Also: `approve()` refuses a stale observation without `confirmStale`, and records `stale: true` when confirmed; self-approval fails with `self`; a technician gets `permission-denied`.
- **Approve, 21** (`web/approve.test.js`, fakes): commandId is the first 32 hex characters of SHA-256 over the canonical command (checked against `crypto.createHash` independently), is deterministic, ignores key order and changes with every field; the decision and item are written with the documented fields; a same-author decision under the same id is returned as a receipt writing nothing; the same id with different values fails `already-exists`; the same choice made first by another reviewer reports the new revision; changed item, self, stale and not-found failures write nothing; offline starts no transaction; `unavailable` and `deadline-exceeded` retry with the same id and the existing backoff helper; a retry after a commit that did succeed writes nothing more; retries stop after 3; permission-denied, revision, stale, self and unknown errors are never retried; a commit denied by the rules is diagnosed as a revision error, as our own receipt, or stays `permission-denied`; message mapping and codes-only fallback.
- **Session, 37** (was 30): closed demo shows "The demo is closed." and no buttons; missing `config/demo` is closed; buttons wait for `config/demo`; live close and reopen; an empty offline cache snapshot does not close the demo; a member of a closed demo keeps the session text but loses the switch button; a uid change stops the old `config/demo` listener; a join is a create and a role switch is an update; `permission-denied` shows "Could not join the demo."; error cases remapped to Firestore codes.
- **Removed:** `app-check.test.js` (2 cases) with the emulator App Check provider, and the functions suite (6 cases).

### Build and greps
- `npm run build`: exit 0.
- `git grep innerHTML` over `web/`: empty.
- `PREFER_` and `getGenerativeModel`: only in `web/model-registry.js`.
- Key and UUID shapes: no hits outside the existing detector test and reports.
- No `functions/` directory, no `firebase/functions` or callable use in `web/`, `scripts/` or `firebase.json`.

### Rule file sizes and get-family counts
`firestore.rules` is 203 lines. Per document:
- **Member create:** 1 (`config/demo`). **Member update:** 1.
- **Item update (approval):** member get (1, shared with `active`, cached) + `exists(decision)` + `existsAfter(decision)` = 3.
- **Decision create:** member get (1) + `get(item)` + `getAfter(item)` + `exists(part)` + `get(observation)` = 5. The observation path is written three times in the rule but is the same document.
- **Whole approval batch:** 5 + 3 = 8, within the 10 per document and 20 per batch limits.
- Observation create is unchanged at 2.

## What was verified in the emulator, and what was not
- **Verified in the Firestore emulator:** every rule above, the concurrency cases, the lost-ack cases, the full suite, and a plain `npm test`.
- **Verified with fakes only:** the session and approve unit tests do not touch Firebase; the wiring in `web/outbox/runtime.js` (the `setDoc` and `updateDoc` join calls and the `config/demo` listener) has no unit test and was **not run in a browser** this milestone. The M-E2.1 browser smoke covered the previous callable path, which no longer exists.
- **Not verified:** deployment, real-mode App Check, the seeding of a real project (`seed-project.js` still has no run against a real project), and the Authentication provider settings.
- **Not built:** a reviewer UI (that is E4). `approve()` has no screen, and `capture.html` does not call it.

## Deviations
1. **`npm test` and orphaned emulators.** Each `npm test` on Windows leaves a Java Firestore emulator running, which blocks the next run with "port taken". Between commits I ran `node --test` against the surviving emulator (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`), which runs the same tests. Rules tests load the rules file themselves, so the result matches. Item 0 was checked with a real `npm test`, and so was the final state. One kill of the orphan was denied by the permission classifier at the end of item 0, so I did not retry it; later kills of single PIDs were allowed.
2. **A losing approver sees `permission-denied` from the server, not a transaction conflict.** The rules judge the write at commit time, so when another reviewer commits first the loser's commit fails the "item is at the revision I read" check. `approve()` therefore reads the decision and item back after a `permission-denied` and reports `revision` (or the receipt) when the item moved. It is a diagnosis, never a retry, and a plain `permission-denied` is still reported as "Only reviewers can approve."
3. **Receipts check the author.** The commandId has no actor in it, so a second reviewer making the same choice would find the first reviewer's decision. `approve()` returns the receipt only when `actorUid` equals the caller. Otherwise it reports `revision`. Without this, two reviewers choosing the same part would both be told "approved".
4. **Decision and item id rules beyond the outline.** `opId` and `decidedPartId` must match `^[A-Za-z0-9_-]{1,64}$`, because they are used inside document paths in the rules. Types of `fromRevision`, `toRevision` (int) and `stale` (bool) are checked, and `lastDecisionId` must be a string.
5. **`config/demo` is seeded only when missing in `seed-project.js`,** so re-running it never reopens a closed demo. `seed-emulator.js` always writes it open.
6. **The member-doc hint and the "Joining…" hold** from M-E2.1 are kept. `joinOpen` also has to be read before the join buttons show, so with no network and no cached `config/demo` the panel stays on "Checking sign-in…".
7. **App Check in real mode:** `app-check.js` is restored to exactly its pre-M-E2.1 content. `runtime.js` still calls `initializePartWitnessAppCheck(app)` in real mode (not in emulator mode), because Firestore only attaches App Check tokens when it is initialized on the app. That call was added in M-E2.1.
8. **Legacy seed decision.** The E1 test seed has a decision `d1` that is not a 32-hex id; the approval tests count only 32-hex decisions.
9. **Dropped on Spark:** the per-uid rate limit and the global member cap. They need a server. Abuse is bounded by App Check enforcement (once on), the `config/demo` kill switch and Spark's hard quotas, which stop service instead of billing.
10. **Enforcement point moved.** Spec Phase 3.4 is unchanged in effect: observations are append-only, and an item changes only through one revision-checked, atomic write that leaves an immutable decision. The enforcement point is now `firestore.rules`, not an attested callable.
11. **Replay protection.** The spec used limited-use App Check tokens on the callable. Here a replayed approval write cannot apply twice: the item must be exactly one revision ahead of what the decision claims, and the decision id is create-only. A replayed batch fails both checks (tested: "a replayed batch denied").

## Manual steps for you
1. Stay on Spark. Don't link a billing account.
2. Enable the **Anonymous** sign-in provider (Authentication → Sign-in method).
3. `firebase deploy --only firestore:rules --project <id>`. You deploy; I did not.
4. `gcloud auth application-default login`, then from `web/`: `npm run seed:project -- --project <id> --yes`. This also creates `config/demo` with `joinOpen: true` if it is missing.
5. App Check: register the web app with **reCAPTCHA Enterprise** (it works on Spark) and set `VITE_RECAPTCHA_SITE_KEY` for the hosted build. Turn on Firestore enforcement only after the hosted build verifies.
6. To close the demo, set `config/demo.joinOpen = false` in the console. New joins and role switches stop; existing members keep read access.
7. Before E4 (reviewer desk): test the join flow once in a browser against the emulators (`npm run emulators`, `npm run seed`, `VITE_USE_EMULATORS=1 npm start`), since the runtime wiring changed.
8. If the leftover Java process from `npm test` blocks the next run on your machine, stop it in Task Manager.
