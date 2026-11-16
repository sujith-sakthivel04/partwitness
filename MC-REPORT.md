# PartWitness M-C acceptance

- npm test: pass counts with the new tests listed — **90 passed, 0 failed, 1 skipped**. This includes 59 new passing tests. The preexisting real-model fixture test still skips because no real reply/token pairs are saved.
- npm run build: exit 0
- grep -R "innerHTML" web/*.js: empty
- grep -R "PREFER_" web/*.js: only model-registry.js
- Chrome smoke: crop size/dimensions, preview shows SYN4471920 removed.

Chrome ran real OCR on the worn fixture. The read-only preview rendered an **18,459-byte JPEG at 502 × 327 px**. Its token list omitted `SYN4471920`, and its removal line showed only token 6 and reason `serial-prefix`. A separate EXIF-tagged JPEG produced a **2,515-byte crop at 512 × 384 px** with a grayscale sample and no EXIF marker. The capture page and runtime proof both ran through the local registry wrapper with a simulated Chrome Prompt API. The smoke run observed zero external HTTP requests.

## New tests

- **50 contract vectors** in `contracts/vectors.json`, with 25 named matcher cases and 25 named proposal validator cases. These include the M-A exact/near/ambiguous cases and H3 prefix, serial, non-adjacent, cross-line, and negative-zero cases.
- **2 token-redaction tests** for the worn sample and index-only removal metadata, and for a configurable serial pattern.
- **3 pure crop geometry tests** for label bounds and image clipping, padded blur coordinates after scaling, and portrait limits plus missing-coordinate rejection.
- **4 registry and payload tests** for frozen factory output and redaction, rejection of private and forged payloads on both hybrid wrappers, all router branches, and the source-scan boundary.

## Review sequence

| Commit | Item |
| --- | --- |
| `0e21c57` | M-C baseline, including the preexisting M-B review |
| `a757054` | 1. Shared contracts and vectors |
| `4adc1e7` | 3. Token redaction |
| `5e0a519` | 4. Crop geometry and canvas encoding |
| `79ea227` | 2. Frozen payloads, registry, and router |
| This commit | 5. Share preview and acceptance report |

## Deviations and scope decisions

No functional deviations. Items 3 and 4 were committed before item 2 so the shareable factory could use both redaction helpers from its first commit. The preview commit moves the two contract imports to the top of their modules without changing behavior. Both UI pages select only the local wrapper. No Android files or dependencies changed.

The crop bounds come from OCR boxes. The crop rejects detected serials whose boxes are missing or unusable. Detection covers the word after an S/N prefix and the configured serial pattern; redaction depends on those detections and does not establish that an arbitrary image contains no unrecognized serials.
