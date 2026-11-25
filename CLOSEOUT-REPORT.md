# CLOSEOUT report

Nothing under `web/` was changed (source or tests), nor `firestore.rules`, the seed or reset logic. No dependency added, nothing pushed or deployed, and `reset-demo.js` was run only with `--dry-run`. No measured number was invented or adjusted: the Nano numbers are the ones you gave me.

**One thing to fix that you did not ask about:** `README.md` line 98 still says "The on-device model needs Gemini Nano and has **not** been run." The table under it now has Nano numbers, so the two contradict each other. I left it, because you asked me to change only the listed cells and paragraph. It is one sentence; say the word and I will fix it. Two more sentences are stale in the same way: the paragraph after the table still says to "run `node scripts/measure.mjs --nano-url` ... and paste the table it prints here".

## Commits

| Commit | Item |
|---|---|
| `3e7a749` | 1. README Nano cells and the Nano runs paragraph |
| `5cf4828` | 2. README honesty lines |
| `4d3aa89` | 3. Checklist G7 PASS |
| `b3e79d9` | 4. `OWNER-TALLY.md` |
| (this report) | 5. Final gate, `CLOSEOUT-REPORT.md` |

`npm run verify` passed before each commit: 7 of 7 checks, 892 passed, 0 failed (1 skipped).

## 1. README Nano column

Done as given. Verification: `grep -c "owner run pending" README.md` gives **0**.

| Row | Was in the cell | Now |
|---|---|---|
| Manufacturer | `6 of 18` | `5 of 18` |
| Part number | `8 of 18` | `9 of 18` |
| Revision | `8 of 18` | `9 of 18` |
| Matcher verdict equals the expected verdict | `10 of 20` | `9 of 20` |
| False UNIQUE matches | `**0**` | `**0**` |
| Model time per read | `p50 1041 ms, p95 1658 ms (8 reads that produced a proposal)` | `p50 1037 ms, p95 3998 ms (9 reads with a proposal, after 1 warm-up read)` |

The cells did not hold "owner run pending" any more: your earlier paste of the first run (10 of 20 verdicts, no warm-up) was already in the working tree, uncommitted, so that commit also carries your edit. The paragraph under the table was already your text; I set it to exactly the text you gave. No other cell was touched.

## 2. README honesty lines

There is no limitations section in the README, and you asked for no new section, so I added one short paragraph at the end of "Hybrid routing and privacy", before "The Android attempt": "What it does not do: the web build reads labels by OCR only and has no barcode path. Photograph the label level; a strongly tilted label falls back to manual entry. Every number in this README was measured on synthetic labels, not on real phone photos."

## 3. Checklist

Row G7: NOT RUN to **PASS**, and " Nano numbers pasted in README on 2026-11-26 (20 synthetic fixtures, Chrome 158)." appended to its Evidence. A1 and F1 stay NOT RUN. No Expected column was edited. The checklist now has 9 NOT RUN rows (one of them is the header line that contains the words).

## 4. OWNER-TALLY.md

Instructions and empty tables only: (a) 5 runs each of Worn fixture and Clear fixture, with a tally line each; (b) F1 with Wi-Fi off; (c) three phone photos with the columns you named; (d) the manufacturer prefill paragraph and a decision line. The prefill is **not implemented**; the paragraph says it changes app behaviour and waits for your approval after the tally. Deviation: that paragraph quotes two numbers already in the README (the model got the manufacturer right on 5 of 18 labels, the deterministic reading on 18 of 18) to explain why it matters; the tables have no results.

## 5. Final gate

**`npm run verify`:**

```
PASS npm test exits 0 (starts and stops its own emulator) — 892 passed, 0 failed
PASS npm run build exits 0 and dist/ has the review page — dist/review.html built
PASS no innerHTML anywhere in web/ — no matches
PASS PREFER_ and getGenerativeModel appear only in web/model-registry.js — only web/model-registry.js
PASS no key shapes, UUID shapes or local paths in tracked files — no matches
PASS no .env.local, google-services.json or debug logs are tracked — none tracked
PASS firestore.rules has no diff since M-E3 — unchanged since 28d684a
all 7 checks passed
```

**`node scripts/measure.mjs` (3 passes), against the README:**

```
| manufacturer | 18/18 (100%) | 18/18 (100%) |
| partNumber | 17/18 (94%) | 17/18 (94%) |
| revision | 18/18 (100%) | 18/18 (100%) |
Matcher verdict vs expected: 20/20 agree.
Reads where a fallback OCR pass was kept: 0.
FALSE UNIQUE MATCHES: 0
OCR (one read, a fresh worker each time, as the app does) | 616 ms | 1754 ms | 2041 ms |
Tokens to verdict ... | 0.005 ms | 0.008 ms | 0.010 ms |
```

Recall, verdicts and false UNIQUE are **identical** to the README (18/18, 17/18, 18/18; 20 of 20; 0). The OCR timing differs from the README's `p50 641 ms, p95 1935 ms` (this run p50 616 ms, p95 1754 ms), which is normal run-to-run variation on this machine; I did not edit it. The run rewrote two measurement output files with new timings and line endings, and I restored them (`git checkout`) so the tree stays clean.

**`node scripts/reset-demo.js --project partwitness-dev --dry-run`:**

```
Project partwitness-dev: the demo workspace is already in its seeded state. Nothing to do.
```

(Node also printed its usual warning about the root `package.json` having no `"type"`.) So the dev project needs no reset right now. The exact command for the owner to run for a real reset, only if a rehearsal changes it:

```powershell
node scripts/reset-demo.js --project partwitness-dev --yes
```

**Git:** `git status` is clean. `.claude/` and `.agents/` are ignored (`.gitignore` lines 10 and 11, confirmed with `git check-ignore -v`).

**Not mine:** something is listening on port 5173 (PID 37476), most likely your own dev server from the Nano run. I did not touch it.
