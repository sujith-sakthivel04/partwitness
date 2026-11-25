# HARDEN2 report

The stress images are **synthetic**: made by a script from the two sample labels, not real phone photos. This pass does not replace the owner's real-photo test (`OWNER-CHECKS.md`, section B). In the same way, the crop check below is not a judgement that a serial is unreadable: the owner judges that by eye.

## Commits

| Commit | What |
|---|---|
| (checkpoint) | Baseline, empty commit; the tree was clean |
| `8075fb2` | Item 1: serial privacy tests, no behaviour change |
| `7e4dfe9` | Item 2: the shared crop keeps pixels only inside kept (allowlisted) words |
| `a4034c0` | Item 3: fallback OCR passes |
| (last) | Item 4: README, checklist, this report |

## 1. Privacy tests (first, no behaviour change)

`web/privacy/serial-privacy.test.js`, 42 tests:

- **40 combinations pass today.** Eight serial prefixes as OCR might misread them (`SIN:`, `S1N:`, `5/N:`, `SN`, `S.N.`, `SERIAL NO` as two words, plus `S/N:` and `SERIAL` for reference) times five serial values (`SYN4471920` and four that do not start with SYN: `7X92-AB4410`, `KT20260045`, `00418-221`, `QJ5W8-ZR21`). For each, no serial text is in the `ShareablePayload` tokens, and every sampled pixel of the serial's rectangle is inside a blur rectangle in `cropGeometry`. So the misread-prefix case you asked about was already safe, because a serial that is not catalog-like is removed by the allowlist whatever its prefix reads as.
- **The undetected serial failed today.** With the prefix `S/N:` read, the value not detected at all, and a later word (`MFG`) making the crop rectangle cover the serial's place, `cropGeometry` returned no blur rectangle for it, so its pixels were visible in the shared crop. That test was committed as a known failing test (`todo`) so the suite stayed green. It is the case item 2 closes.

## 2. Allowlist crop

`cropGeometry(width, height, tokens, serialBoxes, keptTokens)` now also returns `keepRects`: the padded, clipped, scaled boxes of the kept words. `makeRedactedCrop(image, tokens, serialBoxes, keptTokens)` fills the whole crop with the same grey (`#bdbdbd`) and copies back only those rectangles, then runs the existing serial fill and blur unchanged. `capture.js` passes `payload.tokens` (the allowlisted words) at both call sites. The 512 px and 200 KB limits, the crop rectangle (still the union of every OCR word) and the evidence document (`jpeg`, `actorUid`, `redacted`) are unchanged.

- The test above now passes (the `todo` is removed). New crop tests: kept boxes map like blur boxes, are clipped, words without a box keep nothing, the crop rectangle does not depend on what is kept.
- **E2 flow re-run on the emulators** (headless Chrome, share crop ticked, saved, synced, opened on the reviewer desk): crop 502 x 327, **19,523 bytes** (18,068 before), keys `jpeg`, `actorUid`, `redacted`, `redacted` true. Screenshots: `docs/screenshots/e2-shared-crop-v2.png` and `e2-serial-zoom-v2.png` (the bottom strip enlarged 3 times). Looking at it myself: the words ACME, P/N, PSU-0X4F-750, REV and C, and the `S/N:` prefix, are visible on light backgrounds, and everything else is flat grey. I make no claim beyond that; the owner judges.
- `measure.mjs` on both sets after this change: identical to before (baseline 20 of 20; stress 12 of 17; 0 false UNIQUE).

## 3. Tilt and uneven light: fallback OCR passes

`web/ocr-fallback.js` (`readWithFallback`): the first pass is unchanged. If it gives no catalog match, up to two more passes run, one at a time, and a pass is kept only if its reading ranks strictly higher (no match, then a close part, then a catalog match). All of it sits inside the page's one 20 s watchdog: a pass only starts with at least 4 s of the shared deadline left and is stopped 1 s before it, and if the watchdog itself fires the page behaves as before ("Reading took too long"). Tests cover the order, early stop, never keeping a worse reading, the deadline, a failing pass, and the watchdog. The same code runs on the capture page and in `measure.mjs`.

Modes I measured (stress set, as a **full replacement** of the first pass, 1 pass):

| Mode | Verdicts right of 17 | Notes |
|---|---|---|
| sparse (the current first pass) | 12 | |
| sparse + Tesseract deskew (`rotateAuto`) | 14 | fixed the large photos; did not fix 8 / 15 degrees |
| sparse + local (Sauvola) thresholding | (single image check) | fixed the uneven-lighting label |
| AUTO | 2 | reads nothing on most labels |
| AUTO + deskew | 3 | same |

I also tried giving Tesseract the angle by hand: +15 degrees (0.2618 rad) read the 15 degree label correctly; +8 degrees gave the part number and revision but a junk first word as the maker, so still no match; the opposite signs read nothing. A fixed angle is not something a real photo gives, and my OCR-line angle estimate was unreliable (about 8 degrees for the 8 degree label, about 7 degrees for the 15 degree one), so it is **not used**.

