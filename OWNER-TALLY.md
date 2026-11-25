# Owner tally sheet

A fill-in sheet for the checks only you can do. It holds instructions and empty tables, no results. Do the runs, write what you saw, and keep this file out of any public commit until you are happy with it. Steps for starting the app are in `OWNER-CHECKS.md`.

Use **Chrome with Gemini Nano**, on the **emulator stack** (`.\start.ps1`, never `-Real`), so saving or approving cannot touch the real project. Write what the page shows; do not tidy it.

Date: ____________  Chrome version: ____________

## (a) Capture page, 5 runs each

Open `http://localhost:5173/capture.html`. For each run: reload the page, press **Prepare model**, press the fixture button (**Worn fixture** or **Clear fixture**), press **Interpret tokens**. Write the **match panel result** (for example "Needs review: 2 candidates", "Proposed match: ...", "No catalog match", or the manual form appearing) and the **model ms** the page shows.

### Worn fixture

| Run | Match panel result | Model ms |
|---|---|---|
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |

Tally: ____ of 5 gave the result I expected (both B and 8 offered, nothing pre-selected).

### Clear fixture

| Run | Match panel result | Model ms |
|---|---|---|
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |

Tally: ____ of 5 gave the result I expected (ACME PSU-0X4F-750 Rev C).

## (b) Offline (checklist row F1)

Turn Wi-Fi **off**. Reload `/capture.html`. Press **Prepare model**, **Clear fixture**, **Interpret tokens**.

| Step | What happened | Model ms |
|---|---|---|
| Prepare model | | n/a |
| Clear fixture (OCR) | | n/a |
| Interpret tokens | | |

What the model read (manufacturer / part number / revision): ______________________

Did it work with Wi-Fi off? yes / no. Notes: ______________________

## (c) Phone photos

Upload each with the file picker on `/capture.html`. Do not press Confirm on the real project. Keep the photos out of the repository.

| Photo | Tokens sane (yes/no, and what looked wrong) | Verdict | Manual entry offered (yes/no) | Crash (yes/no) |
|---|---|---|---|---|
| A real label, held level | | | | |
| A photo of `clear.png` (on a screen or printed), held level | | | | |
| The same, tilted 5 to 10 degrees | | | | |

## (d) Manufacturer prefill: your decision

The idea: when the model's manufacturer is empty, or does not match the first OCR token, the page would prefill the manufacturer field from the deterministic reading (the first OCR token, as the no-model reading does today) and let the person confirm or correct it. In the Nano runs the model got the manufacturer right on only 5 of 18 labels, while the deterministic reading got it right on 18 of 18, so this would remove a common reason for a wrong or empty field. **It changes how the app behaves**, so it is not implemented and waits for your approval after you have filled this tally.

My decision (circle one): approve / approve with changes / do not do it

Changes or reasons: ______________________________________________
