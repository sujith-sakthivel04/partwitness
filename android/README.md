# PartWitness – Android on-device runtime proof

Scope: SPEC.pdf p.19 step 1 ("run PREVIEW_FAST Nano 4 with one Bitmap plus a text prompt, and log
inferenceSource"). One screen, no camera, no ML Kit, no matcher, no sync.

It builds the `localOnly` instance from SPEC p.11: `ONLY_ON_DEVICE`, `OnDeviceModelOption.PREVIEW_FAST`,
no tools, `maxOutputTokens = 200`. It sends the bundled `synthetic_part_label.png`
(regenerate with `python tools/make_label.py`; all values fictional) plus a short text prompt.
The screen shows model status, result, elapsed ms, the SDK's `inferenceSource`, and any SDK error
(class, message, cause chain).

Pinned versions: `firebase-ai:18.2.0`, `firebase-ai-ondevice:16.0.0-beta08`, AGP 8.7.3, Kotlin 2.4.0
(required: firebase-ai 18.2.0 ships Kotlin 2.4 metadata), Gradle 8.11.1, compileSdk 35, minSdk 26.

## 1. One-time Firebase setup (one development project)

1. <https://console.firebase.google.com> → Add project (dev only; e.g. `partwitness-dev`).
2. Project overview → Add app → Android. Package name **`dev.partwitness.proof`**. Skip the
   SDK steps; download `google-services.json`.
3. Put it at `android/app/google-services.json` (git-ignored). The checked-out build currently uses a
   **placeholder** file there; replace it, then rebuild.
4. Build → *Firebase AI Logic* → Get started → choose **Gemini Developer API**. Probably not
   needed for `ONLY_ON_DEVICE` (nothing is sent to the backend), but the SDK needs a valid
   FirebaseApp and this matches the official setup. No App Check and no billing needed for this proof.

## 2. Build

```powershell
cd android
$env:JAVA_HOME = "C:\Program Files\Java\jdk-17"
.\gradlew.bat assembleDebug
```

Set `sdk.dir` in `android/local.properties` to your Android SDK directory, for example `sdk.dir=C:/Android/Sdk`. Git ignores this file.
APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

## 3. Install on the phone

Phone: enable Developer options → USB debugging, connect, accept the RSA prompt.
Run these commands from the `android` directory and set `$SdkDir` to the same SDK directory you used for `sdk.dir`.

```powershell
$SdkDir = 'C:/Android/Sdk'
$adb = Join-Path $SdkDir 'platform-tools\adb.exe'
& $adb devices
& $adb install -r .\app\build\outputs\apk\debug\app-debug.apk
```

## 4. Prepare the model (Wi-Fi on)

The phone must be a device that supports AICore and the Nano 4 preview, enrolled in the
AICore Developer Preview (see the Android Developers blog post
"AI Core Developer Preview"; enrollment details are not in the Firebase docs).

1. Open **PartWitness Proof**, keep it in the foreground.
2. **Check** → status should be `DOWNLOADABLE` or `AVAILABLE`. `UNAVAILABLE` = device or enrollment
   problem (copy the on-screen text).
3. If `DOWNLOADABLE`: **Download** and wait for `completed`, then **Check** → `AVAILABLE`.
4. **Run** once on Wi-Fi to warm up. Note result, elapsed, source.

## 5. Airplane-mode test

1. Enable airplane mode and confirm Wi-Fi and Bluetooth are off.
2. In the app: **Check** (expect `AVAILABLE`), then **Run**. Repeat 2–3 times (first call is cold).
3. Pass = a result on screen with no SDK error. Elapsed should be near the 6 s local budget in SPEC p.13.

For optional USB log capture, reuse `$adb` from the install step. USB debugging works over cable in airplane mode.

```powershell
& $adb logcat -s AICore:* FirebaseAI:* AndroidRuntime:E
```
