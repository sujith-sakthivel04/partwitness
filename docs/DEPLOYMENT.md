# Deployment and hosted verification

Generic on purpose: it names variables and settings, never project ids, keys or tokens. Each item is marked **verified** (checked in this repository, on the emulator stack, or read from the Firebase / Google Cloud console or the hosted site on 2026-11-28, with how) or **unverified** (not checked).

**Status, 2026-11-28:** Hosting is deployed to the hosted test project. Firestore rules were not redeployed by this release, and the data was not reseeded. Last full local run: 1178 tests, 1177 passed, 0 failed, 1 skipped (a pre-existing skip); lint clean; production build clean.

Use a **test project** for every hosted check below, never real data. The hosted demo writes real documents (an anonymous user and a member document on every visit; saved observations; approvals), and a private or incognito window does not isolate them.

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
| Register the web app for App Check with reCAPTCHA Enterprise (a score-based Website key allowing only the hosted domains, domain verification on) | **verified** (console, 2026-11-28: the web app is registered; the key registered there matches the key in the build) |
| Enforce App Check for Firestore and for Firebase AI Logic, after a monitoring period with unenforced metrics | **partly**: Firebase AI Logic is enforced and a validated cloud answer was obtained with it (hosted run, 2026-11-28); Firestore and Authentication are in monitoring only, NOT enforced (console read). Enforce Firestore only after the verified-request share is clean |
| Do **not** ship a debug token: none in the build, none in tracked files, none in `.env.example` values | **verified** (verify check "no key shapes, UUID shapes or local paths"; `dist/` scan) |
| Debug tokens, if you need one for a test device, are registered in the console against that device and deleted afterwards | **verified** (console, 2026-11-28: no debug token listed after the owner revoked them) |
| An automation browser can fail the reCAPTCHA exchange | **observed**: a headless Chrome run on the hosted site got an App Check HTTP 403 and the SDK throttled itself for a day (a warning in the console, handled by the page). The owner's real Chrome and phone obtained tokens. A visitor whose browser fails the check cannot get a cloud second opinion (the page says so); the local assessment, OCR and saving are unaffected |

## 3. API key restrictions (Google Cloud console > APIs & Services > Credentials)

Read-only check of the console, 2026-11-28 (nothing changed):

