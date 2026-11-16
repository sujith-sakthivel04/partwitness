# M-E2.1 task: demo sign-in and joining the demo workspace

Read CLAUDE.md first. Its invariants and process rules apply. Report goes to `ME21-REPORT.md`.

## Goal
Observations can sync outside the emulator. A visitor opens `capture.html`, clicks **Try the demo**, picks a role, and the item picker fills. A save then syncs to the real project the same way it does against the emulators today.

Decided:
- Sign-in is **Firebase Anonymous Auth**, started by an explicit click, in both emulator and real mode. No Google sign-in in this milestone.
- Membership comes only from the existing `joinDemoWorkspace` callable (demo workspace, technician or reviewer). Clients never write member docs. That stays true.

## Current state (verified from the code)
- `web/outbox/runtime.js` calls `signInAnonymously` automatically, and only when `VITE_USE_EMULATORS=1`. In real mode nothing ever signs in, so `uid()` is null and every save shows "Not signed in yet".
- `runtime.js` subscribes to `workspaces/{wid}/items` as soon as any user is signed in. It doesn't check membership, and errors are swallowed (`() => {}`).
- `functions/joinDemoWorkspace.js` exists and has 6 tests. `functions/index.js` wraps it in `onCall({ enforceAppCheck: true })`. No client calls it yet.
- In real mode `runtime.js` uses the `[DEFAULT]` app, which `model-registry.js` also uses. In emulator mode it uses a separate `outbox` app. App Check is initialized only in `model-registry.js` (`createSdkModel`), so it may not be initialized on that app before the outbox needs it.
- `scripts/seed-emulator.js` seeds emulators only. A real project has no workspace, catalog or items.

## Items (one commit each, after a baseline commit)

### 1. Session module with injected dependencies: `web/session.js`
Put the sign-in and membership logic in a module that takes its Firebase functions as parameters (`signInAnonymously`, `onAuthStateChanged`, `onSnapshot` on a doc ref, the callable), so it can be unit-tested with fakes. `runtime.js` only wires the real SDK into it.

The module exposes a state that the UI reads, plus `signIn()` and `join(role)`:

| state | when | UI |
|---|---|---|
| `loading` | before the first auth callback | "Checking sign-in…" |
| `signedOut` | no user | **Try the demo** button |
| `signingIn` | signIn() in flight | button disabled, "Signing in…" |
| `noMembership` | signed in, member doc missing | **Join as technician** / **Join as reviewer** buttons |
| `joining` | join() in flight | buttons disabled, "Joining…" |
| `member` | member doc `active == true` | "Demo session · technician · workspace demo", plus a **Switch to reviewer/technician** button |
| `inactive` | member doc `active != true` | "Access removed for this session." No join buttons |
| `error` | last action failed | message from the table below; the previous state's buttons stay usable |

- Track membership with `onSnapshot` on `workspaces/{wid}/members/{uid}`. The rules already allow `get` on your own member doc, and a single-doc listener is a get. A live listener also catches revocation and role switches with no polling.
- Subscribe to `items` only while the state is `member`. Unsubscribe when the state leaves `member` and when the uid changes. Keep the existing `fromCache` guard.
- Call `trigger()` on entering `member`, so rows queued before joining start syncing.
- Don't auto-sign-in in any mode. Remove the `signInAnonymously` call from `runtime.js`.
- Auth persistence stays the SDK default for web (local, IndexedDB). After one online sign-in, a reload while offline must still be signed in and able to save on the device.

