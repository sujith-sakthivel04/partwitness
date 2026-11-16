# M-C.1 red-team review: allowlist redaction

Read-only. I changed no source files; the probe scripts live in my scratchpad, not the repo.

**Baseline assumption.** The M-C.1 work is uncommitted: `git status` shows 23 modified files plus `MC1-REPORT.md`, `web/capture.test.js` and `web/test/model-stub.js` untracked. There is no commit named "M-C.1". I reviewed `git diff HEAD` (HEAD is `2a220be`) and read the current code of every file it touches. If you meant a different baseline, tell me which.

**Method.** Every attack below went through the real `makePrivatePayload` then `makeShareablePayload` (`web/privacy/payloads.js`) in Node. A case is a **LEAK** if the secret string is still inside any `ShareablePayload.tokens[].text`. For the capture-handler checks I ran the real `capture.js` inside the same `vm` harness that `capture.test.js` uses. `npm test` reports 104 pass, 0 fail, 1 skipped.

## 1. Verdict

- **The allowlist leaks in every class you listed except unicode lookalikes of catalog words.** The root cause is `withinTwo(value, candidate)` against 1-character revisions (`redact.js:65-66`, `:40-52`): every 1 to 2 character token (100%) and 29.8% of 3-character tokens are "catalog-like". Cue recognition is also ASCII-only and strictly adjacent.
- **The three structural checks you asked for pass:** no crop reaches a model request, both cloud wrappers reject a `PrivatePayload` and 14 forgery attempts, and a stale reply cannot render after reset (6 scenarios).
- So the *type boundary* is sound but the *content* that legitimately crosses it is not safe to send to `PREFER_IN_CLOUD`. Do not wire a cloud call to `ShareablePayload` until R1 to R4 are fixed.
- There is also a crop alignment bug (R5): with nested cues the preview either crashes silently or blurs the wrong box.

## 2. Leak results (real code)

`ok` = secret removed. Secret is the value after the cue unless noted. Tokens come from OCR with bbox, confidence 90.

**Serial cues, merged, split, spaced, lookalike**

| Input tokens | Result | Kept |
|---|---|---|
| `ACME`, `S/N:SYN4471920` (control) | ok | `ACME`, `S/N:` |
| `S/N-SYN4471920`, `S/N：SYN4471920` (fullwidth colon), `S/N∶SYN…`, `ЅN:SYN…` (Cyrillic Ѕ), `s / n: 47` as one token | ok | removed as not catalog-like (length), not by cue |
| `S/N`, `：`, `47` | **LEAK `47`** | `ACME`, `S/N`, `47` |
| `s`, `/`, `n`, `47` (lowercase, spaced) | **LEAK `47`** | `s`, `/`, `n`, `47` |
| `S`, `/`, `N`, `:`, `A7` | **LEAK `A7`** | all of them |
| `S/N`, `﹕` (small colon U+FE55), `47` | **LEAK `47`** | `S/N`, `47` |
| `ЅN:` (Cyrillic Ѕ), `47` | **LEAK `47`** | `47` |
| `S/N​:` (zero-width space), `47` | **LEAK `47`** | `47` |
| `S/N`, `(see`, `47` (filler between cue and value) | **LEAK `47`** | `S/N`, `47` |
| `Serial`, `No:`, `47` | **LEAK `47`** | `Serial`, `47` |
| `SER#`, `47`; `ser`, `no`, `47` | **LEAK `47`** | `47` |
| `S/N:`, `47` and `S/N:`, `SYN4471920` (controls) | ok | cue only |
| `s`, `/`, `n`, `SYN4471920`; `SYN​4471920` with no cue | ok | removed (length), not by `SERIAL_PATTERN` |

**Serials next to, or shaped like, catalog words (two-edit matches)**

