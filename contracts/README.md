# PartWitness contracts

- `confusable-map.json` maps groups of uppercase characters to a skeleton character. Matchers normalize case and whitespace before using this map for bucket lookup. Exact comparison uses only case and whitespace normalization.
- `prompt-v1.json` stores the capture prompt lines, retry sentence, and runtime-proof prompt under version 1. Capture joins the lines with LF, appends the retry sentence when needed, then appends the JSON array of OCR entries.
- `vectors.json` has `matcher` and `validator` groups. Each matcher case supplies a read, a catalog snapshot, and the expected result kind. Each validator case supplies OCR token objects, raw `proposal` JSON text, an expected `ok` or `throw` verdict, and a reason. Storing raw text preserves signed zero and malformed JSON. OCR indices are zero-based.

The Kotlin client will load the same contracts later.
