# PartWitness M-D acceptance

- npm test counts — **113 passed, 0 failed, 1 skipped**. Nine tests were added. The preexisting real-model fixture test skips because there are no saved reply/token pairs.
- build exit 0
- innerHTML grep empty
- PREFER_ only in model-registry.js
- git grep for the debug token pattern returns nothing
- Chrome smoke with a simulated cloud model showing the confirm gate and the disagreement view.

Chrome ran real OCR and the Firebase SDK against simulated App Check and inference responses. Opening the preview and pressing **Get cloud second opinion** made zero inference or attestation requests. The confirm click generated one simulated cloud inference request containing the same numbered, redacted tokens shown in the preview. It contained neither the serial value nor an image. The SDK reported `in_cloud`. The UI showed the local B/8 ambiguity beside the simulated cloud no-match result and preserved the local choices. Debug copy preserved the raw reply and copied the corresponding redacted token list. No real external HTTP requests were made.

The App Check tests verified one forced refresh and one same-operation retry, then the requested status and local persistence of the manual fields. A separate production build check verified that a harmless development-token marker was absent from the output.

## Review sequence

| Commit | Item |
| --- | --- |
| `b1f594e` | M-D baseline, including the existing MC1 work and review |
| `18673de` | 1. App Check initialization, recovery, and manual draft |
| `74bad26` | 2. Explicit cloud model settings |
| `0760e38` | 3. Preview, confirmation, routing, and disagreement |
| `b4632d5` | 4. Boundary, recovery, consent, and disagreement tests |
| This commit | 5. Debug fixture capture and acceptance report |

## Deviations

No scope deviations. Real inference is reserved for the manual run. App Check recovery gets one retry within the existing deadline even if the first attestation rejection occurred on an ordinary retry. If browser storage is blocked, the form stays usable and the status says the draft remains open. Android was unchanged. Firebase credentials and the App Check debug token stay in ignored local configuration.

## Real run