- Application restriction: HTTP referrers. **Done and verified (2026-11-28):** the browser key now allows only the two Firebase Hosting origins and `http://localhost:5173/*` (remove the localhost entry when local testing against this project ends). Checked from the shell with different Referer headers: the three allowed origins reach the API, any other origin or no referer gets `API_KEY_HTTP_REFERRER_BLOCKED`. The hosted page loaded with no console error and its key-bearing calls returned 200. A fresh anonymous sign-in, App Check exchange and cloud call were not re-run after the change (no new demo user or cloud request was created for this check).
- API restrictions: **done and verified (2026-11-28)**: trimmed from 25 APIs to the six the web app calls: Identity Toolkit, Token Service, Cloud Firestore, Firebase Installations, Firebase App Check and Firebase AI Logic (the app's content-security-policy lists exactly those hosts). The Gemini API itself is not on the key. A request for a removed API (Cloud Logging) is refused with `API_KEY_SERVICE_BLOCKED`. If a feature is added that calls another Google API, add it here.
- The web API key is public by design; the restrictions above and App Check are what protect it.

## 4. Firebase Authentication

| Item | Status |
|---|---|
| The app uses anonymous sign-in only; Auth is initialised without the popup/redirect resolver, so no Google `api.js` or auth iframe is loaded | **verified** (production build under the CSP: hosts contacted were only the app origin and the emulators) |
| Enable the **Anonymous** provider | **verified** (console, 2026-11-28: the only provider, enabled) |
| Authorized domains: the hosted domain only, remove unused ones | **verified** (console, 2026-11-28: the two Firebase Hosting domains and `localhost`; remove `localhost` once local testing against this project is finished) |
| Quota for anonymous sign-ups and the daily limits shown to users (`resource-exhausted` message) | **unverified** |

## 5. Firebase AI Logic (hybrid inference)

| Item | Status |
|---|---|
| Local route is `ONLY_ON_DEVICE` and only receives the private payload; cloud-capable routes only receive the shareable payload (allowlisted tokens, no crop); no tools on any model | **verified** (`privacy.test.js`, `cloud-boundary.test.js`, verify check) |
| Cloud budget for this release: ONE generation attempt of up to 30 s, no app retry, a timeout, cancel or Reset is final | **verified** (`resilience.test.js`, `cloud-deadline.test.js`, `capture.test.js`). The earlier 8 s x 2 policy still exists in `resilience.js`, unused by the page. With `?debug=1` an App Check token check of up to 10 s runs first (see section 11) |
| Enable Firebase AI Logic with the **Gemini Developer API** in the console, and use the same project as the web app | **verified** (console, 2026-11-28: enabled, "at no cost"; the Gemini API is enabled in the project) |
| Model for `VITE_CLOUD_MODEL`: **`gemini-3.5-flash-lite`**, listed as supported on the Gemini Developer API with billing not required (Firebase AI Logic documentation) | **verified**: hosted runs on 2026-11-28 returned validated `in_cloud` results (HTTP 200, about 2.5 s, twice), and the owner confirmed it works on a real phone. Not a reliability measure. The previous model, `gemini-3.8-flash`, hit its free-tier limit (20 requests a day) and then gave a no-response timeout |
| Quotas: free tier for `gemini-3.5-flash-lite`: 500 requests a day, 15 a minute, 250,000 input tokens a minute (quota dashboard, read-only, 2026-11-28). The app names a usage-limit (HTTP 429) or service error, offers no immediate retry, never invents a reset time, and keeps the local assessment | **verified** (behaviour in tests; limits from the dashboard). Google's rate-limit page says daily request quotas reset at midnight Pacific time. Successful requests count against the daily quota (whether failed attempts also count was not verified), and the quota is shared by every visitor |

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

Run on the hosted site on 2026-11-28 with the owner's Nano-capable desktop Chrome (and a headless Chrome with the model API removed for the Nano-unavailable path). Results:

1. **Verified**: pages return 200 and the headers are present; the Content-Security-Policy is still **report-only**, and no console error or `[Report Only] Refused to` line was captured in the real Chrome runs (the browser tooling used may not surface report-only violations, so a person with DevTools open is still worth one look).
2. **Verified**: the header shows **Technician**; the Worn fixture read by OCR (7 tokens) and by Nano (validated, `on_device`); with no on-device API the manual form is filled from the OCR text and labeled "Read from OCR text (no model)".
3. **Verified**: **Demo item 6** (the designated smoke-test record) was chosen with the fixed dropdown and **Confirm observation** reached **Synced**; "Open in Review" opened that observation (engine `on_device`, AMBIGUOUS, pending). One real observation now exists on item 6.
4. **Verified**: the header switches to **Reviewer**; the seeded "another user" observation on item 5 was approved once (item version 7 to 8; a decision record was written). The Approve buttons of the saved observation of the same visitor stay disabled ("a different reviewer must approve it"). Items 1 to 4 were not touched. Do NOT reseed over these.
5. **Not re-run on the hosted site in this release** (offline behaviour is covered by tests and was verified earlier on the emulator stack).
6. **Verified once**: **Ask for a second opinion** showed the redacted tokens 0 to 5 (serial excluded, crop not sent) and sent nothing until **Send**; one request returned a validated `in_cloud` answer that agreed with the local assessment. It did not replace, approve or change the saved observation (still `on_device`).
7. **Owner-verified on a real phone and on desktop** (reported by the owner, not independently observed): the Nano-unavailable explanation with the Nano-only controls hidden, OCR and manual entry still available, a cloud second opinion that returned `in_cloud` with the expected Rev B / Rev 8 ambiguity, the Item dropdown fixed on phone and desktop, and desktop Nano interpretation working. The Nano controls must stay hidden where the capability is missing.
8. **Not run** in this release (earlier local scores are in the audit report). (Item 7 above is the owner phone check; Lighthouse was the original item 7 and is item 8 here.)

## 10. Rollback

- Hosting: Firebase console > Hosting > release history > **Roll back** to the previous release (instant); or `firebase hosting:clone` the previous version. **Unverified** (needs a hosted project).
- CSP blocks something it should not (after the switch): rename the header key back to `Content-Security-Policy-Report-Only` in `firebase.json` and redeploy hosting; the other headers are unaffected. **Unverified.**
- Rules: keep the previous `firestore.rules` in git; redeploy it with `firebase deploy --only firestore:rules`. **Unverified.**
- Close the demo without a redeploy: set `config/demo.joinOpen` to `false` (joins and role switches are denied; reads continue). **Verified** in the rules tests.
- If the cloud route misbehaves: unset `VITE_CLOUD_MODEL` and rebuild (the cloud route then refuses to start; the on-device and manual paths are unaffected), or turn off enforcement or the API in the console. To go back to the previous model, set `VITE_CLOUD_MODEL` to its name, rebuild and redeploy Hosting (a copy of the previous build was kept privately).

## 11. Known limitations (documented, NOT fixed)

- **Storage provenance of OCR-seeded entries.** When the on-device model is unavailable, the manual form is pre-filled from the OCR text. The page says so ("Read from OCR text (no model)", and "Entered manually" only after a real input in the form; a restored draft is labeled as restored). But a confirmed observation of such a draft is still **stored with `engine: "manual"`**: the observation schema and `firestore.rules` allow only `barcode`, `on_device`, `in_cloud` and `manual`, and this release does not change either. A reviewer reading the stored record therefore cannot tell a typed entry from a confirmed OCR-seeded one. The fix is an additional engine value (for example `ocr`) in the schema, the rules and `buildObservation`, which needs its own decision and a rules deployment. **Unresolved.**
- **Cloud budget and the debug check.** The cloud second opinion makes ONE generation attempt of up to 30 s with no app retry. With `?debug=1` an App Check token check of up to 10 s runs first, then the generation attempt, then the 0.75 s cleanup wait after an abort: up to about 40.8 s in all, not 30 s. Outside `?debug=1` there is no token check and no fetch observation. Cancel and Reset end a run during the token check without starting a generation.
- **On-device answer after a cloud failure.** With a Nano-capable browser, the SDK answers from the on-device model when the cloud call fails. The page does not show that as a second opinion and says the cloud request did not work, but without `?debug=1` it cannot say why (usage limit, service error, no token). With `?debug=1` the diagnostics panel records the HTTP status and the server's error status.
- **Free-tier quota.** 500 cloud requests a day for the whole project (15 a minute), shared by every visitor (whether failed attempts also count was not verified). A busy demo can exhaust it; raising it needs a billing decision that was not made.
- **Manufacturer from OCR.** The first OCR word is no longer taken as the maker. A manufacturer from plain OCR (the no-model form and the correction of a model's wrong maker) must be a catalog manufacturer (exactly, or within one edit for words of 4 or more letters), found on the line directly above the first P/N or REV field (then the line above that), and a catalog-supported maker chosen by the model is never replaced. A maker that is not in the catalog is left empty for the person. Regression tests reproduce the recorded phone-photo cases from their OCR word texts. The three phone photos were rechecked in a browser after that fix (2026-11-28, owner-uploaded, one run each, local stack, Nano, no cloud request), with mixed results: the level photo timed out cold, then its built-in single retry validated ACME / PSU-0X4F-750 / C with a unique catalog match; the tilted photo's model reply was rejected by validation, so the form was seeded from OCR (maker ACME, but part number and revision were OCR misreads and there was no catalog match); the package label validated as an all-Unreadable abstention with nothing invented (the manual editor now stays available after such an outcome). No noise word was used as a maker in any of them. One run each: not an accuracy measure.
- **API key restriction** (section 3) is applied (six APIs, three referrers) and was re-tested end to end afterwards (2026-11-28, fresh normal Chrome profile on the hosted site with `?debug=1`, on-device API absent as on a phone): anonymous sign-in settled to Technician in about 5 s; the Worn fixture was read by OCR; ONE cloud second opinion through the consent dialog gave HTTP 200 with the production App Check header present (attestation ok), a validated answer with source `in_cloud` (2.6 s), agreeing with the local assessment and offering ACME PSU-0X4F-750 Rev B and Rev 8 (AMBIGUOUS). No retry, no Confirm observation, no approval, no console error.
- **Downloadable on-device model: fixed and verified (2026-11-28).** The cloud second opinion no longer waits for the on-device model. When Chrome reports the model as downloadable or downloading (as in a fresh profile), the page seeds the local assessment from the OCR text (labeled "Read from OCR text (no model)"), so **Ask for a second opinion** is available after OCR through the same preview and explicit consent; **Prepare model** stays available, and **Interpret tokens** stays off until the model is prepared. Verified on the hosted site in a fresh normal Chrome profile with the on-device API untouched (availability "downloadable"): sign-in to Technician in about 4 s, Worn read by OCR, ONE consented request: HTTP 200, App Check header present, validated, source `in_cloud` (2.7 s), agreeing with the local assessment and offering Rev B and Rev 8 (AMBIGUOUS). Nothing was sent before Send; no retry; no save, approval or reseed.
- **Manual editor.** After any interpretation outcome (including a validated proposal whose fields are all Unreadable) the capture page offers "Edit or enter the fields manually". Opening it does not change the route label or the model's recorded result; only a real edit makes the fields "Entered manually".
- **Phones.** On a real phone the cloud second opinion worked (owner-confirmed) while Prepare model and Interpret tokens are unavailable, as expected: phone browsers do not expose Chrome's on-device model. The page detects this by capability, not by screen size or user agent.
- **Headless / automation browsers** can fail the reCAPTCHA exchange (App Check 403 and a throttle), see section 2.
- **Content-Security-Policy is report-only**, not enforcing (section 8).
