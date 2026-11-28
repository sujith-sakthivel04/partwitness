# PartWitness on Chrome

Two pages use Chrome's on-device model. **Capture** (`/capture.html`) sends the model a text prompt of filtered, numbered OCR tokens and no image. The **runtime proof** (`/proof.html`, described below) is a separate check that sends one bundled synthetic image; the image-input flag in the proof setup applies to that page. Details: [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

## Read a part label

Use the same Chrome profile and Firebase Web config as the runtime proof below. From `web`, run `npm.cmd ci` once while online to install the pinned dependencies, then run `npm.cmd run start`. Open **http://localhost:5173/capture.html**. The runtime proof is at **http://localhost:5173/proof.html**.

**Manual test.** With the Chrome model already downloaded, disconnect the internet and reload the capture page. Click **Prepare model**, then **Clear fixture** and **Interpret tokens**. Confirm the numbered OCR words, the proposed indices and the reconstructed fields, and expect just Rev C. Repeat with **Worn fixture**. An OCR reading of B or 8 should produce both candidates and leave both unselected. Choose the revision only after comparing the label. Load your own PNG or JPEG crop with the file picker to repeat the flow.

OCR runs in a browser worker from localhost assets. The image, tokens, proposal and candidate choice stay in the page session. Firebase AI Logic's `ONLY_ON_DEVICE` model receives only numbered, allowlisted OCR words. The preview shows a separate reviewer crop. The code validates every proposed index before matching reconstructed OCR text. It retries invalid model output once within the six-second deadline. An unreadable or unmatched field can produce no candidate.

`npm.cmd test` runs the focused validation and catalog tests. `npm.cmd run build` builds both pages and includes the OCR assets for offline use.

## Run a cloud second opinion

In the Firebase project, enable AI Logic with the Gemini Developer API. **Local development:** register a debug token for the Web app under **App Check → Apps → Manage debug tokens** and add it to the ignored `web/.env.local` as `VITE_APPCHECK_DEBUG_TOKEN` (the code reads it only in development, never in a production build; delete the token in the console when you are done). **Production build:** create a score-based reCAPTCHA Enterprise Website key that allows only the hosted domains, register it for the Web app under App Check, and set it as `VITE_RECAPTCHA_SITE_KEY`; never put a debug token in a production build. Set `VITE_CLOUD_MODEL` to the explicit Gemini Developer API model (the hosted demo uses `gemini-3.5-flash-lite`; check its free quota in the Google Cloud console first), then restart Vite or rebuild. [Firebase AI Logic App Check setup](https://firebase.google.com/docs/ai-logic/app-check)

Run a local assessment (with a model, or from the OCR text when the browser has none), click **Ask for a second opinion**, read what would be shared (the numbered text tokens only; no serial, no image) and press **Send for second opinion**. Nothing is sent before that press. The request makes one attempt of up to 30 seconds and does not retry by itself; the answer is shown as a second opinion only when its source is the cloud (a Nano answer after a failed cloud call is not shown as one), and it never replaces or approves the saved observation. Use `/capture.html?debug=1` to [save the raw cloud reply and redacted tokens](test/fixtures/cloud/README.md). Keep the debug token in the ignored local environment file.

## Chrome runtime proof

This page exercises the offline desktop Chrome part of the runtime gate on spec p. 19. It uses Firebase JS SDK 12.19.0 and a fixed synthetic PNG with the serial line removed.

## 1. Get the development project's Firebase Web config

In the [Firebase console](https://console.firebase.google.com/), open the existing development project. Go to **Project settings → General → Your apps**. Select its Web app if there is one. Otherwise choose **Add app → Web** (`</>`), give it a nickname such as `PartWitness Chrome proof`, and register it. Firebase Hosting is unnecessary for localhost.

Under **SDK setup and configuration**, choose **Config** and copy the Web app's three values into `web/.env.local` as shown below. Use the Firebase Web app's `apiKey`, `projectId` and `appId`. A Gemini API key is not used by the web app. The SDK requires these Firebase options when constructing the model. This proof takes the SDK's local branch, so it has no cloud request that needs App Check.

```dotenv
VITE_FIREBASE_API_KEY=<apiKey>
VITE_FIREBASE_PROJECT_ID=<projectId>
VITE_FIREBASE_APP_ID=<appId>
```

[Firebase Web registration](https://firebase.google.com/docs/web/setup) · [Firebase config fields](https://firebase.google.com/docs/web/learn-more#config-object)

## 2. Start the page on Windows

Use Node.js 22.12 or later on the 22.x line, or Node.js 24 LTS. Run these commands in PowerShell from the repository root. Skip the copy step if you already have `.env.local`.

```powershell
Set-Location .\web
Copy-Item .env.example .env.local
notepad.exe .env.local
```

Save the three values in Notepad, then run:

```powershell
npm.cmd ci
npm.cmd run start
```

Leave this PowerShell window running. If you edit `.env.local`, stop the server with Ctrl+C and start it again. Once dependencies are installed, the localhost server and all page assets work without internet access.

## 3. Prepare the model while online

1. Use desktop Google Chrome 139 or newer. Check for updates at `chrome://settings/help`.
2. Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and relaunch Chrome. If the flag is absent, use the page's readiness check to see whether the current Chrome build already exposes image input.
3. Open **http://localhost:5173/proof.html** in that same Chrome profile. Click **Check readiness** to refresh the Chrome status. **Prepare model** is available for `available`, `downloadable`, and `downloading`.
4. Click **Prepare model** even if Chrome already reports `available`. This runs the Firebase SDK's per-page initialization. On the first download, keep Chrome open on an unmetered connection and wait for **Ready to run**. Then click **Run inference** once.

If the page shows `unavailable` or **API unavailable**, check the Chrome version, flag, profile and supported hardware. Chrome documents at least 22 GB free on the profile volume and either more than 4 GB of VRAM or at least 16 GB of RAM and four CPU cores. `chrome://on-device-internals` shows Chrome's model information. Download and inference errors appear on the page with the original exception name, code if supplied, message and cause. [Firebase hybrid Web guide](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [Chrome Prompt API requirements](https://developer.chrome.com/docs/ai/prompt-api#review_the_hardware_requirements)

## 4. Repeat offline

1. Keep the PowerShell server running. Enable Windows airplane mode or turn Wi-Fi off. Disconnect Ethernet and any tethering. Use Windows network settings for this test so Chrome can still reach localhost.
2. Reload **http://localhost:5173/proof.html** in the same Chrome profile to clear the online result. Confirm `available`, click **Prepare model**, then click **Run inference**. Repeat **Run inference** once more.
3. Capture each fresh result, elapsed time and SDK source if present. SDK 12.19.0 reports `on_device` for successful local calls. The page also logs the raw source in the Console. An offline pass is fresh nonblank generated text with no error and, if the SDK exposes a source, `on_device`.
4. Compare the text with the fixture fields `PSU-0X4F-750` and `B`. Record any field errors separately from runtime success. Compare the elapsed time with the 6 s local budget on spec p. 13.
