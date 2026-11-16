# M-E3 task: demo-join hardening and the approval callable

Read CLAUDE.md first. Its invariants and process rules apply. Do this after M-E2.1 is merged. Report goes to `ME3-REPORT.md`.

Spec sources: "Phase 3.4", "App Check and identity", "Approval callable" and "Offline conflict matrix" (spec pages 13–18). Where this file and the spec differ, this file wins, and the report says so.

## Context
M-E2.1 made sign-in anonymous with self-join through `joinDemoWorkspace`. Two consequences:
- Anyone can create unlimited uids, so the per-uid rate limit alone doesn't limit abuse.
- Anyone can become a reviewer, and one browser can switch roles. The approval callable must therefore enforce separation of duties itself.

## Item 0. Harden `joinDemoWorkspace` (server)
1. **A revoked member can't rejoin (bug).** Today the transaction always writes `active: true`, so revoking a member is undone by calling join again. Inside the transaction, read the member doc first. If it exists with `active != true`, throw `permission-denied` ("Access removed for this session.") and write nothing, not even the rate-limit counter. Write a test.
2. **Kill switch.** Read `config/demo` in the transaction. If it's missing, or `joinOpen !== true`, throw `failed-precondition` ("The demo is closed."). Fail closed. This applies to role switches too.
3. **Global cap.** `config/demo.maxMembers` is an int, and `config/demoStats.memberCount` is a counter. Increment it in the same transaction, but **only** when the member doc is newly created. A role switch by an existing active member doesn't count and is allowed at the cap. A new member at or over the cap gets `resource-exhausted` ("The demo is full.").
4. Keep the role switch: an existing active member may change role, and the write keeps `active: true`.
5. Both seed scripts write `config/demo = { joinOpen: true, maxMembers: 200 }`. Neither touches `config/demoStats` if it already exists.
6. Rules: `config/**` stays client-inaccessible under the default deny. Add a rules test case that proves it.
7. Map the new errors in `web/session.js`. "The demo is closed." and "The demo is full." are shown as they are. "Access removed" goes to the `inactive` state.

## Item 1. Shared canonical hash in functions
The callable hashes its arguments the same way the web client does (spec: SHA-256 over canonical JSON, sorted keys). Add `functions/canonical.js` (the same algorithm as `web/outbox/hash.js`), and a functions test that runs **every** vector in `contracts/canonical-vectors.json` against it, including the reject vectors, so the two implementations can't drift. Don't import web code from functions.

## Item 2. `approve` callable (`functions/approve.js`, exported from `functions/index.js`)
Options: `onCall({ enforceAppCheck: true, consumeAppCheckToken: true }, …)`. The handler also refuses a request without `request.app`, like join does.

Arguments: `{ wid, itemId, opId, decidedPartId, expectedItemRevision, commandId, confirmStale }`.
- Validate before any read. `wid`, `itemId`, `opId`, `decidedPartId` match `^[A-Za-z0-9_-]{1,64}$`. `commandId` matches `^[0-9a-f]{32}$`. `expectedItemRevision` is a safe int ≥ 0. `confirmStale` is a boolean. Unknown keys → `invalid-argument`.
- `hash = sha256(canonical(args))` over all seven fields.

One transaction, all reads before writes:
1. `member = workspaces/{wid}/members/{uid}`. It must exist, with `active == true` and `role in ['reviewer', 'admin']`. Otherwise `permission-denied`.
2. `receipt = workspaces/{wid}/receipts/{uid}_{commandId}`. If it exists, return it when `receipt.hash == hash`; otherwise `already-exists`. A double click returns the same receipt and writes nothing.
3. `item`. If missing, `not-found`. If `item.revision != expectedItemRevision`, `failed-precondition` with details `{ reason: 'revision', currentRevision }`.
4. `obs = items/{itemId}/observations/{opId}`. If missing, `not-found`.
5. **No self-approval.** If `obs.actorUid == uid`, `permission-denied` ("You can't approve your own observation.").
6. **Stale evidence.** If `obs.baseRevision < item.revision` and `confirmStale !== true`, `failed-precondition` with details `{ reason: 'stale', baseRevision, currentRevision }`. This enforces the spec's "re-confirm against rev 8" on the server.
7. `part = catalogVersions/{item.catalogVersion}/parts/{decidedPartId}`. If missing, `not-found` with details `{ reason: 'part' }`. This uses the item's current catalog version, not the observation's (conflict matrix: catalog changed while offline).
8. Writes:
   - `decisions/{decisionId}` with an auto id: `{ opId, decidedPartId, fromRevision, toRevision, actorUid, observationActorUid, decidedAt: serverTimestamp, stale: obs.baseRevision < item.revision }`
   - item: `{ revision: +1, partId, lastDecisionId, state: 'DECIDED' }`
   - receipt: `{ hash, decisionId, toRevision, result: 'APPROVED', createdAt }`

