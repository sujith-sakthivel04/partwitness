# OWNER-CHECKS report

Nothing was saved, approved or edited in `partwitness-dev`. No source file, `firestore.rules` or the seed was changed. Committed: `JUDGE-STRESS-CHECKLIST.md` (rows E2, F3, F4), `OWNER-CHECKS.md`, this report, and the two E2 screenshots (see deviation 5). The scripts I used for items 2 to 4 are scratch files outside the repository and are not committed.

## Acceptance (verbatim)

`npm run verify` before the commit (default port, the stack I started was already stopped):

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

## 1. Real-mode desk check (read-only, partwitness-dev)

`npm start` in `web/` with no emulator flag, the in-app browser on `http://localhost:5173/review.html`. This browser already held a demo identity from the earlier audit, so the page loaded straight into `Role: reviewer` and I did not click any join button. Status lines: `Role: reviewer`, `Synced`, `AWAITING CAPTURE`, `Choose an item to review.` I did not click Approve or anything that writes.

The item list, verbatim: `item-1, revision 7`, `item-2, revision 7`, `item-3, revision 7`, `item-4, revision 7`, `item-5, revision 7`, `item-6, revision 7`. That is exactly 6, all at revision 7. For each item the desk showed one observation, Pending 1, Stale 0, Decided 0:

| Item | Part number | Manufacturer | Rev | Match | Status | Captured by |
|---|---|---|---|---|---|---|
| item-1 | PSU-0X4F-750 | ACME | B | AMBIGUOUS | Pending | Another user |
| item-2 | RLY-5S10-24 | ACME | A | AMBIGUOUS | Pending | Another user |
| item-3 | MTR-Z200-48 | ACME | A | NEEDS_REVIEW | Pending | Another user |
| item-4 | VLV-1I20-9 | ACME | A | AMBIGUOUS | Pending | Another user |
| item-5 | CTL-G600-12 | ACME | A | AMBIGUOUS | Pending | Another user |
| item-6 | SNS-0P30-15 | ACME | A | AMBIGUOUS | Pending | Another user |

The desk shows only the first 8 characters of the id, which for all six is `seed-op-`, so I could not read the number off the page. The six rows match `seed-op-1` to `seed-op-6` in `scripts/seed-emulator.js` by item and part number, but I did not see the full ids. The project had been reset and reseeded since my earlier audit: item-1 was at revision 8 then, and is at 7 now.

