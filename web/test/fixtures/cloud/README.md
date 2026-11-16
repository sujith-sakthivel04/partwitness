# Cloud second-opinion fixtures

Use a synthetic label and open `/capture.html?debug=1`. Run the local assessment, open **Preview what would be shared**, choose **Get cloud second opinion**, and confirm the listed tokens. The copy buttons appear when the SDK reports a cloud response.

- **Copy raw cloud response** preserves the raw reply. Save it as `<name>.json` or, for malformed output, `<name>.txt`.
- **Copy redacted token list** copies the redacted OCR list with confidence and index order so the same prompt-token selection can be reconstructed. Save it as `<name>.tokens.json`.

Review both files before saving. Keep Firebase credentials, App Check tokens, and private label images out of this directory.
