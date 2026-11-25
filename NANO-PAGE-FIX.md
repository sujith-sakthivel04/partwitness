# Owner-run page: "The run stopped: TypeError."

## Cause

`scripts/measure-nano.html` imported the app with `../web/...` addresses. The page is served by Vite at `/@fs/<path>/scripts/measure-nano.html`, so those imports resolved to `/@fs/<path>/web/model-registry.js` and so on. Inside the app, Vite rewrites every import to a root-relative address (`/model-registry.js`). The browser treats those as two different modules, so it loaded **two copies** of `model-registry.js` and `privacy/payloads.js`:

- the page made its model wrapper with copy A of `model-registry.js` (`registry.get("localOnly")`);
- `interpret.js` (loaded as part of the app) checks the wrapper with `isModelWrapper` from copy B, whose set of known wrappers is empty.

So the first call, `interpret(model, ...)` on the first fixture, threw `TypeError: Interpretation requires a registry wrapper.` The next problem was queued behind it: the payload from the page's copy of `payloads.js` would have failed the registry's `PrivatePayload` brand check in copy B (`localOnly does not accept this payload type.`). Both come from the same cause.

**The bug was only in the page. Nothing under `web/` was changed.** The app itself loads one copy of each module.

## Evidence

Reproduced in headless Chrome 158 with a stubbed `LanguageModel` (availability `available`, `create()` giving a session whose `prompt()` returns `{"manufacturer":[0],"partNumber":[2],"revision":[4]}`), pressing Prepare model and then Run:

```
before the fix
"afterPrepare": "Model availability: available."
"afterRun": "The run stopped (stopped on clear-01-psu-c.png): TypeError: Interpretation requires a registry wrapper.."
```

(That line already uses the new status format. With the old page it read `The run stopped: TypeError.`.)

What the dev server serves, showing the two address forms:

```
GET /@fs/C:/.../web/interpret.js  ->  import { isModelWrapper, modelEntries } from "/model-registry.js";
the page imported                 ->  "../web/model-registry.js"  (= /@fs/C:/.../web/model-registry.js)
```

The other suspects were ruled out by the same run: it got past the three `fetch` calls (`manifest.json`, `ocr-tokens.json`, the first image), so the JSON is served raw under `/@fs/`, and the `interpret(model, payload, {})` call shape is fine (it runs normally once the modules are one set).

After the fix (the page imports `/model-registry.js`, `/interpret.js`, `/privacy/payloads.js`, `/catalog.js` and fetches `/test/fixtures/measure/...`, the same addresses the app uses):

```
"afterRun": "Done. Copy the table below."
status: Done. Copy the table below.
Model: Chrome Gemini Nano via Firebase AI Logic ONLY_ON_DEVICE, availability available. Browser: Chrome/158.0.0.0. Fixtures: 20.
Exact fields (of 18 labels with true fields): manufacturer 15, part number 14, revision 15.
Verdict agrees with expected: 19 of 20.
FALSE UNIQUE MATCHES: 0.
Reads that did not produce a proposal (timeout, cap or failure): 5.
PASS
```

Those numbers come from the stub (it gives every prompt the same answer) and mean nothing about the model; they only show the page runs to the end. **The page has still not been run with real Gemini Nano.**

## What changed

- `scripts/measure-nano.html`: app imports and fetches use the dev server's own root-relative addresses, with a comment saying why. The status line when a run stops now reads, for example, `The run stopped (stopped on clear-01-psu-c.png): TypeError: <message>.` The message is shown only for our own `Error`, `TypeError`, `RangeError` or `SyntaxError` and is cut at 200 characters; any other error object (a browser or model error) shows its name only. It never reads tokens, fields or image data, and nothing is logged to the console.
- `scripts/measure-table.mjs`: `describeStop` (the status text above).
- `scripts/measure-nano-selftest.mjs` (new): runs the page in headless Chrome with the stubbed model, on its own port (5201) and dummy Firebase settings (it touches no real project). `node scripts/measure-nano-selftest.mjs` prints `PASS`.
- `scripts/measure.mjs`: `startVite` and `launchChrome` are now exported, for the self-test.
- `web/measure-nano-page.test.js` (new): see below.

## Tests

- On the old page: the self-test prints `FAIL: The run did not finish: The run stopped: TypeError.`, and 3 of the 6 unit tests fail. On the fixed page: the self-test prints `PASS`, and all pass.
- Unit tests (always run): no import of the app goes through `../web/`, each root-relative import points at a real file, and `describeStop` shows the message for our own errors but never for a browser or model error (checked with a canary string).
- End-to-end test (runs only with `PW_BROWSER_TESTS=1`, because it needs Chrome and a free port): `PW_BROWSER_TESTS=1 npm test -- measure-nano-page.test.js` passed (7 of 7).
- `npm run verify`: all 7 checks pass, 885 passed, 0 failed.

## For the owner

The address from `node ../scripts/measure.mjs --nano-url` is unchanged. Reload the page (the dev server serves the new file). If a run still stops, the status line now says which fixture and what error; send me that line.