Error messages (map from the callable's `code`; never show raw server text):

| code | message |
|---|---|
| `functions/resource-exhausted` | "Too many join attempts. Try again in an hour." |
| `functions/unauthenticated` | "Sign-in expired. Click Try the demo again." |
| `functions/failed-precondition`, or `isAppCheckRejection(error)` | `appCheckRejectionStatus` from `app-check.js` |
| `functions/unavailable`, `functions/deadline-exceeded`, or `navigator.onLine === false` | "Joining needs a connection. Saved observations stay on this device." |
| `auth/operation-not-allowed` | "Demo sign-in is not enabled for this project." |
| `auth/network-request-failed` | "Signing in needs a connection." |
| anything else | "Could not join: " + the error code only |

### 2. Wire it in `runtime.js` and `capture.html` / `capture.js`
- Use **one** Firebase app per mode for auth, Firestore and Functions.
- In real mode, call `initializePartWitnessAppCheck(app)` in `runtime.js` before the first callable, because the callable enforces App Check. Don't change `app-check.js` behaviour in real mode.
- Functions: `getFunctions(app)` from `firebase/functions`. It's part of the `firebase` package, so no new dependency. In emulator mode, `connectFunctionsEmulator(functions, "127.0.0.1", 5001)`.
- Add a small session panel to step 3 ("Confirm and save"), above the item picker: a status line, the buttons from the table, and one note: "This demo identity lives in this browser. Clearing site data ends it." Replace the existing `#who` line with it. Use `textContent` and `replaceChildren` only; no `innerHTML`.
- `handle.uid()` keeps its current meaning. Add `handle.session` (state plus actions) and call `onChange` on every state change.
- The Confirm button rule doesn't change except for one thing: when the state is not `member`, the status says why, using the state's text, instead of "Not signed in yet."

### 3. App Check in the Functions emulator
`enforceAppCheck: true` may reject emulator calls that carry no token. Find out how firebase-functions 7.4.0 behaves under the Functions emulator and choose one of these:
- (a) If the emulator skips token verification, add an emulator-only provider in `app-check.js`, gated by `VITE_USE_EMULATORS === "1"`, that supplies a token the emulator accepts. It must not be reachable in a production build. Test that with `VITE_USE_EMULATORS` unset the existing provider choice is unchanged.
- (b) If no client-side option works, don't weaken the callable. Grant membership in the smoke test with the Admin one-off as in M-E2, and say so in the report.

Don't edit `joinDemoWorkspace.js` or remove `enforceAppCheck`. If you think a server change is needed, stop and ask.

### 4. Real-project seed: `scripts/seed-project.js`
- Writes the same workspace doc, catalog `v1` and items as `seed-emulator.js`. Reuse its exported constants; don't copy them. It doesn't create Auth users or member docs.
- Runs only as `node scripts/seed-project.js --project <id> --yes`. It refuses if `--yes` is missing, if `--project` is missing, or if either emulator host variable is set, so it can never mix up the targets.
- Uses Application Default Credentials (`gcloud auth application-default login`). It contains no key files or paths, and it must never be passed a service-account JSON in the repo.
- Idempotent: it uses `set`, and running it twice gives the same result. It refuses to overwrite an item whose `revision` is already higher than the seed value, and prints which ones it skipped.
- Unit-test the argument and refusal logic without a network.
- Add `npm run seed:project -- --project <id> --yes` to `web/package.json`.

### 5. Tests
- `web/session.test.js`, with fakes: every state transition in the table. Revocation (`active` false) moves from `member` to `inactive` and stops the items listener. A role switch goes through `joining` and back to `member` with the new role. A uid change unsubscribes the old member and items listeners. `trigger()` is called on entering `member`. Each error code maps to its message. A second `signIn()` or `join()` while one is in flight does nothing.
- `web/capture.test.js`: the session panel renders each state's text and buttons, and Confirm shows the state's reason when not a member. Extend the mount harness stubs.
- `web/rules.test.js`: add one case, a member `onSnapshot` / `get` of their own doc after `joinDemoWorkspace`-shaped data `{active, role, source}` is allowed, and listing members is still denied. The existing cases must not change.
- Seed argument tests as in item 4.
- `npm test` must pass. Report the counts verbatim in the same format as ME2-REPORT.md.

### 6. Smoke test in the built-in browser pane
Start the emulators with `npm run emulators` (auth, firestore, functions), run `npm run seed`, then `VITE_USE_EMULATORS=1 npm start`. Record each step's result:
1. Fresh profile: the panel shows **Try the demo**, and the item picker is empty.
2. Try the demo → `noMembership`. Join as technician → `member · technician`, and the picker lists item-1 to item-3.
3. Save an observation → Synced.
4. Reload with `navigator.onLine` overridden to false: still signed in, and a save shows "Saved on this device". Restore → Synced.
5. Switch to reviewer → `member · reviewer`.
6. Set `active: false` with the Admin SDK → `inactive` with no reload. A new save is REJECTED "access removed".
7. Say which App Check option from item 3 was used.

## Out of scope
- Google or email sign-in, sign-out, and account linking. Without sign-out the uid only changes if site data is cleared, and that clears the outbox too.
- The Windows `emulators:exec` exit code 2 and orphaned Java processes. That's a separate task. Stop orphans only with the user's approval, as before.
- Any change to `android/`, to the rules except the single test case, or to `joinDemoWorkspace.js`.
- Deploying. The user deploys.

## Manual steps for the user (list these at the end of the report)
1. Firebase console → Authentication → Sign-in method → enable **Anonymous**.
2. Deploying the `joinDemoWorkspace` callable needs the **Blaze** plan.
3. `firebase deploy --only firestore:rules,functions --project <id>`.
4. `gcloud auth application-default login`, then `npm run seed:project -- --project <id> --yes`.
5. App Check: register the web app with reCAPTCHA Enterprise and set `VITE_RECAPTCHA_SITE_KEY` for the hosted build, or use the debug token locally. Don't turn on App Check *enforcement* for Firestore until the hosted build has a working provider.

## Note for M-E3
Any demo user can join as reviewer, and one browser can switch roles. So the approval callable must refuse to approve an observation whose `actorUid` equals the caller's uid. Record that in the report as a requirement for E3.
