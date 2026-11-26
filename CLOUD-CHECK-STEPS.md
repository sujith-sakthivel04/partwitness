# Run one real cloud second opinion (owner steps)

Goal: with the real Firebase project `partwitness-dev`, press "Get cloud second opinion" on the **Worn fixture** in Chrome and see a correct answer. This sends only the allowlisted OCR words (no serial number, no image, no crop) to the cloud model, and only after you confirm the preview. It writes nothing to Firestore, so it does not touch the demo data.

I did not use, ask for or write any real token or key. Every value below in angle brackets is a placeholder you fill in yourself. Never paste a token or key into a chat, an issue, a commit or a screenshot.

## 1. One-time setup in the Firebase console (project `partwitness-dev`)

1. **AI Logic.** Open the project, then Build, then **AI Logic**. Make sure it is enabled with the **Gemini Developer API** backend (the app uses `GoogleAIBackend`).
2. **Pick a model name.** On the AI Logic page, choose a Gemini model that your project can call and copy its exact name. You will use it as `<model-name>` in step 3. Use a real name from that page; the app refuses to guess one.
3. **App Check debug token.** Open **App Check**, then **Apps**, then your **Web** app (the one whose config is in `web/.env.local`), then the three-dot menu, then **Manage debug tokens**, then **Add debug token**. Generate your own random value, for example in PowerShell:

   ```powershell
   [guid]::NewGuid().ToString()
   ```

   Paste that value into the console as the debug token and give it a name such as `owner laptop`. Keep the value; you need it once more in step 3.
4. **Enforcement (optional).** If you turn on App Check enforcement for AI Logic, only your registered debug token will work from localhost, which is the point of this check. If enforcement is off, the cloud call can succeed without a token; the check still proves the cloud path works, but it does not prove App Check.
5. If the web API key is restricted, make sure `localhost` is an allowed referrer.

## 2. Put the values in the ignored env file

`web/.env.local` is git-ignored (`git check-ignore -v web/.env.local` prints the rule). It already holds the three Firebase web settings. Add two more lines, with your own values:

```dotenv
VITE_APPCHECK_DEBUG_TOKEN=<the-guid-you-registered>
VITE_CLOUD_MODEL=<model-name>
```

Do not add them to `web/.env.example` or commit the file. The debug token is read only by the dev server (`npm start`), never by a production build.

## 3. Run the app against the real project (read-only for this check)

From the repository root, in PowerShell:

```powershell
cd web
npm start
```

This is the normal real-mode start (no emulator flag). Restart it after editing `.env.local`; Vite reads that file only at start.

## 4. The check, in Chrome

1. Open `http://localhost:5173/capture.html?debug=1`. (`?debug=1` only adds copy buttons for raw output; it is optional.)
2. Press **Worn fixture**. Wait for "OCR read 7 tokens...".
3. If your Chrome has Gemini Nano: press **Prepare model**, then **Interpret tokens**. If not, the manual form fills in by itself; that is fine, the second opinion needs only a local assessment.
4. Open **Preview what would be shared**. Read the list: it must show words such as `ACME`, `P/N:`, `PSU-0X4F-750`, `REV:`, `B` and must **not** show the serial number (`SYN4471920`) or an image.
5. Press **Get cloud second opinion**, then confirm.

Do **not** press Confirm observation or Approve: they would write to the project.

## 5. What a correct result looks like

- The status line goes "Getting second opinion..." and then ends with either **"Second opinion received."** or **"Review both proposals."** (the second one is also correct: the cloud and the local reading disagreed, so a person must look).
- A "Second opinion" box appears. Its engine line reads **"Read in cloud (redacted) (source: in_cloud)"**. If it says "Read on device", the cloud was not used (for example you were offline, or Nano answered); fix that and run it again.
- Its cloud assessment lists the part (`ACME PSU-0X4F-750 Rev B`) and, for the Worn fixture, the catalog result **AMBIGUOUS** with the two candidates `Rev B` and `Rev 8`. Either revision may be the one the cloud model read; what must hold is that the matcher, not the model, says AMBIGUOUS and that nothing is selected for you.
- Nothing about the serial number appears anywhere in the box.

## 6. If something else happens

| What you see | Meaning | What to check |
|---|---|---|
| "This device couldn't verify. Draft saved on this device." | App Check rejected the request, or no debug token reached the page | The token in `.env.local` equals the one in the console (no quotes, no spaces); you restarted `npm start`; the token is not deleted or expired |
| "Second opinion failed. The local assessment is still available." | The cloud call failed for another reason (model name wrong or not enabled, quota, API key restriction, network) | The model name in `.env.local`; AI Logic enabled; browser console (F12) for the SDK's own error text; the same message appears for a missing `VITE_CLOUD_MODEL` |
| "Second opinion timed out. The local assessment is still available." | No answer within 8 seconds | Try again; check the network |
| "You are offline. The cloud second opinion needs a connection. ..." | The browser reports offline and no on-device model is ready | Reconnect and press Confirm again |
| The "Get cloud second opinion" button is missing | There is no local assessment or the share preview is not open | Open the preview first; load a label |

If it works, write the date, the Chrome version and what you saw in your own notes. This check does **not** make checklist row G5 (App Check on a hosted build) pass: G5 still needs a hosted build. Remove `VITE_APPCHECK_DEBUG_TOKEN` from `.env.local` when you are done if you do not want it to stay on disk.