Return `{ decisionId, toRevision, result }`. Keep every error message free of document contents.

## Item 3. Web client wrapper (`web/approve.js`)
- `httpsCallable(functions, "approve", { limitedUseAppCheckTokens: true })`.
- **`commandId` is deterministic:** the first 32 hex characters of `payloadHash`-style SHA-256 over canonical `{ wid, itemId, opId, decidedPartId, expectedItemRevision, confirmStale }`. A double click, a retry after a lost ack, or a reload then reuses the same command and gets the original receipt. A new approval of the same item always has a different `expectedItemRevision`, so it gets a new id.
- Retries: on `unavailable` or `deadline-exceeded`, retry up to 3 times with the same `commandId`, using the existing backoff helper. On an attestation failure (`isAppCheckRejection`), refresh the token once and retry, then show `appCheckRejectionStatus` (spec p.17). Never retry `permission-denied`, `failed-precondition`, `not-found` or `already-exists`.
- Map results to UI text for E4: approved; "Item changed to revision N. Review again?" (`revision`); "Based on revision N · current is M. Confirm against the current revision." (`stale`); "You can't approve your own observation."; "Only reviewers can approve."
- No UI in this milestone beyond what tests need. E4 builds the reviewer desk on this wrapper.

## Item 4. Tests
Functions tests run under the Firestore emulator, like `joinDemoWorkspace.test.js`:
- join: revoked member can't rejoin and writes nothing; kill switch closed or missing; cap reached for a new member; role switch at the cap allowed; counter increments only on create.
- approve: the happy path writes a decision, item revision +1 and a receipt. A replay with the same args returns the same receipt and the revision is still +1 only. The same commandId with different args → `already-exists`. A wrong revision → details carry `currentRevision`. Technician role, inactive member, non-member, other workspace → `permission-denied`. Self-approval → `permission-denied`, nothing written. Stale without `confirmStale` → `stale`; with it → approved and `decision.stale == true`. Missing item, observation or part → `not-found`. A part present only in the observation's old catalog version → `not-found`. Bad args (each field, and an extra key) → `invalid-argument`, with no reads. Missing `request.app` → refused.
- **Concurrency:** two `approve` calls by two reviewers on the same item and revision, run with `Promise.allSettled`. Exactly one succeeds, the other gets `failed-precondition` `revision`, and there's exactly one decision. Run it 3 times in a row and report.
- canonical: every vector in `contracts/canonical-vectors.json`.
- web `approve.test.js`, with a fake callable: deterministic commandId (the same inputs give the same id, a changed field gives a new id), retry with the same id on `unavailable`, no retry on the listed codes, the attestation refresh-once path, and the message mapping.
- Rules: a client can't read or write `receipts`, `decisions` (write) or `config`. The existing cases still pass.

`npm test` must pass. Report the counts verbatim. Commit only with `&&` after a passing test run, never `;`.

## Out of scope
- Reviewer desk UI (E4), hosting and App Check setup in the console (M-F), Android.
- A dedicated service account for the callable (spec p.16). Instead, add it to the report's manual steps: create `approver@<project>` with only `roles/datastore.user`, then set `serviceAccount` on the `approve` function at deploy.

## Report must also include
- The `get()`/read count of the approval transaction.
- Any place where the code differs from the spec's pseudocode, and why.