| Input tokens | Result |
|---|---|
| `Lot`, `PSU-0X4F-751` (serial = part number plus one char) | **LEAK** `PSU-0X4F-751` |
| `s`, `/`, `n`, `PSU-0X4F-7501` | **LEAK** `PSU-0X4F-7501` |
| `Unit`, `FAN-24V-1207` | **LEAK** `FAN-24V-1207` |
| `PSU-0X4F-750JS` (initials glued on) | **LEAK** `JS` |
| `PSU-0X4F-75012`, `FAN-24V-12099` (work-order digits glued on) | **LEAK** `12`, `99` |
| `ACME12`, `ACME-7` (WO or badge glued to the manufacturer) | **LEAK** `12`, `7` |
| `PSU-0X4F-75О` (Cyrillic О for the last digit) | **LEAK** (kept as a catalog lookalike) |
| `S/N:`, `PSU-0X4F-751` (cue plus catalog-like value) | ok (cue wins) |

**Short tokens (badge ID, work order, bin)**

Survive: `47`, `A7`, `B3`, `C-9`, `8F`, `A12`, `812`, `AC12`, `WO`, `7`, `12`, `99`. Removed: `B123`, `WO-1`.
Measured over the whole `[A-Z0-9]` alphabet:

| Length | Tokens surviving |
|---|---|
| 1 | 36 of 36 (100%) |
| 2 | 1,296 of 1,296 (100%) |
| 3 | 13,921 of 46,656 (29.8%) |
| 4 (20,000 random) | 144 of 20,000 (0.72%) |

**Customer names**

Survive: `MACE`, `Mace`, `ACE`, `ACNE`, `ACME`, `Acme`, `ACMEE`, `ACMES`, `CAME`, `LACME`, `ACER`, `AMEN`, `Bob`, `Jo`, `Ng`. Removed: `Alice`, `ACMEINC`.
(`ACME` is the catalog manufacturer, so a customer called Acme cannot be told apart; the others pass only because of edit distance 2 or length.)

**Unicode lookalikes of catalog words**

`АСМЕ` (Cyrillic) and `ＡＣＭＥ` (fullwidth) are removed (4 substitutions). Not a leak. But zero-width characters inside a kept word are kept verbatim: `AC​ME` survives and carries `AC`.

## 3. Findings

