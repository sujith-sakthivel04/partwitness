# MEASURE report

| Commit | Item |
|---|---|
| `85cb3b5` | Baseline (empty checkpoint; the tree was clean) |
| `0e1b055` | 1. 20 fixtures, manifest, new catalog rows, 0/O contract vectors |
| `e702087` | 2. Six items, each with one ambiguous or review observation |
| `a626b4a` | 3. "More samples" select |
| `7808381` | 4. `scripts/measure.mjs`, `scripts/measure-nano.html`, README measured results |
| `ed08d55` | 5. Checklist row G7 |

## Acceptance results (verbatim)

`npm run verify`, last run, default port 8080 (it was free this time):

```
PASS npm test exits 0 (starts and stops its own emulator) — 800 passed, 0 failed
PASS npm run build exits 0 and dist/ has the review page — dist/review.html built
PASS no innerHTML anywhere in web/ — no matches
PASS PREFER_ and getGenerativeModel appear only in web/model-registry.js — only web/model-registry.js
PASS no key shapes, UUID shapes or local paths in tracked files — no matches
PASS no .env.local, google-services.json or debug logs are tracked — none tracked
PASS firestore.rules has no diff since M-E3 — unchanged since 28d684a
all 7 checks passed
```

Tests went from 773 (end of the fix-pass) to 800. One is still skipped (`real-model.test.js`).

`node scripts/measure.mjs` (headless Chrome 158, Windows 11, Vite dev server, 3 passes over the 20 fixtures; exit code 0):

```
Fixtures: 20 (18 with true fields, 2 unreadable). Passes: 3 (same fields and verdict in every pass: true).

| Field | Token recall | Exact in the no-model reading |
|---|---|---|
| manufacturer | 18/18 (100%) | 18/18 (100%) |
| partNumber | 17/18 (94%) | 17/18 (94%) |
| revision | 18/18 (100%) | 18/18 (100%) |

Matcher verdict vs expected: 20/20 agree.

| Expected \ Actual | UNIQUE | AMBIGUOUS | NEEDS_REVIEW | NONE |
|---|---|---|---|---|
| UNIQUE | 9 | 0 | 0 | 0 |
| AMBIGUOUS | 0 | 7 | 0 | 0 |
| NEEDS_REVIEW | 0 | 0 | 0 | 0 |
| NONE | 0 | 0 | 0 | 4 |

No disagreements.

FALSE UNIQUE MATCHES: 0

| OCR (one read, a fresh worker each time, as the app does) | 592 ms | 685 ms | 714 ms |   (p50, p95, max)
| Tokens to verdict (normalize, read the fields, match; mean of 500 repeats per label) | 0.005 ms | 0.008 ms | 0.009 ms |
```

The one part-number miss is `pair-04-1i.png`: OCR read `VLV-1I20-9` as `VLV-1120-9`. The look-alike rule makes both the same key, so the verdict was still AMBIGUOUS.

No model accuracy and no on-device latency are reported. The README marks those cells "owner run pending".

## What was done, by item

1. **Fixtures.** `tools/make_fixtures.py` (Pillow only, seeded by file name; two runs gave identical bytes) writes the 20 PNGs and `manifest.json`: 5 clear, 7 look-alike (B/8 worn, a clear "8", 5/S, 1/I, Z/2, G/6, 0/O), 4 degraded, 2 unknown, 2 unreadable. The first six and the 0/O pair use the existing 12 catalog rows plus new rows, appended after the original 12 in `scripts/seed-emulator.js` (`p13` to `p21`): a 0/O pair and seven unique parts. `contracts/vectors.json` has 4 new matcher vectors for the 0/O pair. A test checks that every fixture's expected kind is what the real matcher says about its true fields.
2. **Items.** `ITEMS` is now `item-1` to `item-6`, with `seed-op-4` (1/I), `seed-op-5` (G/6) and `seed-op-6` (0/O), all AMBIGUOUS. `reset-demo.js` and `seed-project.js` already iterate `ITEMS`, so they needed no change. Only `seed-project.test.js` hardcoded the three items.
3. **More samples.** One native `<select id="more-samples" aria-label="More samples">` after the two buttons, six entries, loaded through `loadFixture`, then reset to its placeholder. It uses the global `select` rule (44 px, theme tokens). The one new CSS rule only makes it span both columns. In the built app it was 44 px high and loaded `pair-03-5s.png`. Six tests added.
4. **Measurement.** `scripts/measure.mjs` and `scripts/measure-table.mjs`, with tests for the helpers (percentiles, recall, false-unique detection, the table).
5. **Checklist G7.** NOT RUN, with what ran and what is owner-only.

