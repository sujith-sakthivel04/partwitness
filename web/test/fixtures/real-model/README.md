# Real model replies

Open `/capture.html?debug=1`, interpret a synthetic fixture, and click **Copy raw model output**. Save only the raw reply from the synthetic fixture in this directory. Use `.json` for JSON replies or `.txt` for malformed replies. Review the contents before saving.

Save the corresponding OCR tokens as `<name>.tokens.json` alongside `<name>.json` or `<name>.txt`. The token file is a JSON array in original OCR index order. Use strings, or objects with `text` and the OCR `bbox` and `lineIndex` when known, so same-line validation can run. `npm test` reports validation for each pair by name.