| ID | Sev | File:line | What is wrong | Failing input then wrong behaviour | Fix |
|---|---|---|---|---|---|
| R1 | **High** | `redact.js:55-57`, `:65-66`, `:40-52` | The allowlist includes the four 1-character revisions (`B`, `8`, `C`, `A`) and compares tokens with edit distance 2. Every token of length 1 to 2 is within 2 edits of one of them. | `ACME`, `47` returns `47` in the shareable tokens. Badge IDs, bin numbers, work-order fragments pass. | Compare revisions by exact skeleton only (no edit distance). Never apply `withinTwo` to values shorter than 8 characters. |
| R2 | **High** | `redact.js:3-12`, `:34-38` | Cue detection is ASCII-only and needs the cue in one token immediately before the value (skipping only bare `:=#.` tokens). Spaced (`s / n`), lowercase-split, lookalike-separator, zero-width, Cyrillic, `Serial No:`, `SER#` and "cue, filler, value" all miss. | `s`, `/`, `n`, `47` returns `47` (R1 lets it through). Fullwidth colon, `U+FE55`, `ЅN:`, `S/N​:` all leak. | Normalise first (NFKC, strip `\p{Cf}`, fold confusables for cue matching only), join up to 4 adjacent tokens, then test cue regexes (`S N`, `S/N`, `SN`, `SER`, `SERIAL (NO|NUMBER)?`). Remove every remaining token on that line after the cue. |
| R3 | **High** | `redact.js:65-66` | A serial or work order glued to, or shaped like, a part number or manufacturer is within 2 edits and kept whole. | `PSU-0X4F-75012`, `ACME12`, `FAN-24V-12099`, `PSU-0X4F-751` all leak. A serial that is the part number plus a counter leaks entirely. | Allow near matches only when the token is on the same line as `P/N` and is the single best match per field (R-design below); otherwise exact skeleton equality only. |
| R4 | Medium | `redact.js:65-66` | Names within 2 edits of `ACME`, or any 1-2 letter name, pass. | `Customer:`, `MACE` returns `MACE`; `Bob`, `Jo`, `Ng` also pass. | Manufacturer: exact skeleton only, or at most 1 edit and at least 5 characters. |
| R5 | Medium | `capture.js:208`, `payloads.js:21`, `redact.js:58`, `capture.js:135` | Merging runs three times (capture, `PrivatePayload`, `buildShareableTokens`). `removed[].index` is an index into the third list but `capture.js:135` looks it up in the first. Idempotence is only tested for one input. | `ACME`, `P/N:S/N:47`: capture list has 3 tokens, `removed` says index 3, so `tokens[3].bbox` throws, and the share preview silently does nothing. Case `ACME`, `P/N:S/N:47`, `47`: `removed` index 3 maps to the **other** `47`, so the wrong box is blurred and the real serial pixels stay visible. | Normalise exactly once (in `makePrivatePayload`) and make capture use `payload.tokens`; or make `normalizeTokens` loop to a fixed point and assert idempotence in a test. |
| R6 | Medium | `redact.js:15-31`, `payloads.js:8-11` | Kept tokens are copied verbatim, including zero-width and bidi characters. | `AC​ME` is kept and contains `AC`; hidden characters can smuggle text past review. | Strip `\p{Cf}` and control characters from kept tokens, and reject tokens containing them. |
| R7 | Medium | `redact.test.js`, `privacy.test.js` | The "20 generated serials" test uses 12 to 14 character values (`XQ…9KM77`), and the "unrelated code" test a 10-character value. Neither touches the short or near-catalog regimes where the leaks are. | All 104 tests pass while R1 to R4 leak. | Add the table in section 5. |
| R8 | Low | `crop.js:54-91`, `capture.js:135` | Only OCR-detected removed tokens are blurred. Words OCR missed, and barcodes or QR codes inside the crop bounds, stay legible. Short tokens that R1 keeps (for example `47`) are also not blurred. | A barcode between two text lines is inside the crop and encodes the serial. I did not render a crop; this follows from the geometry. | Also blur any non-text region inside the bounds (or crop to word boxes only) and blur short kept tokens. |
| R9 | Low | `capture.js:132-136` | The `toggle` handler is outside `perform` and outside its `try`. `makeShareablePayload` or `tokens[index].bbox` throwing is an unhandled rejection with no status text. | R5 case: the preview just stays empty. | Move `makeRedactedCrop` setup into the `try`. |
| R10 | Low | `payloads.js:36-38`, `label-fields.js:56` | `removed[].index` points into the pre-removal list but `ShareablePayload.tokens` is compacted, so indices mean different things. After removal, "consecutive" can span a removed token. | `PSU-0X4F-750`, (serial removed), `B`: shareable indices 0 and 1 look adjacent and a proposal `[0,1]` joins them (the line check uses bbox only). | Keep original indices on kept tokens, or reject proposals that span a removed index. |

**Suggested design for R1 to R4 (one change).** A `ShareablePayload` should carry only: (a) prefix tokens, and (b) **at most one token per field class**, chosen as the closest match. Manufacturer and revision match by exact skeleton; part number matches by skeleton, or at most 2 edits when length is 8 or more **and** the token is on a `P/N` line. Everything else is removed. That bounds what can leak to three tokens regardless of OCR noise.

## 4. Structural checks you asked for

**No crop reaches any model request: PASS.**
- With a stub SDK factory I called `generate()` on `localOnly`, `hybridLocalFirst` and `cloudFirst`. Each request was exactly one string part, with no `inlineData` and no serial text (`SYN4471920` absent).
- `PrivatePayload.image` is stored (`payloads.js:20`) but never read by the registry; `ShareablePayload` has no image and `crop` is always `null` (`payloads.js:37`).
- The crop Blob goes only to `URL.createObjectURL` and the preview (`capture.js:149-153`). Both `route()` (`router.js:10`) and `generate()` (`model-registry.js:96`) reject a non-null crop.
- The one image that does reach a model is the fixed synthetic asset in the runtime-proof path (`model-registry.js:17`, `:98-99`), not user data.