Console, verbatim, from this check (the pane's console buffer also holds older output from earlier sessions, which I left out):

```
[debug] [vite] connecting...
[debug] [vite] connected.
[warn] [2026-11-25T15:57:59.307Z]  @firebase/auth: Auth (12.19.0): Error while retrieving App Check token: Error: App Check credentials are not configured.
[warn] [2026-11-25T15:58:00.152Z]  @firebase/auth: Auth (12.19.0): Error while retrieving App Check token: Error: App Check credentials are not configured.
```

- **Known:** both warnings are the known App Check one ("credentials are not configured"). The Vite debug lines are the dev server's own.
- **New:** none.
- **Not seen:** "The service is unable to create new session". It is only printed by the capture page's model availability check, not on the review page.

I stopped the dev server I started (port 5173 is free).

## 2. E2 (emulators only)

`.\start.ps1 -NoBrowser -KillStale` (emulators, seed, dev server), then headless Chrome 158 over the DevTools protocol: joined as technician, read the clear fixture, ticked "Share crop with reviewers", chose item-1, Confirm, Synced. In the reviewer desk (same identity, switched to reviewer; my own observation, so Approve was not used) I opened the observation and pressed Show evidence crop.

From the emulator's Firestore REST API, for the saved observation `47919f62-12c4-4e71-beda-22975955ed50`:

- Evidence document keys: `jpeg`, `actorUid`, `redacted`. `redacted` is `true`.
- JPEG size: **18,068 bytes**. Natural size 502 x 327.
- The box was ticked before saving. One new observation document appeared.

Files: `docs/screenshots/e2-shared-crop.png` (the crop at its full 502 x 327 size) and `docs/screenshots/e2-serial-zoom.png` (the bottom 77 pixel rows of the crop, 502 x 77, enlarged 3 times with blocky pixels, so the S/N label and the serial area). I looked at the crop: the S/N line shows a grey band where the serial would be. **I am not claiming the serial is blurred or unreadable. The owner judges that by eye.** E2 is NOT RUN, "owner to confirm by eye".

## 3. Second browser

Microsoft Edge 158.0.4370.33 at its default Windows location, headless, through the same client as `scripts/checklist-cdp.mjs`, on the emulator stack. User agent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0`. I did not hide the Prompt API from it.

Verbatim results:

- `/`: title "PartWitness | One character changes the part", no horizontal overflow.
- `/capture.html`: title "PartWitness | Read a label", no overflow.
- `/review.html`: title "PartWitness | Reviewer desk", no overflow.
- `LanguageModel` present: **false**. The capture page said: availability element `Unavailable`; the engine block `OCR engine Unavailable`, `Chrome multimodal model`; and, in the page's own words, "Enter fields manually while the model is unavailable."
- Clear fixture: `OCR read 7 tokens in 947 ms.` The manual form was shown, pre-filled `ACME`, `PSU-0X4F-750`, `C`, and the match line read `Proposed match: ACME PSU-0X4F-750 Rev C`.
- Item `item-2`, Confirm: `Saved on this device.`, then `Synced`. Exactly **1** new document on that item.

F4 is PASS in the checklist on this evidence, noting it is headless and scripted, not a person using Edge. Safari was not available.

Firefox **is** installed (version 161.0). I did only what you asked: reported it. It was not automated (that needs a separate driver, a new dependency), so **F3 stays NOT RUN**.

## 4. Low-resolution input

The copies were made in a temp folder outside the repository from `web/fixtures/worn.png`: `worn-320w.png` (320 x 145), `worn-jpeg-q40.jpg` (full size, JPEG quality 40) and `worn-320w-blur.png` (320 wide plus Gaussian blur radius 1.2), plus the untouched original as a baseline. Each went through the real file input (`#file`) of the capture page with the real OCR, in a fresh page. "forced300" is the current code (`user_defined_dpi` 300). "default" is the same page with that one parameter removed from the served `ocr.js` by a request intercept, so nothing in the repository changed.

| File | Setting | OCR tokens (in order) | Fields the page filled | Matcher verdict |
|---|---|---|---|---|
| worn-original.png | forced300 | ACME, P/N:, PSU-0X4F-750, REV:, B, S/N:, SYN4471920 | ACME, PSU-0X4F-750, B | Needs review: 2 candidates (AMBIGUOUS) |
| worn-original.png | default | identical | identical | identical |
| worn-320w.png | forced300 | ACME, **PIN:**, PSU-0X4F-750, REV:, B, **SIN:**, SYN4471920 | ACME, *(empty)*, B | No catalog match for these fields. |
| worn-320w.png | default | identical | identical | identical |
| worn-jpeg-q40.jpg | forced300 | ACME, P/N:, PSU-0X4F-750, REV:, B, S/N:, SYN4471920 | ACME, PSU-0X4F-750, B | Needs review: 2 candidates (AMBIGUOUS) |
| worn-jpeg-q40.jpg | default | identical | identical | identical |
| worn-320w-blur.png | forced300 | P/N:, **PSU-OX4F-750**, REV:, B, S/N:, SYN4471920 (6 tokens, no ACME) | P/N:, PSU-OX4F-750, B | No catalog match for these fields. |
| worn-320w-blur.png | default | identical | identical | identical |

- **Forcing 300 dpi neither helped nor hurt** on these inputs: the tokens, fields and verdicts were identical in all four pairs. Read times (about 420 to 940 ms) differed in both directions and look like noise.
- **What did break:** at 320 px wide OCR read `P/N:` as `PIN:`, so the no-model reading found no part number and the verdict was "No catalog match" instead of ambiguous. With blur, the first token `ACME` was lost, so `P/N:` became the manufacturer. In both cases the page failed safe (no match, never UNIQUE) and the manual form is still there to correct. The no-model reading depends on the exact `P/N:` and `REV:` prefix tokens.
- The blurred read also turned the zero in `0X4F` into the letter O; that spelling would match the same catalog bucket.

**This is not a real phone photo.** It is the same clean synthetic label made smaller and blurrier by a script. It does not replace the owner's real-photo test (section B of `OWNER-CHECKS.md`).

## 5. OWNER-CHECKS.md

Written: running `node ../scripts/measure.mjs --nano-url` from `web/` (I ran it; it prints the address), opening it in the Nano Chrome, Prepare model then Run, pasting into README lines 100 to 104 and 107 (the six `owner run pending` cells), recording A1 and F1, the real phone photo test with what to look for, and the reset commands for `partwitness-dev`.

## Deviations and decisions

1. **I used `-KillStale` on `start.ps1` without needing to.** It stops leftover Java and firebase emulator processes. All the ports were free beforehand, so as far as I can tell it stopped nothing. It was not necessary and I should not have added it.
2. **Item 1 did not click a join button**, because the pane already had the reviewer identity. The page may have refreshed the sign-in token; I did not see any write.
3. **E2 used the same identity as technician and then reviewer**, and viewed the crop of my own observation. The full-size image was read from the displayed crop image into a PNG (an exact copy of its pixels), not a window screenshot. The zoom is a nearest-neighbour enlargement of the strip, not a different view of the data.
4. **Edge ran headless**, not as a person at a normal Edge window, and Edge reports no Prompt API at all, so it tests the "no model" path, not a "downloadable" one.
5. **I committed the two E2 screenshots**, which you did not list, because the checklist row cites them. Remove them if you do not want them in the repository.
6. **The "default" OCR setting was produced by rewriting the served `ocr.js` in flight**, not by editing the file.
7. **Nothing in `README.md` changed**: the Nano cells still say "owner run pending", as intended.
8. **My scratch scripts** (copies of the client in `scripts/checklist-cdp.mjs`) stay in the session's scratch folder. They are not part of the repository.
