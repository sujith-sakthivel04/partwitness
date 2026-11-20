# DESIGN report: the PartWitness frontend redesign

## Commits
Baseline `ba8dd28` (task file), then: `8abc26e` item 0 (`docs/design-plan.md`, written and reviewed against the template tells before any code), `7cbe9ab` item 1 (tokens, local fonts, base styles, shell rail, sync tape), `e9379cb` item 2 (landing with the interactive label plate; the old index moves to `proof.html`), `e01ee13` item 3 (capture workbench), `935faae` item 4 (review desk), `b69c1c0` item 5 (polish, screenshots, orange fix), `0b2e3a5` item 6 (favicon). No `android/` change, no dependency added, nothing deployed, the real Firebase project was never touched. `firestore.rules` is untouched.

## Acceptance results

### 1. npm test, npm run verify, build
`npm test` was run as `PW_TEST_PORT=18080 npm run verify` because port 8080 on this machine is held by a Firestore emulator that is not mine (I did not stop it; the runner refuses to use a port it did not start, which is the designed behaviour).
```
PASS npm test exits 0 (starts and stops its own emulator) — 652 passed, 0 failed
PASS npm run build exits 0 and dist/ has the review page — dist/review.html built
PASS no innerHTML anywhere in web/ — no matches
PASS PREFER_ and getGenerativeModel appear only in web/model-registry.js — only web/model-registry.js
PASS no key shapes, UUID shapes or local paths in tracked files — no matches
PASS no .env.local, google-services.json or debug logs are tracked — none tracked
PASS firestore.rules has no diff since M-E3 — unchanged since 28d684a
all 7 checks passed
```
The suite is 653 tests (652 pass, 1 skipped, as before) against 578 at the end of ME5, so 75 more. Run without `PW_TEST_PORT`, `npm run verify` shows one FAIL for the busy port 8080 and nothing else.

### 2. Greps
`git grep -n innerHTML -- web`: empty. `git diff 28d684a HEAD -- firestore.rules`: empty.

### 3. Rules, and where they are enforced
New `web/design-rules.test.js` (style-rules style) checks: no colour with hue 75 to 290 degrees and saturation over 12 percent in any CSS, HTML or JS (named colours included; `var()` stripped first); the AA contrast pairs below; no external URL in any shipped file; fonts are local woff2 with a license file each; the `prefers-reduced-motion` block switches off every animation and transition. `plate.test.js` (22 tests) checks that glyph cycling only uses characters from `contracts/confusable-map.json` and that the plate status comes from the real `createCatalogMatcher`.

### 4. Screenshots (`docs/screenshots`, PNG, all under 300 KB, largest 150 KB)
Taken with headless Chrome at 375, 768, 1280 and 1920 px. The review screenshots are of the real `renderDesk` code fed a fixed fake state, because the real desk needs a signed-in reviewer and a Firestore emulator. They predate the final orange (`#ff5a1f` to `#e44a00`, see 6) and were not retaken.

| File | What makes it PartWitness | One thing removed |
|---|---|---|
| `landing-375/768/1280/1920.png` | A real label plate whose glyphs are buttons that cycle through the confusable groups; the status line under it is the catalog matcher's own answer. A redaction toggle shows what leaves the device. | The double inset border on the plate (and the role chip and tape in the rail on this page). |
| `capture-375/768/1280/1920.png` | A three-stage strip, highlighter bars laid over the photo from the OCR boxes, and orange rings on the look-alike characters of the part number. | The border on the highlighter strips; the bars alone read better on a photo. |
| `review-375/768/1280/1920.png` | The captured label is a plate on the left; candidate parts are on the right, compared one character at a time, with differences in highlighter and look-alike pairs (O and 0, B and 8) ringed orange. Approve is a stamp. | The tilt on the oxblood decided mark. |

### 5. Contrast (WCAG ratio, final tokens)
| Pair | Ratio |
|---|---|
| ink on concrete (body) | 14.35 |
| ink on paper (plate) | 16.30 |
| steel on concrete (secondary) | 5.35 |
| steel on paper | 6.07 |
| ink on highlighter | 12.93 |
| ink on orange `#e44a00` | 4.59 |
| paper on oxblood (stamp) | 10.44 |
| oxblood on concrete (decided mark) | 9.20 |
| paper on ink (rail) | 16.30 |
| highlighter on ink (active nav) | 12.93 |
| orange vs concrete (ring, non-text) | 3.13 |
| orange vs paper (ring, non-text) | 3.55 |

