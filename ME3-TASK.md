# M-E3 task: run on the free Spark plan (no Cloud Functions), with rules-enforced join and approval

Read CLAUDE.md first. Its invariants and process rules apply. Do this after M-E2.1 is merged. Report goes to `ME3-REPORT.md`. This version replaces the earlier ME3-TASK.md, which used callables.

## Why this changed
The project stays on the free **Spark** plan:
- Cloud Functions can't be deployed on Spark.
- Linking a billing account (Blaze) moves *all* Gemini Developer API usage to pay-as-you-go, and that may need prepayment. The cloud second opinion would stop being free.
- On Spark the project can't be billed at all. Quotas just stop service, which is the strongest budget guard we can have.

So **no Cloud Functions.** Every server-side rule lives in `firestore.rules` and is proven with emulator tests. Nothing in Spec Phase 3.4 changes: observations are append-only, and an item changes only through one revision-checked, atomic write that leaves an immutable decision behind. The enforcement point moves from an attested callable to security rules, and the report says so.

## Item 0. Remove the functions codebase
- `git rm -r functions/`. Remove the `functions` block and the functions emulator from `firebase.json`. Drop `functions` from `npm run emulators` and from the `npm test` chain.
- In `web/session.js` (from M-E2.1), replace the callable `join` dependency with direct Firestore writes (item 1). Delete the callable error mapping and the emulator App Check workaround from M-E2.1 item 3, if one was added. Restore `app-check.js` to its pre-M-E2.1 behaviour in real mode. Keep the injected-dependency design.

## Item 1. Self-join in rules (demo workspace only)
Add to `firestore.rules`:
```
function demoOpen() {
  return get(/databases/$(database)/documents/config/demo).data.joinOpen == true;
}
match /config/demo { allow get: if request.auth != null; }   // client shows "closed" up front

match /workspaces/{wid}/members/{uid} {
  allow get: if request.auth != null && request.auth.uid == uid;          // unchanged
  allow create: if wid == 'demo' && request.auth != null && request.auth.uid == uid && demoOpen()
    && request.resource.data.keys().hasOnly(['active', 'role', 'source'])
    && request.resource.data.keys().hasAll(['active', 'role', 'source'])
    && request.resource.data.active == true
    && request.resource.data.role in ['technician', 'reviewer']
    && request.resource.data.source == 'self-join';
  allow update: if wid == 'demo' && request.auth != null && request.auth.uid == uid && demoOpen()
    && resource.data.active == true
    && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['role'])
    && request.resource.data.role in ['technician', 'reviewer'];
}
```
Properties to test:
- A revoked member can't rejoin. Create on an existing doc is an update, and update needs `active == true`.
- Nobody can self-assign `admin`, join another workspace, or write another uid's doc.
- With the kill switch closed or `config/demo` missing, join and role switch are both denied. This fails closed.
- `config` isn't writable by clients, and nothing under `config` except `demo` is readable.

Client (`session.js`):
- Join is `setDoc(member, { active: true, role, source: 'self-join' })`. A role switch is `updateDoc(member, { role })`.
- Read `config/demo` before showing the join buttons. When it's closed, show "The demo is closed." with no buttons.
- `permission-denied` on join → "Could not join the demo." The `inactive` state still comes from the member listener.

Seeds: both seed scripts write `config/demo = { joinOpen: true }`.

Dropped on Spark: the per-uid rate limit and the global member cap (they need a server). Abuse is bounded by App Check enforcement, the kill switch and Spark's hard quotas. Record that in the report.

## Item 2. Approval as one rules-checked transaction
The decision doc **is** the receipt. Its id is the deterministic `commandId`:
`commandId` = first 32 hex characters of SHA-256 over canonical JSON `{ wid, itemId, opId, decidedPartId, expectedItemRevision }`. Reuse `web/outbox/hash.js`; don't write a second implementation.

### Rules
```
function isReviewer(wid) {
  return active(wid) && get(memberPath(wid)).data.role in ['reviewer', 'admin'];
}

match /items/{itemId} {
  allow update: if isReviewer(wid)
    && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['revision', 'partId', 'lastDecisionId', 'state'])
    && request.resource.data.revision == resource.data.revision + 1
    && request.resource.data.state == 'DECIDED'
    && !exists(<decisions>/$(request.resource.data.lastDecisionId))       // must be new
    && existsAfter(<decisions>/$(request.resource.data.lastDecisionId));  // and written in this batch

  match /decisions/{decisionId} {
    allow read: if active(wid);                                            // unchanged
    allow create: if isReviewer(wid)
      && decisionId.matches('^[0-9a-f]{32}$')
      && <keys exactly: opId, decidedPartId, catalogVersion, fromRevision, toRevision,
          actorUid, observationActorUid, stale, decidedAt>
      && d.actorUid == request.auth.uid
      && d.decidedAt == request.time
      && d.fromRevision == item.revision                    // get(item): state before the batch
      && d.toRevision == d.fromRevision + 1
      && itemAfter.revision == d.toRevision                 // getAfter(item)
      && itemAfter.lastDecisionId == decisionId
      && itemAfter.partId == d.decidedPartId
      && d.catalogVersion == item.catalogVersion
      && exists(<catalogVersions>/$(item.catalogVersion)/parts/$(d.decidedPartId))
      && obs.actorUid != request.auth.uid                   // get(observation); missing → deny
      && d.observationActorUid == obs.actorUid
      && d.stale == (obs.baseRevision < d.fromRevision);
  }
}
```
Write the real rules from this outline. Report the `get`/`exists`/`getAfter`/`existsAfter` count per document and for the whole batch. Stay within the documented limits.

