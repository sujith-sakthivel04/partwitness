# Deploy checklist (nothing here has been deployed)

Generic on purpose: it names variables and settings, never project ids, keys or tokens. Each item is marked **verified** (checked in this repository or on the emulator stack, with how) or **unverified** (needs the Firebase / Google Cloud console or a hosted test project).

Use a **test project** for every hosted check below, never real data.

## 1. Production build and environment

| Item | Status |
|---|---|
| `npm run verify` in `web/` passes: tests, production build, no `innerHTML`, SDK modes only in `model-registry.js`, no key shapes or local paths in tracked files, no secrets tracked, `firestore.rules` unchanged | **verified** (last run: all 7 checks passed) |
| Variables the build reads (names only): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_RECAPTCHA_SITE_KEY`, `VITE_CLOUD_MODEL`, optional `VITE_WORKSPACE_ID` (default `demo`) | **verified** (grep of `import.meta.env` in `web/`) |
| `VITE_USE_EMULATORS` must be **unset** for the production build (it switches Auth and Firestore to the emulator hosts) | **verified** (read in `web/outbox/runtime.js`); **unverified** that your build machine leaves it unset |
| `VITE_APPCHECK_DEBUG_TOKEN` must be **unset** for the production build | **verified** that the code reads it only under `import.meta.env.DEV` and that the built `dist/` holds no token; **unverified** on your build machine |
| `VITE_CLOUD_MODEL` names an explicit model (the app refuses to start the cloud route without one) | **verified** (`model-registry.js`); the value to use is **unverified** (section 5) |
| Build output has no API key beyond the public Firebase web config | **verified** (key-shape scan of `web/dist`: one public web key, nothing else; the other matches were binary data inside the Tesseract wasm) |
| `npm audit --omit=dev`: 4 "high" advisories, all in `@grpc/grpc-js` via `firebase` | **verified, not applicable to the browser**: the browser bundle does not contain `@grpc/grpc-js` (only an option name matches). The suggested "fix" is a downgrade to `firebase@9`, which is not recommended. Re-check when `firebase` updates |

## 2. App Check

| Item | Status |
|---|---|
| Production provider is reCAPTCHA Enterprise (`VITE_RECAPTCHA_SITE_KEY`); with no key set the app uses a provider that fails closed | **verified** (`web/app-check.js`) |
| Register the web app for App Check with reCAPTCHA Enterprise; create the site key for the hosted domain only | **unverified** (console) |
| Enforce App Check for Firestore and for Firebase AI Logic, after a monitoring period with unenforced metrics | **unverified** (console) |
| Do **not** ship a debug token: none in the build, none in tracked files, none in `.env.example` values | **verified** (verify check "no key shapes, UUID shapes or local paths"; `dist/` scan) |
| Debug tokens, if you need one for a test device, are registered in the console against that device and deleted afterwards | **unverified** (process) |

## 3. API key restrictions (Google Cloud console > APIs & Services > Credentials)

All **unverified** (console):

- Application restriction: HTTP referrers, listing only the hosted origin(s) (and the Firebase default domains if you use them). Do not add `localhost` to the production key.
- API restrictions: only the APIs the app calls: Identity Toolkit, Token Service (Secure Token), Cloud Firestore, Firebase Installations, Firebase App Check, Firebase AI Logic (the Gemini Developer API endpoint), and reCAPTCHA Enterprise if used.
- The web API key is public by design; the restrictions above and App Check are what protect it.

## 4. Firebase Authentication

| Item | Status |
|---|---|
| The app uses anonymous sign-in only; Auth is initialised without the popup/redirect resolver, so no Google `api.js` or auth iframe is loaded | **verified** (production build under the CSP: hosts contacted were only the app origin and the emulators) |
| Enable the **Anonymous** provider | **unverified** (console) |
| Authorized domains: the hosted domain only, remove unused ones | **unverified** (console) |
| Quota for anonymous sign-ups and the daily limits shown to users (`resource-exhausted` message) | **unverified** |

## 5. Firebase AI Logic (hybrid inference)

| Item | Status |
|---|---|
| Local route is `ONLY_ON_DEVICE` and only receives the private payload; cloud-capable routes only receive the shareable payload (allowlisted tokens, no crop); no tools on any model | **verified** (`privacy.test.js`, `cloud-boundary.test.js`, verify check) |
| Cloud budget: 8 s per attempt, two attempts, a timeout is final | **verified** (`resilience.test.js`, `cloud-deadline.test.js`) |
| Enable Firebase AI Logic with the **Gemini Developer API** in the console, and use the same project as the web app | **unverified** (console) |
| Pick the model name for `VITE_CLOUD_MODEL` from the currently supported list; test it once from the hosted test project with a synthetic label only | **unverified** |
| Quotas: the Gemini Developer API free tier has rate limits; the app shows a calm failure with Try again, and the local assessment is never lost | **verified** (behaviour, in tests); the actual quota for your project is **unverified** |

## 6. Spark (no billing) implications

All **unverified**, check in the console before relying on them:

- Firestore on Spark: daily read/write/delete quotas. The app's reads per page load are small (capture: about 8 documents; review: roughly 40, an estimate from the listeners, with the 21-part catalog), but the review desk listens to whole collections with no limit, so a large demo dataset would use quota faster.
- Firebase Hosting on Spark: storage and transfer limits; the build is about 9 MB (6.7 MB of it is the OCR engine and language data).
- Firebase AI Logic with the Gemini Developer API is usable on Spark within its free limits; models served through other backends may require Blaze.
- No Cloud Functions are used (membership is written directly under the rules), so no Blaze requirement from functions.

## 7. Firestore rules and indexes

| Item | Status |
|---|---|
| Rules tests pass against the emulator: default deny (unknown paths, collection-group reads), self-join and kill switch, role switch, revision-checked approve, self-approval block, field allowlists, size limits | **verified** (`web/rules.test.js`, run by `npm test`) |
| `firestore.rules` is unchanged since the last milestone | **verified** (verify check) |
| `firestore.indexes.json` is complete: the app runs only whole-collection and single-document reads, no `where` / `orderBy`, so no composite index is needed | **verified** (grep of the web sources) |
| Deploy rules and indexes to the test project first (`firebase deploy --only firestore`) and run the rules tests' scenarios by hand once | **unverified** |
| Seed the catalog and items in the test project with `npm run seed:project` (reads the project from your environment; never run it against real data) | **unverified** |
| `config/demo` has `joinOpen: true` while the demo should accept new visitors; set it false to close joining | **verified** (rules tests); the live value is **unverified** |

## 8. Hosting configuration and headers

`firebase.json` now has a `hosting` block (public folder `web/dist`) with these headers on every response: **Content-Security-Policy-Report-Only** (the policy below, sent in report-only mode for the first hosted deploy: the browser reports violations in its console and blocks nothing), X-Content-Type-Options, Referrer-Policy, X-Frame-Options (still enforced: framing stays blocked), Permissions-Policy; hashed assets get a one-year immutable cache. **Prepared, not deployed.** `web/hosting-headers.test.js` pins this: exactly one CSP header, report-only, with every other header present.

Content-Security-Policy directives and why:

| Directive | Value | Why |
|---|---|---|
| `default-src` | `'self'` | everything else is closed unless listed |
| `script-src` | `'self' 'wasm-unsafe-eval'` plus the two reCAPTCHA script paths | the app's own scripts; Tesseract's WebAssembly needs `wasm-unsafe-eval` (without it OCR never finishes); reCAPTCHA Enterprise for App Check |
| `worker-src` | `'self' blob:` | the OCR worker is loaded from the app's own origin |
| `style-src` | `'self'` | no inline styles or `<style>` blocks exist; styles are set through the CSSOM |
| `img-src` | `'self' data: blob:` | fixtures, `blob:` previews and the redacted crop |
| `font-src` | `'self' data:` | fonts are served from the app |
| `connect-src` | `'self'`, `firestore`, `identitytoolkit`, `securetoken`, `firebaseappcheck`, `firebasevertexai` (AI Logic), `firebaseinstallations` (`*.googleapis.com` hosts, listed exactly), reCAPTCHA | the Firebase SDKs' calls |
| `frame-src` | reCAPTCHA only | App Check challenge frame |
| `object-src` `'none'`, `base-uri` `'self'`, `form-action` `'self'`, `frame-ancestors` `'none'` | | hardening; `X-Frame-Options: DENY` repeats the framing rule for old browsers |

How it was verified: `node scripts/csp-check.mjs` builds the app against the emulators, serves it with this exact directive string (read from `firebase.json` by `scripts/csp-headers.mjs`, and always served as **enforcing**, so a violation blocks and shows up exactly as it will after the switch), opens all four pages in headless Chrome, runs a real OCR read (the wasm worker) and opens the second-opinion dialog, and fails on any CSP violation or any host other than the app and the two emulators. Result: **0 violations**. The same check fails when `'wasm-unsafe-eval'` is removed, so it can fail. **Verified on the emulator stack; unverified against real Google hosts** (the real reCAPTCHA and AI Logic traffic is not exercised there).

**First deploy: report-only (current state of `firebase.json`).** After deploying hosting to the test project, do a full run (sign-in, OCR, a second opinion if AI Logic is on, App Check) and read the browser console and Network tab for any `[Report Only] Refused to ...` line, for a day or longer if others use it. Status: **unverified** until run on a hosted project.

**Switch to enforcing (do this only after a clean report-only period):**

1. In `firebase.json`, change the key `"Content-Security-Policy-Report-Only"` to `"Content-Security-Policy"`. Leave the value (the directive string) exactly as it is, and leave every other header.
2. Run `node scripts/csp-check.mjs` (emulator stack up): it must still report 0 violations and no unexpected host. It accepts either key name, so it needs no change.
3. Run `npm test` in `web/`: `web/hosting-headers.test.js` expects the report-only name, so update its first test to expect `Content-Security-Policy` in the same commit (the other tests pass unchanged).
4. Redeploy hosting to the test project, repeat the smoke test in section 9 with DevTools open, and confirm the response header is now `Content-Security-Policy` and the console shows no `Refused to` line.
5. Only then deploy to the real hosting site. Rollback: change the key back to `...-Report-Only` and redeploy (see section 10).

Permissions-Policy turns off camera, microphone, geolocation, payment, USB, serial and Bluetooth. The capture page uses a file input, not the camera API. **Verified** by reading the code; **unverified** that you do not later add camera capture.

## 9. Post-deploy smoke test (hosted test project)

All **unverified** until run:

1. Open the hosted URL in a fresh profile: the overview loads, no console errors, response headers present (check with DevTools > Network); while the policy is report-only, no `[Report Only] Refused to` lines either.
2. Capture: header shows **Technician** within a few seconds; load a sample, the OCR reads it; if the model is unavailable the manual form is filled from the OCR text.
3. Choose **Demo item 1**, press **Confirm observation**: status reaches **Synced**; the document exists in the test project.
4. Review: the header switches to **Reviewer**; the item lists; approve one of the **seeded** observations (your own capture cannot be approved by you: that is the rule).
5. Offline: switch the browser offline, load a label, confirm: it saves on the device and syncs when back online.
6. Second opinion (only if AI Logic is enabled): **Ask for a second opinion** shows what would be shared and sends nothing until **Send**; the result or a calm failure appears.
7. Run Lighthouse once on the hosted URL; compare with the local scores in the audit report.

## 10. Rollback

- Hosting: Firebase console > Hosting > release history > **Roll back** to the previous release (instant); or `firebase hosting:clone` the previous version. **Unverified** (needs a hosted project).
- CSP blocks something it should not (after the switch): rename the header key back to `Content-Security-Policy-Report-Only` in `firebase.json` and redeploy hosting; the other headers are unaffected. **Unverified.**
- Rules: keep the previous `firestore.rules` in git; redeploy it with `firebase deploy --only firestore:rules`. **Unverified.**
- Close the demo without a redeploy: set `config/demo.joinOpen` to `false` (joins and role switches are denied; reads continue). **Verified** in the rules tests.
- If the cloud route misbehaves: unset `VITE_CLOUD_MODEL` and rebuild (the cloud route then refuses to start; the on-device and manual paths are unaffected), or turn off enforcement or the API in the console.