Not met: steel on ink is 2.68 and is not used for text (the test pairs list does not include it). Orange is never text.

### 6. Page weights (bytes)
| | Before (`ba8dd28`) | After |
|---|---|---|
| HTML: landing / capture / review / proof | 1,955 / 6,031 / 746 / (same file as the old landing) | 2,936 / 6,483 / 837 / 2,495 (built) |
| CSS (source; built is 20,196) | 6,517 | 25,259 |
| JS added for the redesign (built chunks: landing 5,613, nav 2,321, plate 1,627) | 0 | 9,561 |
| Fonts | 0 (system fonts) | 63,764 (five woff2, plus three license files) |

Before-JS totals were not measured at the baseline, so only the JS the redesign added is shown. The 3.9 MB OCR runtime and the 531 KB `visible-text` chunk (which holds the OCR/model code) are not new and not loaded by the landing page.

### 7. Changes outside pure styling, with reasons
- **Middle dots removed from visible strings** (`approve.js`, `capture.js`, `readiness.js`, `review-view.js`, `second-opinion.js`, `session.js`) and the assertions in their tests updated to the comma and "to" forms (for example "Decided by you: ACME ... Rev 8, revision 7 to 8"). The brief bans middle-dot meta strings and also says to keep asserted strings; these conflict, and I chose the ban, changing only the separators (design-plan section 7). Nothing else in those strings changed.
- `nav.js`: exports `tapeState` and returns `{setRole, setTape}`; the sync tape is derived from outbox rows (chip text from the existing `chipText`). `review-page.js` and `capture.js` pass rows to it. No sync logic changed.
- `capture.js`: stage indicator, highlighter strips from OCR boxes, orange rings (`plate.js` `groupOf`), and a `#demo` hash that signs in once when the session is signed out (the landing's "Try the demo" link). It uses the existing sign-in; no auth code changed.
- New pure modules: `plate.js`, `plate-view.js`, `landing.js`, `overlay.js` (`stripBox`), `char-diff.js` (character comparison against catalog skeleton keys). The matcher is called, never changed.
- `review-view.js`: the card now has observed and proposals blocks, a comparison, a stamp class on Approve buttons, a stamp mark on decided rows, and a "Decided so far" ledger. Every asserted string and id is kept.
- Test changes: `review-view.test.js` allows the `aria-hidden` attribute (the comparison cells are hidden from screen readers; a sentence replaces them); `style-rules.test.js` for the new min-heights and breakpoints; the capture harness node stub gained attributes, style, className and hash support; `capture.test.js` and others for the dot swap.
- Landing moved to `index.html`; the old page is `proof.html`; `vite.config.js` lists the four inputs.

### 8. What was verified, and what was not
Verified in the browser pane and headless Chrome: landing, capture and review layouts at 375, 768, 1280 and 1920 with no horizontal overflow at 375 (an earlier 15 px overflow from the file input was found and fixed); the plate by mouse and keyboard (click, arrows, Home, End, sample switch, redaction toggle, Replay); a focus-loss bug after cycling (real DOM `attributes` is not a plain object) found in the browser and fixed with a regression test.
Not verified, and needing a person: real keyboard use through the full capture and review flow, a real phone, 200 percent zoom, reduced motion switched on in the OS, a screen reader reading the comparison sentence, the review desk against live Firestore data (the screenshots use a fixed state), and the Approve stamp press feel.

## Deviations
1. Screenshots are PNG as asked; they were taken in headless Chrome because the in-app pane captured only thumbnails. Headless Chrome lays out at 500 px minimum width, so the 375 shots come from a temporary 375 px iframe, cropped. The temporary page was deleted.
2. Orange changed from `#ff5a1f` to `#e44a00` late, so rings pass 3:1; the screenshots show the older orange.
3. The social image (1200 x 630) was not made: a preview image needs an absolute URL in a meta tag, which the no-external-URL rule forbids. The SVG favicon is done.
4. `npm run verify` needs `PW_TEST_PORT` here (item 1 above).
5. The plate is paper with an ink border, not the dark card in the first plan (a dark plate cannot show a black redaction bar). Recorded in the plan, section 8.
