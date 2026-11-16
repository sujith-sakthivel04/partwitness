# PartWitness MC1 acceptance

- npm test counts — **104 passed, 0 failed, 1 skipped** (105 total). The golden fixture test skipped because no real reply/token pairs are saved.
- build exit 0
- innerHTML grep empty
- PREFER_ only in model-registry.js
- Chrome smoke with a never-settling model: Interpret stays locked, "Reset model session" recovers, and a typed manual value survives.

Chrome used real browser OCR and the Firebase SDK with a simulated Prompt API. The first model call never settled. At **6,021 ms**, the timeout opened manual entry. Interpret stayed disabled and even a synthetic click could not dispatch another inference. After typing revision C, resetting created a fresh session. A subsequent inference completed and displayed B/8 candidates while the manual input retained C. The reviewer preview omitted the fixture serial, the capture model received OCR text only, and the smoke observed no external HTTP. The fixed, serial-free synthetic image also ran through the separate multimodal runtime proof.

## Coverage

- The allowlist tests cover proportional boxes, merged and separate serial cues (including nested prefix-like serial values), an unrelated ten-character code, worn B/8, two-edit matches, and 20 generated serial-like values. Removal reports carry a normalized token index and reason.
- Registry tests cover branded payloads, null crops, crop rejection, text-only inference for capture wrappers, and a source scan that also checks SDK generation call sites. Interpreter tests reject raw models and check confidence filtering through the registered model stub.
- Stub-DOM tests invoke the actual capture handlers for synthetic re-entry, reset, late rejection, decode and OCR failure, rejected download progress, and final-attempt output. Retry tests run the actual proposal validator, including when response text extraction throws.
- Golden pairs go through `interpret()` with a registered stub that supplies the saved raw response. The fixture token file must include original OCR confidence.

## Scope decisions

Capture inference receives allowlisted OCR text so raw image pixels and reviewer crops stay out of the model input. The original web runtime proof remains multimodal using its fixed synthetic image with the serial line removed. Android was unchanged.

Serial rules remove explicitly marked or recognized serial-like values. An unmarked value that resembles catalog data closely enough can pass the requested edit-distance rule. The allowlist does not establish that every retained word is a genuine catalog field.
