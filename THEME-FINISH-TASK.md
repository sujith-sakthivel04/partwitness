# THEME-FINISH-TASK: merge Scanline, give impeccable its context, run the real passes

Branch state: `theme/scanline` at `04ecbe0`, `npm run verify` green (697 tests), `firestore.rules` unchanged, `master` has no commits the branch lacks.
Source of truth for the look: `FRONTEND-THEME-PLAN.md`. Source of truth for product facts: `CLAUDE.md`.
Same invariants as the plan's section 2: ids, strings, `firestore.rules`, data flow and privacy behaviour stay unchanged; no new dependency.

## 1. Merge (clean, no history rewrite)
1. `git status`: working tree must be clean apart from the intentionally untracked `.claude/` and `.agents/`. If not, stop and report.
2. Confirm `master` has no commits missing from `theme/scanline` (`git log theme/scanline..master` is empty).
3. `git switch master` then `git merge --ff-only theme/scanline`. If it will not fast-forward, stop and report; do not create a merge commit or rebase without asking.
4. `npm run verify` on `master`: all checks green. Report the test count.
5. Keep the `theme/scanline` branch (do not delete it).

## 2. PRODUCT.md for impeccable
`/impeccable init` is an interview and `PRODUCT.md` does not exist (`NO_PRODUCT_MD`). Read the impeccable skill's instructions to learn what `PRODUCT.md` must contain, then write it from the facts below. Show me the file and wait for my confirmation before step 3. Do not invent facts beyond these.

- Product: PartWitness, a web app (web only for the #BuildHybridAI hackathon) that reads part labels deterministically (barcode/OCR) and keeps a witnessed record of what was seen.
- Users: technicians who capture labels; reviewers who approve which catalog part a label really shows.
- Core promise: a person confirms the part; the model never decides alone. The model only proposes OCR token indices. Look-alike characters (B/8, O/0, I/1) are flagged from the catalog, not guessed. Private data goes only to the on-device model. One revision-checked approval write commits a decision.
- Tone: calm, exact, evidence-first, instrument-like. Honest numbers only; "Sample data" where applicable.
- Visual identity: the Scanline theme (`FRONTEND-THEME-PLAN.md`): warm near-black, bone type, one scarce laser-red signal, serif display plus sans UI plus mono data.
- Avoid: generic AI-dashboard looks, marketing hype, invented statistics, purple, blue and green.

## 3. Real impeccable passes
Run through the Skill tool (or slash commands if available), one at a time, and show each command's actual output:
1. `/impeccable polish`: apply the fixes that the design rules and the plan allow; list any it suggests that the rules forbid and do not apply those.
2. `/impeccable quieter`: same handling.
If a command cannot run, say exactly why. Do not substitute a manual pass and call it the command's output.

## 4. Verify again
- `npm run verify` green.
- Real-browser checks: story states (computed opacity, transform, transition-duration 0.16s), reduced motion, touch emulation, keyboard-only run, widths 375 / 768 / 1280 / 1920 without overflow, AA contrast script, console clean.
- Retake the six screenshots (landing, capture, review at 1280 and 375) into `docs/screenshots/` and keep the previous set for comparison.
- Laser-hue pixel share per screenshot: report it again; it must stay far below 5%.

## 5. Commit
Commit `PRODUCT.md` and any polish or quieter edits on `master` as separate, clearly named commits. Do not touch M-E5 files (test runner, fuzz tests, limits). Leave `.claude/` and `.agents/` untracked.

## 6. Report
Merge result and final `master` hash; the confirmed `PRODUCT.md`; real output of polish and quieter; what was applied, what the rules blocked; verification results; what is still not verifiable by emulation (real phone, screen reader, real touch scrolling).

## 7. Next
When this report is clean, the next task is `ME5-TASK.md` with `JUDGE-STRESS-CHECKLIST.md` (both in the repo root). Do not start it in this session.