The two passes kept: `sparse-local` then `sparse-rotate`. AUTO modes stay in `READ_MODES` only so they can be re-measured.

Deskewed boxes are on the turned image, so `unrotateBox` (in `image-prep.js`) maps them back to the given image. I measured the sign on a large photo: mapped boxes land within 1 to 3 pixels of the unturned read (a little larger, from enclosing the rotated corners). I checked the real crop of that photo in the browser: kept words and masks line up.

**Before and after, verbatim (3 passes each):**

20 baseline fixtures:

```
before (last pass)                               after
| manufacturer | 18/18 | 18/18 |                | manufacturer | 18/18 (100%) | 18/18 (100%) |
| partNumber | 17/18 | 17/18 |                  | partNumber | 17/18 (94%) | 17/18 (94%) |
| revision | 18/18 | 18/18 |                    | revision | 18/18 (100%) | 18/18 (100%) |
20/20 verdicts, FALSE UNIQUE 0                   Matcher verdict vs expected: 20/20 agree.
                                                 Reads where a fallback OCR pass was kept: 0.
                                                 FALSE UNIQUE MATCHES: 0
OCR p50 389 ms, p95 706 ms                       OCR p50 641 ms, p95 1935 ms
```

The 20 are unchanged. The p95 rose because labels that match nothing (the unknown and unreadable ones) now get up to three reads. (The p50 of 389 ms in the last report was a quiet run: the same code has given 389 to 641 ms.)

17 stress images:

```
before (last pass)                               after
| manufacturer | 15/17 (88%) |                   | manufacturer | 16/17 (94%) |
| partNumber | 13/17 (76%) | 13/17 (76%) |        | partNumber | 15/17 (88%) | 15/17 (88%) |
| revision | 14/17 (82%) |                        | revision | 16/17 (94%) |
Matcher verdict vs expected: 12/17 agree.        Matcher verdict vs expected: 15/17 agree.
FALSE UNIQUE MATCHES: 0                          FALSE UNIQUE MATCHES: 0
Reads that hit the 20 s watchdog: 0              Reads that hit the 20 s watchdog: 0
OCR p50 626 ms, p95 688 ms                       OCR p50 716 ms, p95 2626 ms
```

Fallback kept for three images: `c-photo-4000x3000.jpg` and `c-photo-4032x3024-quarter.jpg` (both `sparse-rotate`, 2626 and 2578 ms for the whole read) and `f-uneven-light.png` (`sparse-local`, 978 ms). **Still failing (2): `e-rot8.png` and `e-rot15.png`, the tilts you named as the target.** They stay NONE (safe) and their reads take about 1.9 to 2.2 s.

## 4. Final runs

- `npm run verify`: all 7 checks pass, 879 passed, 0 failed (1 skipped).
- `scripts/checklist-cdp.mjs` on the emulator stack: B1, B4, C7, F6, F7 pass as before; B2 still partial (a true offline reload cannot load the page); G6 (a clean clone of HEAD) passes all 7 checks with 878 passed.
- README stress subsection updated with the numbers above, saying plainly the set is synthetic. The checklist E2 row mentions the v2 screenshots and G6 has the new count.

## Deviations and findings

1. **The fallback trigger is "no catalog match", not "no part number".** You wrote "when the first OCR pass finds no part number". The three images the fallback fixed already had a part number (misread: `0x4F`, a `PIN:` prefix before the previous pass), so that trigger would have fixed only the uneven-light one. A pass is still kept only if it ranks strictly higher, and a catalog match stops the search.
2. **`sparse-local` (Sauvola thresholding) is a third option you did not list.** It is a Tesseract parameter that tesseract.js already provides, no new dependency, and it is the one that fixed uneven light.
3. **The target tilts (8 and 15 degrees) were not fixed**, as above. I did not invent an angle search.
4. **A label that matches nothing now costs up to three reads** (about 1.9 s at p95 for the 20; 2.6 s for the stress set). They stay under the one 20 s limit.
5. **Item 1's undetected-serial test only models a serial that sits inside the crop rectangle** because another word stretches it. A serial below or beside all detected words is outside the crop altogether, which was always safe.
6. **`keptTokens` defaults to none**, so any caller that forgets it gets a fully grey crop rather than the old behaviour. The one existing test that compared a whole `cropGeometry` result now includes `keepRects: []`; no assertion was weakened.
7. **Padding.** Kept boxes keep the existing 8 px padding. A detected serial is still filled and blurred over that, but an *undetected* serial that sits within 8 px of a kept word could show a sliver at that edge. I did not shrink the padding.
8. **Test harness changes** are additive: `capture.test.js` also injects `readWithFallback`. `measure.mjs` gained a `Pass kept` column and a `FALLBACK=off` switch; `measure-nano.html` still uses recorded tokens and is unchanged.
9. **`partwitness-dev` was not touched.** Scratch scripts for the real-browser crop and upload checks are outside the repository; the dev server I used for them (port 5200, Firebase settings blank) is stopped, and so are the emulators (`start.ps1` without `-KillStale`).
