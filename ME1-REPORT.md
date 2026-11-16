# M-E1 report: Firestore rules, emulator tests, seed script

## Commits
Baseline `5092e6c` (CLAUDE.md), then one per item: `22b73b2` config and devDependencies, `4883770` rules, `a81ea61` rules tests, `b7b87a0` seed script, `ffc1a6e` joinDemoWorkspace. No `android/` changes.

## Acceptance results

### npm test
`npm test` (in `web/`) starts the Firestore emulator with `firebase emulators:exec`, then runs `node --test` and the functions test.

```
web:        # tests 148  # pass 147  # fail 0  # cancelled 0  # skipped 1
functions:  # tests 6    # pass 6    # fail 0  # cancelled 0  # skipped 0
Script exited successfully (code 0)
```

The 1 skipped test was already skipped before this milestone. Of the 148 web tests, 34 are the new rules tests (`web/rules.test.js`); the other 114 are the earlier tests, unchanged. `npm run test:unit` runs the earlier tests only, with no emulator.

This run used a temporary config on ports 8380/9450 (see Deviations 5). The project's `firebase.json` was not what ran, but the rules file, tests and commands are identical.

### Rules test cases (34)
- active member reads item, decision, catalog part and observation
- cross-workspace read denied
- non-member denied
- unauthenticated denied
- inactive member denied
- member can get only own member doc, and cannot list
- receipts have no client access
- baseRevision = current is allowed
- reviewer role is allowed
- baseRevision = current + 1 denied
- negative baseRevision denied
- non-integer baseRevision denied
- forged actorUid denied
- opId field not matching document id denied
- unknown extra key denied
- missing required key denied
- receivedAt not equal to request.time denied
- wrong catalogVersion denied
- oversized fields denied (manufacturer, partNumber, revision, tokenRefs)
- bad enum values denied (matchResult, engine)
- non-member and inactive member denied
- member with a role other than technician or reviewer denied
- create in another workspace denied
- update and delete of an observation denied
- crop with its observation in one batch is allowed
- oversized crop denied
- redacted false denied
- extra key and non-bytes jpeg denied
- forged crop actorUid denied
- crop without parent observation denied
- crop for an observation that already exists denied
- crop id other than 'crop' denied
- crop cannot be read, updated or deleted
- items, decisions, receipts, members and catalog are not client-writable

### joinDemoWorkspace tests (6, `functions/joinDemoWorkspace.test.js`)
- grants technician in the demo workspace
- grants reviewer in the demo workspace
- refuses any other workspace id and creates nothing
- refuses roles other than technician or reviewer
- requires auth and App Check
- rate-limits per uid and resets after the window

### Emulator start/stop
```
cd web
npm run emulators        # firebase emulators:start --only auth,firestore,functions --project demo-partwitness; Ctrl+C stops it
npm run seed             # with the emulators running; needs FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
npm test                 # starts and stops its own Firestore emulator
```
The seed script was verified once against Auth + Firestore emulators: `seeded {"users":2,"parts":12,"items":3}`.

### Keys and tokens
`git grep -Ei "AIza|api[_-]?key|secret|token|password|C:\\"` over `firebase.json`, `firestore.rules`, `firestore.indexes.json`, `scripts/`, `functions/` and `web/rules.test.js` returned no matches. Seed users are created in the Auth emulator without passwords.

### Line counts
| File | Lines |
|---|---|
| firestore.rules | 111 |
| firestore.indexes.json | 4 |
| firebase.json | 16 |
| web/rules.test.js | 294 |
| scripts/seed-emulator.js | 75 |
| functions/index.js | 9 |
| functions/joinDemoWorkspace.js | 37 |
| functions/joinDemoWorkspace.test.js | 64 |

### get() budget
Observation create: 2 get() calls (member doc, item doc). Crop create: 3 (member doc, `exists` parent, `getAfter` parent). Reads: 1. The member get() is shared by `active` and the role check and is cached, so it counts once. The limit is 10.

## Deviations
1. **Extra dependencies, approved by the user.** `firebase-admin` 14.5.1 (web devDependency, for the seed script) and `firebase-functions` 7.4.0 (with `firebase-admin`, in `functions/package.json`). The task allowed only firebase-tools and rules-unit-testing.
2. **firebase-tools pinned to 14.27.0, not 15.x.** Version 15 refuses to run on Java 17, which is what this machine has. 14.27.0 runs on Java 17 but prints a notice that Java below 21 will be dropped. **@firebase/rules-unit-testing is pinned to 5.0.0** because 6.0.0 needs firebase ^13 and the repo uses 12.19.0.
3. **Rules limits.** Firestore rules have no loops, so the element types inside `tokenRefs` are not checked. Only "is a list, at most 80 entries" is enforced. The int type and range of `tokenRefs` entries must be validated server-side.
4. **Judgement calls on the spec.** "role must be technician or reviewer" is checked on the member doc's role, not on an observation field. Observations require all keys (`hasAll` as well as `hasOnly`). Crops cannot be read by clients, since the spec says create only. The parent observation must not exist before the batch (`!exists`) as well as exist after it (`getAfter`), so a crop can't be attached to an old observation. The allowed observation keys are: actorUid, opId, receivedAt, baseRevision, catalogVersion, manufacturer, partNumber, revision, tokenRefs, matchResult, engine.
5. **`npm test` now needs the Firestore emulator and Java.** `npm test` is wrapped in `firebase emulators:exec`, so plain `node --test` fails on the rules tests. Orphan emulator processes from my own runs piped through `head` are holding ports 8080, 9150 (PID 36140) and 8180 (PID 33500). The kill was denied by the permission classifier, so I did not work around it. Until they are stopped, `npm test` fails with "port taken". I ran the final verification on ports 8380/9450 with a temporary config in the scratchpad.
6. **App Check enforcement is not exercised by tests.** The callable sets `enforceAppCheck: true`, and the handler also refuses requests without `request.app`. The emulator tests cover only the handler check. The `enforceAppCheck` option is not visible in the function's emitted endpoint metadata, so it has been reviewed in code only.
7. **Seed script location.** `scripts/seed-emulator.js` imports `firebase-admin` through `createRequire` from `web/node_modules`, because the repo root has no `package.json`. It refuses to run unless both emulator host variables are set.
8. **Added `.gitignore`.** The repo root had none. It now ignores `node_modules/` and `*-debug.log`.
