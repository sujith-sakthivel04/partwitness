# M-E2.1 report: demo sign-in and joining the demo workspace

## Commits
Baseline `chore: M-E2.1 baseline (add task files)`, then: `38c4803` session module and tests (item 1), `06621c8` emulator-only App Check provider (item 3), `1eec4ec` runtime and capture page wiring (item 2), `3a8189e` seed-project (item 4), `2b5b0b1` rules case (item 5), `4ecad07` panel re-render fix found in the smoke (Deviations 6). No `android/` changes; `joinDemoWorkspace.js`, `functions/index.js` and the rules file are untouched. Items 3 and 2 were committed in that order because the runtime imports the App Check change.

## Acceptance results

### npm test
```
web:        # tests 259  # pass 258  # fail 0  # cancelled 0  # skipped 1
functions:  # tests 6    # pass 6    # fail 0  # cancelled 0  # skipped 0
Script exited successfully (code 0)
```
`npm test` itself exited 0 this time. The 1 skip was already skipped. M-E2 ended at 207 web tests, so this milestone adds 52: session 30, capture +12, seed-project 7, app-check 2, rules +1.

New cases:
- **Session, 30** (`web/session.test.js`, fakes only): loading until the first auth callback, then signedOut; signIn goes signedOut → signingIn → noMembership; join goes noMembership → joining → member and starts the items listener and sync; role switch goes member → joining → member with the new role; revocation moves member → inactive and stops the items listener; a member doc without `active: true` is inactive; trigger fires once per entry into member; a uid change unsubscribes the old member and items listeners and ignores a late snapshot from the old uid; signing out unsubscribes everything; an empty cache snapshot while offline is not a missing membership; the last known membership lets a signed-in reload save offline; member snapshots are remembered per uid; a second signIn or join while one is in flight does nothing; join is ignored when signed out or for an unknown role; 10 error-code cases (`functions/resource-exhausted`, `functions/unauthenticated`, `functions/failed-precondition`, an App Check rejection, `functions/unavailable`, `functions/deadline-exceeded`, `auth/operation-not-allowed`, `auth/network-request-failed`, an unknown code that never shows server text, no code at all); offline maps to the connection message; a failed join keeps the previous buttons usable and clears the error on the next attempt; a failed signIn keeps Try the demo usable; joining offline does not call the server; a failed role switch keeps the items listener; `describeState` rejects an unknown state.
- **Capture, +12** (`web/capture.test.js`): the session panel renders 9 states (loading, signedOut, signingIn, noMembership, joining, member technician, member reviewer, inactive, error with buttons kept); panel buttons call sign-in and join; confirm explains the state when nobody is signed in (two states); an unchanged state does not re-render the buttons. The "not signed in" test now expects "Not signed in. Nothing was saved."
- **Seed project, 7** (`web/seed-project.test.js`): accepts a project id with `--yes`; refuses without `--yes`, without `--project`, or with unknown arguments; refuses when either emulator host variable is set; refuses `demo-` ids and a credentials file inside the repo; planItems writes new items and items at or below the seed revision; planItems skips an item already past the seed and reports it; the script exits 1 with a message before any network call when `--yes` is missing.
- **App Check, 2** (`web/app-check.test.js`): the emulator token is JWT-shaped, expires later and names the placeholder app; a build without `VITE_USE_EMULATORS` leaves the emulator provider out of the bundle, and with it the provider is present (two real `vite build` runs into a temp directory).
- **Rules, +1** (`web/rules.test.js`, 40 in total): a member with `{active, role, source}` can `get` and `onSnapshot` their own member doc, and still cannot list members or read another member's doc. The existing cases are unchanged.

### Build and greps
- `npm run build`: exit 0.
- `git grep innerHTML` over `web/`: empty.
- `PREFER_` and `getGenerativeModel`: only in `web/model-registry.js`.
- Key and UUID shapes: no hits outside the existing detector test and reports. The plain build's `dist` contains no `emulator-app`.

### Item 3: App Check in the Functions emulator
Option (a). firebase-functions 7.4.0 under the Functions emulator sets `skipTokenVerification`, so it decodes tokens without verifying them (`checkAppCheckToken` in `firebase-functions/lib/common/providers/https.js`). It still returns "missing" with no `X-Firebase-AppCheck` header, which `enforceAppCheck: true` then rejects. `app-check.js` now has an emulator-only provider that returns an unsigned JWT-shaped placeholder. It is chosen only by an inline `import.meta.env.VITE_USE_EMULATORS === "1"` check, so a build without the flag drops the branch (the app-check test proves both ways). Real-mode provider choice is unchanged. The callable was not weakened.

