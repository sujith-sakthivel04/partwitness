# Real model replies

Open `/capture.html?debug=1`, interpret a synthetic fixture, and click **Copy raw model output**. Save only the raw reply from the synthetic fixture in this directory. Use `.json` for JSON replies or `.txt` for malformed replies. Review the contents before saving.

Save the corresponding OCR tokens as `<name>.tokens.json` alongside `<name>.json` or `<name>.txt`. Use a JSON array in the OCR panel's displayed index order, with `text`, original `confidence`, and `bbox` and `lineIndex` when available. The panel splits merged prefix/value tokens before numbering them. `npm test` replays each pair through the production interpreter with a stubbed model response.