What this guarantees on the server, whatever the client sends:
- only an active reviewer approves
- no self-approval
- the item moves exactly +1, and only together with a new matching decision
- the decided part exists in the item's *current* catalog version
- staleness is recorded truthfully
- decisions are immutable

### Client: `web/approve.js`
Use `runTransaction(db, async tx => …)`. Reviewers must be online to approve; show "Approving needs a connection" when offline.
1. Read `decisions/{commandId}`. If it exists with the same `opId`, `decidedPartId` and `fromRevision == expectedItemRevision`, return it as the receipt. This is the lost-ack or double-click path, and it writes nothing. If it exists with different values, fail with `already-exists`.
2. Read the item. If `revision != expectedItemRevision`, fail with `{ reason: 'revision', currentRevision }`.
3. Read the observation. If `actorUid == uid`, fail with `self`. If `baseRevision < item.revision` and the caller didn't pass `confirmStale: true`, fail with `{ reason: 'stale', baseRevision, currentRevision }`. This confirmation is checked in the UI; the rules only require that `stale` is recorded truthfully.
4. `tx.set(decision)`, `tx.update(item)`.

Retries: on `unavailable` or `deadline-exceeded`, retry up to 3 times with the same `commandId`, using the existing backoff helper. Step 1 makes a retry after a commit that did succeed safe. Never retry `permission-denied` or the reasons above.

Message mapping, used by E4: approved; "Item changed to revision N. Review again?"; "Based on revision N · current is M. Confirm against the current revision."; "You can't approve your own observation."; "Only reviewers can approve."

Replay protection: the spec used limited-use App Check tokens on the callable. Here a replayed write can't apply twice, because the revision check and the create-only decision id make it fail. Say this in the report.

## Item 3. Tests
Rules (`web/rules.test.js`), adding to the existing cases without changing them:
- **Join:** create allowed; extra key, `admin`, `active: false`, wrong source, another uid, another workspace denied; role switch allowed; switch that touches `active` or `source` denied; a revoked member re-creating or updating denied; kill switch closed or `config/demo` missing denied for both; `config` writes denied; `config/other` read denied.
- **Approve, allowed:** a batch of decision + item.
- **Approve, denied:**
  - decision alone; item update alone
  - item +2
  - mismatched `lastDecisionId` or `partId`
  - technician; inactive member; self-approval
  - missing observation; a part only in the old catalog version
  - `stale` reported wrongly either way
  - forged `actorUid`; `decidedAt` not equal to the request time
  - a non-hex or wrong-length decision id
  - update or delete of a decision
  - an item update that touches `catalogVersion`
- **Concurrency:** two reviewers' `approve()` on the same item and revision with `Promise.allSettled`. Exactly one succeeds, the other gets `revision`, and there's exactly one decision. Run it 3 times and report.
- **Lost ack:** commit, then call `approve()` again with the same args. It returns the same decision and the item is still +1 only.

Web unit tests (`approve.test.js`, `session.test.js`, with fakes):
- deterministic commandId
- retry with the same id
- no retry on the listed failures
- message mapping
- join and role switch use `setDoc` / `updateDoc`
- closed demo hides the buttons

`npm test` must pass. Report the counts verbatim. Commit only with `&&` after a passing test run, never `;`.

## Out of scope
Reviewer desk UI (E4), hosting and App Check console setup (M-F), Android, and the Windows `emulators:exec` exit code.

## Manual steps for the user (list at the end of the report)
1. Stay on Spark. Don't link a billing account.
2. Enable the **Anonymous** sign-in provider.
3. `firebase deploy --only firestore:rules --project <id>`.
4. `gcloud auth application-default login`, then `npm run seed:project -- --project <id> --yes`. This also writes `config/demo`.
5. App Check: register the web app with **reCAPTCHA Enterprise**. It works on Spark, with 4 score levels. Turn on Firestore enforcement only after the hosted build verifies.
6. To close the demo, set `config/demo.joinOpen = false` in the console.
