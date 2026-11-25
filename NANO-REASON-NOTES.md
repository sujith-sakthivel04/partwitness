# Nano page: reason for every read without a proposal

Changed: `scripts/measure-nano.html`, `scripts/measure-table.mjs`, their tests (`web/measure.test.js`, new `web/measure-reason.test.js`), and `OWNER-CHECKS.md`. Nothing under `web/` other than test files, and not `README.md` or `JUDGE-STRESS-CHECKLIST.md`. (`README.md` shows as modified in the working tree: that is the owner's own edit of the Nano numbers, not mine, and I did not stage it.)

## What interpret() exposes, and the limit

`interpret()` gives a fixed `state` (`proposed`, `timeout`, `capped`, `failed`) and, only for an App Check rejection, `reason: "app-check"`. It does **not** say why a `failed` read failed: the finer reason inside `resilience.js` (`invalid-output` or `sdk`) is dropped before the result is returned, and which check an invalid reply broke (bad JSON, a bad index, a different line) is never recorded. I did not change `web/`. So the codes are:

| Code | From interpret()'s result |
|---|---|
| `-` | state `proposed` |
| `timeout` | state `timeout` |
| `capped` | state `capped` |
| `app-check` | state `failed`, reason `app-check` |
| `no-usable-tokens` | state `failed` and `attempts` is 0 (no model request was made) |
| `invalid-output` | state `failed`, and the result carries a model reply (only its presence is read) |
| `model-error` | state `failed`, no reply (the model call itself failed) |
| `other` | anything else |

`invalid-output` is as fine as the result allows: **I cannot tell "invalid index" from "not JSON" without a change in `web/`** (for example `interpret()` returning the failed check as a fixed code). If you want that split, say so and I will propose the change first.

## What was added

1. A **Reason** column (last), only those codes. The Model state column also prints `other` for any state outside the four.
2. A summary line, e.g. `Reasons for reads without a proposal: timeout 2, invalid-output 1.` (fixed order, or `none`).
3. One discarded warm-up read of the first fixture before the 20, not recorded or counted anywhere. The header says `Timings are after 1 warm-up read (not counted anywhere)` and the latency column says `(after 1 warm-up read)`. It only says so when the page really did a warm-up.
4. Tests: the mapping for every outcome and for odd input; a canary string in the model's text, error message, error name, `reason` or `state` never reaches the table (this found one existing path: the Model state column printed `state` as it was, now fixed); the summary counts; the warm-up comes before the timed reads and its result is dropped.

The end-to-end self-test (`node scripts/measure-nano-selftest.mjs`, stubbed model) still passes with the warm-up and shows the new header line. The page has not been re-run with real Nano.
