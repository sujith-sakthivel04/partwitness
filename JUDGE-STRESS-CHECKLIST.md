# PartWitness judge stress checklist

How to use: run each row, then fill Status with PASS, FAIL or NOT RUN, and put evidence in the last column (a test name, a screenshot file name, or a short note). "Auto" means a test should cover it; "Manual" means someone runs it in a browser. Do not change the Expected column to match a fault. Fix the fault instead.

Setup for manual rows (from `web`): window 1 `npm run emulators`; window 2 set `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` and `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, then `npm run seed`; window 3 set `VITE_USE_EMULATORS=1`, then `npm start`. Technician: normal Chrome on `/capture.html`. Reviewer: Incognito window on `/review.html` (separate identity).

## A. Reading a label
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| A1 | Clear fixture, Prepare model, Interpret tokens | Manual | Match panel shows a result; Confirm works after choosing an item | | |
| A2 | Model unavailable (Chrome without Nano, or Firefox) | Manual | Manual form appears pre-filled with a match; no retyping needed; message explains | | |
| A3 | Model times out | Auto | "Model timed out. Enter fields manually."; form seeded; Confirm works | | |
| A4 | Model returns garbage (non-JSON, wrong types, huge, bad indices) | Auto | No crash; manual entry offered; late result never overwrites typed text | | |
| A5 | OCR returns 0 tokens, 1 token, 81 tokens, 10,000 tokens | Auto | Clear message at the cap; nothing throws | | |
| A6 | Wrong file type (txt renamed png), 0-byte file, corrupt PNG/JPEG | Auto | Clear message; page stays usable; next image works | | |
| A7 | Very large file (over 10 MB) and huge pixel dimensions | Auto | Refused or downscaled with a message; page does not freeze | | |
| A8 | OCR never finishes | Auto | Watchdog stops it; manual form shown; second image can be loaded | | |
| A9 | Load a second image while the first is reading | Auto | Only the second image's result is shown | | |
| A10 | Paste 500 characters into each manual field | Auto | Cut to 60 / 40 / 12 with a visible message; nothing over the limit can be saved | | |
| A11 | Ambiguous reading (B/8, O/0, S/5) | Auto | Match is AMBIGUOUS or NEEDS_REVIEW, never UNIQUE; user must choose | | |
| A12 | Blank or whitespace-only fields | Auto | Confirm stays disabled | | |

## B. Offline and the outbox
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| B1 | Save with DevTools Network set to Offline, then back to No throttling | Manual | "Saved on this device", then Synced, no reload | | |
| B2 | Reload the page while offline with a saved row | Manual | Row still listed; no "no membership" flash; syncs when online | | |
| B3 | Close the tab mid-sync, reopen | Auto | Row recovers and syncs exactly once | | |
| B4 | Two tabs save at the same time | Auto + Manual | No duplicate documents; both rows Synced | | |
| B5 | 50 online/offline toggles in a second | Auto | No duplicate documents, no stuck row | | |
| B6 | Lost acknowledgement (commit succeeds, reply dropped) | Auto | Retry finds its own document; one document total | | |
| B7 | Device clock set one year ahead, then back | Auto | Sync is not stalled; rows retry within minutes | | |
| B8 | IndexedDB blocked or unavailable | Auto | Message that observations cannot be saved here; Confirm disabled; reading still works | | |
| B9 | Storage quota exceeded on save | Auto | "Nothing was saved: ..."; no ghost row after reload | | |
| B10 | localStorage blocked | Auto | App works; no crash | | |
| B11 | Access removed (member revoked) | Auto + Manual | Row kept; "Not synced: access removed"; Retry and Export available | | |
| B12 | Free daily quota reached | Auto | "The free daily limit was reached..."; data kept; no retry loop; Retry works later | | |
| B13 | Anonymous user deleted while page is open | Auto | Signed-out state, rows kept, Try the demo works again | | |

## C. Reviewer desk and approval
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| C1 | Reviewer approves a candidate | Manual | "Approved. Decision xxxxxxxx"; item moves from revision 7 to 8 | | |
| C2 | Approve your own observation | Auto + Manual | Button disabled with reason; rules also deny | | |
| C3 | Technician opens the desk | Auto + Manual | "Switch to reviewer to review observations."; no actions | | |
| C4 | Stale observation | Manual | Second confirmation step required; nothing written on Cancel | | |
| C5 | Two reviewers approve the same observation at once | Auto | Exactly one wins; the other sees a revision message; one decision exists | | |
| C6 | Double click on Approve | Auto | One decision; no second "Approved." | | |
| C7 | Network off while on the desk | Manual | Offline banner; Approve disabled; clears when back online without reload | | |
| C8 | Approve with the network dropping mid-write | Auto | Retries with the same id; one decision | | |
| C9 | Listener error (rules deny or network) | Auto | Message with Retry; no blank screen | | |
| C10 | Access removed while on the desk | Auto | Actions hidden; clear message | | |
| C11 | Demo closed (`config/demo.joinOpen` = false) | Auto + Manual | "The demo is closed."; no join buttons; members keep read access | | |
| C12 | Evidence crop shown, missing, or fails to load | Auto + Manual | Image, "No crop shared.", or an error message; never a crash | | |
| C13 | Item with 200 observations | Auto | Desk stays responsive; only the selected item is listened to | | |

## D. Hostile data and security
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| D1 | HTML or script text in observation fields, item ids, part text | Auto | Shown as plain text; no element created from data | | |
| D2 | Right-to-left override and zero-width characters in a part number | Auto | Shown as visible markers; approval sends the real part id | | |
| D3 | 10,000-character field in a hostile Firestore document | Auto | Display capped; other cards still render | | |
| D4 | Malformed observation document (missing fields) | Auto | Row degraded, no crash, other rows fine | | |
| D5 | Rules: non-member, signed-out, revoked member, other workspace | Auto | All denied (rules tests) | | |
| D6 | Rules: forged actorUid, forged decidedAt, wrong stale flag, replayed batch | Auto | All denied (rules tests) | | |
| D7 | Revoked member tries to rejoin | Auto | Denied | | |
| D8 | Kill switch closed: join and role switch | Auto | Denied; existing members keep read access | | |
| D9 | `innerHTML` anywhere in `web/` | Auto | `git grep` is empty | | |
| D10 | Secrets, tokens, local paths in the repo and history | Auto + Manual | None found (run the scan before the repo is made public) | | |

## E. Privacy
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| E1 | Serial number and canary strings never leave the device | Auto | Not in any request, log, storage entry or export | | |
| E2 | Crop shared only when the box is ticked, redacted | Auto + Manual | Crop absent by default; present and redacted when ticked | | |
| E3 | Cloud second opinion needs explicit confirmation | Auto | No cloud call before the confirm click | | |
| E4 | Cloud payload contains only allowlisted tokens | Auto | Exact payload matches the preview | | |
| E5 | Debug copy buttons hidden by default | Auto | Not shown without `?debug=1` | | |

## F. Browsers and devices
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| F1 | Chrome with Gemini Nano, Wi-Fi off | Manual | on_device reading works offline | | |
| F2 | Chrome without Nano | Manual | Manual path works end to end | | |
| F3 | Firefox | Manual | App loads; reading falls back to cloud or manual with a clear message; save and sync work | | |
| F4 | Safari or Edge, if available | Manual | App loads; manual path works | | |
| F5 | 375 px wide screen on capture and review pages | Manual | Nothing cut off; all buttons usable | | |
| F6 | Keyboard only (Tab, Enter, Space) | Manual | Every action reachable; visible focus; status text announced | | |
| F7 | Reduced motion and zoom 200% | Manual | Page remains usable | | |

## G. Judge-facing basics (M-F)
| ID | Scenario | Type | Expected | Status | Evidence |
|---|---|---|---|---|---|
| G1 | `npm test` twice in a row on Windows | Auto | Exit 0 both times; no Java process left | | |
| G2 | `npm run verify` | Auto | Only PASS lines | | |
| G3 | Reset demo script | Auto | Restores seeded state; safe to run twice; refuses without `--yes` | | |
| G4 | Hosted build (after hosting) works without Nano | Manual | Join, save, sync, review, approve all work | | |
| G5 | App Check enforced on the hosted build | Manual | Real users unaffected; direct API calls without a token denied | | |
| G6 | README run instructions work from a clean clone | Manual | A new machine reaches a working demo with the written steps only | | |
| G7 | Measured accuracy and timing on the 20 fixtures | Manual | Numbers recorded in the README | | |

## Known limits (fill in as found)
| Limit | What the user sees |
|---|---|
| Spark daily quota reached | "The free daily limit was reached. Try again tomorrow." Saved data stays on the device. |
| No Gemini Nano on the device | Reading falls back to manual entry or the confirmed cloud second opinion. |
| Browsers without IndexedDB | Observations cannot be saved on this device; the message says so. |