**Cloud wrappers reject a `PrivatePayload`: PASS.** For `hybridLocalFirst` and `cloudFirst`, all of these were rejected: a `PrivatePayload`, a plain `{tokens, crop:null}`, `Object.create(ShareablePayload.prototype)` with fields assigned, `structuredClone` output, a `Proxy` of a real payload, and a subclass (the constructor needs a module-private symbol, `payloads.js:3`, `:35`). Only a real `makeShareablePayload` result is accepted. `route(PrivatePayload, {nanoReady:false})` returns `MANUAL`. The weak point is not the type check; it is what a legitimate `ShareablePayload` contains (R1 to R4).

**Reset-session cannot let a stale result render: PASS.** I ran six extra scenarios through the real `capture.js` handlers; the repo's own test only covers a stale **rejection** (`capture.test.js:93`). All passed:

| Scenario | Outcome |
|---|---|
| A. Reset, then the stale call resolves with a **valid** reply, nothing in flight | proposal stays `—`, nothing rendered |
| B. Stale valid reply while the new call is in flight | nothing rendered; new call renders normally |
| C. Stale valid reply after the new call completed | new proposal unchanged |
| D. Load a new label while a call is stale, then the stale reply arrives | nothing rendered |
| E. No reset; the stale reply settles | nothing rendered; Interpret unlocks only after it settles |
| F. Stale reply while reset is still preparing the new model | nothing rendered; Interpret enabled afterwards |

Why it holds: `resilience.js:34` drops a reply once `stopped` is set, the timeout result carries no text, and `capture.js:402` ignores a settle whose `staleOpId` no longer matches. Reset also bumps `opId` (`operation.js:2`) and leaves `draftVersion` alone, so typed values survive.

## 5. Missing tests (failing inputs to add; each should assert the secret is absent from `ShareablePayload.tokens`)

1. `ACME`, `47`, and `ACME`, `7`: expect `47` and `7` removed.
2. `s`, `/`, `n`, `47`; `S`, `/`, `N`, `:`, `A7`: expect value removed.
3. `S/N`, `：`, `47`; `S/N`, `﹕`, `47`; `ЅN:`, `47`; `S/N​:`, `47`: expect value removed.
4. `S/N`, `(see`, `47`; `Serial`, `No:`, `47`; `SER#`, `47`: expect value removed.
5. `Lot`, `PSU-0X4F-751`; `PSU-0X4F-75012`; `FAN-24V-12099`; `PSU-0X4F-750JS`: expect not kept (or kept only as the single best part-number match).
6. `ACME12`, `ACME-7`: expect not kept.
7. `Customer:`, `MACE`; `Bob`; `Jo`: expect not kept.
8. `AC​ME`: expect no zero-width character in any kept token.
9. `ACME`, `P/N:S/N:47`, `47`: expect `removed` indices to line up with the list used for the crop, and the crop blur box to match the first `47`'s source token.
10. Property test: random 1 to 4 character `[A-Z0-9]` tokens next to `S/N` cues expect zero survivors except an exact revision on a `REV` line.
11. Stale reply: add scenarios A to F above to `capture.test.js`.

## 6. Could not verify

- **Real OCR output for these cases.** I fed hand-built tokens; real Tesseract may split or merge differently (for example `S/N:` vs `S/N`), which changes which cue variants occur in practice.
- **Rendered crop pixels.** I checked geometry and blur-box selection only, not an actual JPEG, so R8 (barcodes, un-OCR'd words) is from the code, not an image.
- **A real cloud call.** Nothing calls `cloudFirst` or `hybridLocalFirst` yet, so I could only prove the wrappers' request shape with a stub SDK.
- **Whether a 3 to 4 character false-positive rate matters on real labels.** The 29.8% and 0.72% figures are over a uniform `[A-Z0-9]` alphabet, not real-world serial distributions.