## Deviations and decisions

1. **I asked before touching `web/catalog.js`.** The capture page's matcher uses the 4-row `catalog.js`, while the seeded pairs lived only in `seed-emulator.js`. You chose to append there too. `catalog.js` now has the same 21 rows in the same order as `CATALOG_ROWS`, and a test keeps them equal. The first 4 rows are untouched. Consequence: the privacy allowlist (`buildShareableTokens`) now also keeps tokens near the new rows' words.
2. **I renamed my first manufacturer from HELIX to NOVATEK.** With HELIX, the privacy allowlist's two-edit fuzzy match started keeping the word "hello", which the existing test E4 uses as a word that must be removed. NOVATEK is far from any test word. This fuzziness is existing behaviour and I did not change it.
3. **I changed one existing test, `plate.test.js`** ("every catalog row reads as itself"). It worked out buckets by part number and B/8 only, which assumed the 4-row catalog. It now uses the skeleton key. `seed-project.test.js` changed because it hardcoded three items.
4. **The two original sample labels are copied in unchanged** as two of the 20 (`clear-01-psu-c.png`, `pair-01-b8-worn.png`). They do not carry the "SYNTHETIC TEST LABEL" caption, because I did not touch them. The 18 new ones do, in small type at the bottom, so it does not become the first OCR token (the no-model reading takes the first token as the manufacturer).
5. **`unreadable-02-smeared.png` prints a made-up part, then ruins it.** Its true fields are `null` in the manifest. A UNIQUE result for it would count as a false unique.
6. **The verdict path is the no-model reading** (`manualFallback` then the real matcher), because that is what the capture page does without a model. "Token recall" means the true value appears as one OCR token or as a join of up to four neighbours on one line. Both definitions are in `scripts/measure.mjs`.
7. **`measure.mjs` re-encodes each image with an OffscreenCanvas**, like the capture page's re-encode, because its Chrome page is an SVG document with no `<canvas>`. Match time is the mean of 500 repeats, because the page timer only resolves 0.1 ms.
8. **The numbers come from clean computer renders, in headless Chrome on the unminified dev server.** They say nothing about real, worn labels. No fixture expects NEEDS_REVIEW, so that path is not exercised by the measurement.
9. **`measure-nano.html` has not been run with a model.** I only loaded it in a Chrome without Nano: it loads with no console errors, the gate works, and Check readiness reports "unavailable". The table code is in `measure-table.mjs` and is unit-tested. The Prepare and Run buttons are untested.
10. **The Nano page uses the OCR tokens that `measure.mjs` recorded** (`ocr-tokens.json`), not live OCR. `web/ocr.js` finds its files relative to the page URL, so it cannot run from the page's location. This means both measurements use the same input. The page sends the image and tokens only to the `ONLY_ON_DEVICE` wrapper, and its output goes to the screen, not the console.
11. **`web/vite.config.js` now also lets the dev server read `../scripts`**, so the page can be served at the address `node scripts/measure.mjs --nano-url` prints. That is one entry in an allow list, used by `npm start` only.
12. **The "More samples" feature adds `"more-samples"` to the existing list at `capture.js:102`** that disables presets while busy. That is the only edit to an existing line apart from the added block. The six images ship in the built app (23 to 91 KB each) because they are imported from `web/test/fixtures/`.
13. **I left the seeded observation for `item-3` as NEEDS_REVIEW**, as it was, even though it is half of a pair.
14. **The dev project was not touched.** `partwitness-dev` still has 3 items, the earlier smoke test's decision, and the old 12-row catalog. I did not run any command against it.

## Commands to reseed partwitness-dev (not run)

Seeding is additive: it writes catalog v1 parts `p01` to `p21`, items 1 to 6, and seed observations for items with none, and it never lowers an item that moved past the seed (item-1 is already at revision 8 there).

```powershell
gcloud auth application-default login
node scripts/seed-project.js --project partwitness-dev --yes
```

To also put the earlier smoke test's decision back (this deletes decisions and observations that were not seeded, so read what it prints first):

```powershell
node scripts/reset-demo.js --project partwitness-dev --dry-run
node scripts/reset-demo.js --project partwitness-dev --yes
```
