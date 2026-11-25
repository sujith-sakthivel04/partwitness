# Owner checks: the Gemini Nano run and a real photo

Two things only you can do, because they need Chrome with Gemini Nano and a real phone. Both take about 15 minutes. Nothing here changes any code.

You need: the Chrome profile where Gemini Nano works (the capture page's **Check readiness** says "available" or "downloadable"), Node, and `web/.env.local` filled in (see the README, "Against a real Firebase project").

## A. Run the model over the 20 fixtures

1. In a terminal, from the repository's `web` folder, print the address:

   ```powershell
   cd web
   node ../scripts/measure.mjs --nano-url
   ```

   It prints two lines of steps and an address that starts `http://localhost:5173/@fs/` and ends `/scripts/measure-nano.html?measure=1`.

2. Start the web app in the same folder (leave it running; this is the normal real-mode start, it does not write anything):

   ```powershell
   npm start
   ```

3. In the Chrome profile with Gemini Nano, open the printed address. Without `?measure=1` the page does nothing.
4. Press **Check readiness**. It should say `available` or `downloadable`.
5. Press **Prepare model**. If it downloads, wait until the status says the download finished and availability is `available`. **Run the 20 fixtures** stays disabled until then.
6. Press **Run the 20 fixtures**. It first does one warm-up read of the first fixture (not counted, not shown), then the 20 timed reads, a few seconds each. Do not switch tabs while it runs. If it stops, the status line says which fixture and what error.
7. When the status says "Done", press **Copy table**. The table is one line per fixture, then summary lines. The last column, **Reason**, says why a read produced no proposal, as one of: `timeout`, `capped`, `app-check`, `no-usable-tokens`, `invalid-output` (the model answered but the answer failed the app's checks), `model-error` (the model call itself failed) or `other`; a read that gave a proposal shows `-`. The last summary line counts the reads by reason. The header says the timings are after 1 warm-up read. No model text is ever shown. If nothing is copied, select the text on the page and copy it.
8. Stop the web app with Ctrl+C.

What the table is: the same 20 synthetic labels and the same OCR tokens as `scripts/measure.mjs`, sent to the on-device model only, then checked by the app's own validation and matcher. Look at the last four lines first: **FALSE UNIQUE MATCHES must be 0.** If it is not 0, do not paste anything; keep the table and send it to whoever maintains the repo.

### Paste the numbers into the README

Open `README.md`, section **Measured results**. Replace the words `owner run pending` in the right-hand column on these lines:

| README line | Replace with |
|---|---|
| 100 (Manufacturer) | "Exact fields" line, manufacturer count, as "n of 18" |
| 101 (Part number) | same line, part number count, "n of 18" |
| 102 (Revision) | same line, revision count, "n of 18" |
| 103 (Matcher verdict equals the expected verdict) | "Verdict agrees with expected" line, "n of 20" |
| 104 (False UNIQUE matches) | the `FALSE UNIQUE MATCHES` count, in bold |
| 107 (Model time per read) | "p50 … ms, p95 … ms" from the "Model latency" line |

Line numbers are as of the commit that adds this file; if they have moved, search for `owner run pending`. Add one sentence under the table with your Chrome version and the date. Do not change any other number. Do not paste the whole table into the README; keep it in the commit message or your notes.

### Record the checklist rows

In `JUDGE-STRESS-CHECKLIST.md`:

- **A1** (clear fixture, Prepare model, Interpret tokens): set Status to PASS only if you also did this by hand on `/capture.html`: Clear fixture, Prepare model, Interpret tokens, and the match panel showed a result. In Evidence write the date, the Chrome version, and the "Exact fields" and "Verdict agrees" lines from the table.
- **F1** (Chrome with Gemini Nano, Wi-Fi off): turn Wi-Fi off, reload `/capture.html`, Prepare model, Clear fixture, Interpret tokens. PASS if the model read works offline. In Evidence write the model latency line and "Wi-Fi off".
- If a row did not work, set it to FAIL and write what the page said. Do not edit the Expected column.

## B. One real phone photo

This is the test the synthetic fixtures cannot stand in for.

1. Photograph one real part label with a phone, in ordinary room light, filling most of the frame. Send it to the computer as a JPEG or PNG (under 10 MB).
2. Use the **emulator** stack for this, not the real project: `.\start.ps1`, then open `http://localhost:5173/capture.html`. (Or use real mode but do **not** press Confirm.)
3. Upload the photo with the file picker. Look for:
   - **No crash:** the page stays usable and the status line says something plain. A problem image gives a message, not a blank page.
   - **Tokens look sane:** under "Detected regions", the words are roughly what is printed on the label. Garbled serial numbers are normal; a missing manufacturer or a part number split in odd places is worth noting.
   - **The reading is plausible:** the manufacturer, part number and revision fields (Interpret tokens if the model is ready, or the manual form) are close to the label.
   - **The verdict is plausible and never over-sure:** a part that is not in the catalog should say no match. A look-alike (B/8, 0/O, 5/S) should say two parts look alike. It should **not** say "exact match" for a part you know is not in the catalog.
   - **Time:** it should not take more than about 6 seconds for the model.
4. Write down what you saw (a line or two) in the Evidence of checklist row A1. If anything looked wrong, keep the photo out of the repository (it may show real part data) and describe it instead.

## C. After any rehearsal that approved or saved on partwitness-dev

If you pressed Confirm or Approve on the real project while rehearsing, put it back. This needs `gcloud auth application-default login` once. First look at what it would do:

```powershell
node scripts/reset-demo.js --project partwitness-dev --dry-run
```

Then, if the plan is right, run it:

```powershell
node scripts/reset-demo.js --project partwitness-dev --yes
```

It deletes decisions and observations that were not seeded and puts the six items back to revision 7. It never touches the catalog, members or `config/demo`. To add anything missing from the seed (it never lowers an item):

```powershell
node scripts/seed-project.js --project partwitness-dev --yes
```