### Smoke test (built-in browser pane, emulators from `npm run emulators`, `npm run seed`, `VITE_USE_EMULATORS=1 npm start`)
I cleared the site's IndexedDB and localStorage first.
1. Fresh profile: "Not signed in." with **Try the demo**; the item picker had only "Choose an item…".
2. Try the demo: "Signed in. Choose a role to join the demo workspace." with both join buttons. Join as technician (through the Functions emulator): "Demo session · technician · workspace demo", and the picker listed item-1 to item-3 at revision 7.
3. Saved an observation on item-1: chip **Synced**.
4. Reloaded: still signed in as the same member, and the item picker showed the cached items immediately. With `navigator.onLine` overridden to false, saved on item-2: **Saved on this device** and it stayed that way across a timer tick. Restored: **Synced**.
5. Switch to reviewer: "Demo session · reviewer · workspace demo", with a **Switch to technician** button.
6. Set `active: false` on the member doc with the Admin SDK: the panel changed to "Access removed for this session." with no buttons and no reload. A new save on item-3: **Not synced: access removed. Kept on this device.** with Retry and Export JSON.
7. App Check option (a), above.

I stopped the emulators and the dev server afterwards, and the Java process left by the final `npm test`.

## Deviations
1. **The smoke is not a full offline test.** The pane has no network switch, and `navigator.onLine` can't be overridden before a reload. Step 4 therefore reloaded online and then overrode `onLine`. A reload with no network at all was not exercised in a browser. What it relies on is covered by unit tests: the stored membership hint, and the rule that an empty cached snapshot is not a missing membership.
2. **Added a membership hint in localStorage** (`partwitness-member-hint`, last known `{active, role}` for the uid). Without it an offline reload shows no member doc (the cache is empty) and would drop to `noMembership`. The server's member doc stays the authority, and the hint is overwritten by every server snapshot.
3. **After a successful join the panel stays on "Joining…"** until the member doc shows the requested role. Otherwise it flashed the old role (or `noMembership`) between the callable returning and the listener firing. If the listener never delivers, the panel would stay on "Joining…".
4. **Sync is held until the user is a member.** The 5 s timer and the online event only run the worker while the session is `member` or `inactive` (including an error shown over those). A save from an `inactive` session is still allowed and ends REJECTED "access removed", as step 6 requires. Rows queued by someone who never joined cannot sync at all, which matches "start syncing on entering member".
5. **The Confirm status change is narrower than the table suggests.** Only the "no uid" case now shows the session state's text ("… Nothing was saved."). A signed-in user in any state, including `inactive`, can still save, because the item picker is what gates a user who never joined.
6. **Extra commit `4ecad07`.** The 5 s timer re-rendered the session buttons, which made a click land on a stale button during the smoke. The panel now re-renders only when its text, buttons or state change, with a test.
7. **`scripts/seed-emulator.js` was edited** to export `workspaceDoc`, `catalogDoc`, `partDocId` and `itemDoc`, which `seed-project.js` reuses with the existing constants. The emulator seed's output is unchanged (re-run in the smoke).
8. **`seed-project.js` has not been run against a real project.** There are no credentials here, so only its argument checks, the item plan and the `--yes` refusal are tested. The write path is untested. It also checks that the project id is shaped like a real one and refuses `demo-` ids.
9. **Real mode was not exercised in a browser.** The smoke ran in emulator mode only. The real-mode path (default app from `.env.local`, App Check from `model-registry.js` plus the call in `runtime.js`, the deployed callable) is unverified until you deploy.
10. **Items listener errors are still swallowed** (`() => {}`), as before. Membership gating makes them rare, but a failure there shows nothing.
11. **The rules test needed a cache-aware check.** A listener on the members collection first fires a cache-only snapshot, so the test ignores `fromCache` snapshots and waits for the server error.

## Manual steps for you
1. Firebase console → Authentication → Sign-in method → enable **Anonymous**.
2. Deploying the `joinDemoWorkspace` callable needs the **Blaze** plan.
3. `firebase deploy --only firestore:rules,functions --project <id>`.
4. `gcloud auth application-default login`, then `npm run seed:project -- --project <id> --yes` (from `web/`).
5. App Check: register the web app with reCAPTCHA Enterprise and set `VITE_RECAPTCHA_SITE_KEY` for the hosted build, or use the debug token locally. Don't turn on App Check enforcement for Firestore until the hosted build has a working provider.

## Requirement for M-E3
Any demo user can join as reviewer, and one browser can switch roles. The approval callable must therefore refuse to approve an observation whose `actorUid` equals the caller's uid.
