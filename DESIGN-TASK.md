# Frontend redesign: a distinct identity for PartWitness

Read CLAUDE.md first. Everything in it applies. Also read ME4-REPORT.md and ME5-REPORT.md so you know which behaviors and tests exist.
Web only. UI files only (HTML, CSS, the view code, the shared header). Do NOT change `firestore.rules`, the sync worker, `approve.js` logic, the matcher, the privacy code or any contract. If a UI change needs a logic change, make it minimal, test it, and list it in the report. No framework, no UI library, no animation library, no CDN assets of any kind, no `innerHTML`. Do NOT deploy anything and do NOT touch the real Firebase project. Do not add runtime dependencies. Fonts are local files (see Type).

## Why
The product works and is tested, but it looks like a developer tool. Judges decide in seconds. The owner wants a frontend that is unique, interactive and attractive, and explicitly rejects the generic AI look: the purple and blue theme, green-based themes, and template layouts.

## The subject (design from this, not from a template)
PartWitness verifies part labels. A technician photographs a label, the app reads it on the device (even offline), flags characters that could be mistaken for each other (B and 8, O and 0, S and 5), and a second person records which catalog part the label really shows. The words in the product's world are: label plate, stamp, inspection tag, evidence, witness, caliper, redline, highlighter, ledger, revision. Audience: hackathon judges (seconds of attention, then a video), and technicians and reviewers on a shop floor. The page's first job is to make someone understand in ten seconds that a look-alike character can be a real mistake, and that this app catches it.

## Hard rules for the look
- No hue in the blue, purple, teal or green families anywhere: not in backgrounds, links, focus rings, charts, shadows, borders, or success states. Success is shown with ink, yellow and a stamp, never green.
- Avoid these template tells: a cream background with a serif display and a terracotta accent; near-black with one acid-green or vermilion accent; a broadsheet look with hairlines and zero radius; identical rounded cards with the same soft shadow; gradient washes; a tracked ALL-CAPS eyebrow above every heading; meta strings joined with middle dots; "WORD — fragment" labels; an arrow appended to every button; one word of a headline in a different color or italic; numbered 01/02/03 markers unless the content is a real sequence.
- Spend boldness in one place: the label plate (below). Keep everything around it quiet and disciplined.

## Starting direction (you may refine it, and must justify each change in the design plan)
- **Palette** (names are mine, values are starting points; compute contrast and adjust): concrete #E4E6E8 (page), ink #121417 (type and plates), steel #8C929A (secondary, kept neutral so it has no blue cast), highlighter #FFD60A (what the model picked, selection, focus), safety orange #FF5A1F (ambiguity and warnings, used as a fill or border with ink text, never as text on concrete), oxblood #6B1A22 (decisions, rejections, the approval stamp).
- **Type:** two clearly different families plus one for label data, all OFL and self-hosted as latin-subset woff2 under `web/public/fonts/` with their license files, total under 250 KB. Suggested: a condensed industrial display (for example Big Shoulders Display, or Archivo on its condensed or expanded width axis), a plain readable text face (Archivo or Public Sans), and a data face that makes look-alikes visibly different (B612 Mono or Atkinson Hyperlegible Mono, with a slashed or dotted zero). The label data face is used for label text only, not for generic small UI labels. You may fetch the font files once with npm or a download and commit the woff2 and license, but no font package may remain as a dependency. Headline type is an active part of the design (size, width and weight chosen on purpose), not a neutral carrier.
- **Layout:** left-aligned, wide margins, a strong baseline grid. The label plate is large and sits at the top of the landing page. Everything else is quiet text and one thin vertical rail for navigation. Sentence case everywhere. Lines under 70 characters.

## Signature moment: the label plate (interactive and real)
Build the plate in HTML and CSS (or inline SVG made with `createElementNS`), never as an image. It shows a sample label (the existing fixture text: ACME, PSU-0X4F-750, a revision) in the data face on a stamped, slightly worn plate. Every glyph is a real element.
- Glyphs that belong to a confusable group (use `contracts/confusable-map.json` through the same import `web/catalog.js` uses) are focusable buttons. Click, tap, or press Enter or Space to cycle the glyph through its group (B, 8, then back). Arrow keys move between glyphs.
- A status line under the plate is computed live with the REAL matcher (`createCatalogMatcher` over the real catalog rows): "Two catalog parts look like this", "One part matches exactly", "No catalog part reads like this". Nothing is faked.
- One orchestrated entrance, once on page load: a scan sweep crosses the plate, the characters the reader picked out get a highlighter mark in sequence, the ambiguous glyph gets an orange ring, and the status line settles. A "Replay" button repeats it. With `prefers-reduced-motion` the end state is shown immediately and nothing moves.
- A "What leaves the device" toggle beside the plate shows the redacted view: the serial number line blacked out and only the allowlisted tokens shown (reuse the existing redaction logic for the demonstration; do not duplicate the allowlist).

## Screens
1. **Landing page at `/` (index.html).** The plate, one headline that says what the product does in plain words, a single "Try the demo" button (same behavior as today: it goes to the capture page and starts the demo), a secondary text link to the reviewer desk, and a short passage on privacy with the "What leaves the device" toggle. Explain the three steps (reads on the device, flags look-alikes, a person confirms) as annotations on the plate with leader lines, not as three identical cards. Numbering is fine here because it is a true sequence. Move the old Chrome runtime proof to `proof.html` (keep its script and tests working, update `vite.config.js` and any links).
2. **Capture (capture.html).** A workbench in three stages with a clear current stage. Keep every element id that `capture.js` and the tests use. Restyle only, unless the token overlay below is possible. The label image is large; if the OCR tokens carry bounding boxes, draw them over the image as highlighter strips, and hovering or focusing a token chip highlights its strip (check `ocr.js` first; if there are no boxes, do not change OCR, just style the chips as stamped strips). Ambiguity is shown with the orange ring and the candidate parts side by side. The Confirm action reads as one deliberate button.
3. **Review (review.html).** The observed plate on the left, candidate parts as smaller plates on the right, and a character-by-character comparison: characters that differ are marked in highlighter, characters that are look-alikes of each other are ringed in orange, so the reviewer sees exactly where the doubt is. The Approve button is a stamp: pressing it plays a short press animation and the card shows the oxblood decided mark with the revision change (for example 7 to 8) in a small ledger of decisions. Stale, own, offline and error states keep their existing text and reasons.
4. **Shared shell.** A header with the wordmark (set with your display type, not an icon), the Capture and Review links, the role, and the sync tape: a strip that shows the current state of saving. "Saved on this device" is the orange hatched state, "Synced" the solid ink state, and the existing failure states stay readable. The transition between them is the one motion that answers the user's action. Keep the exact chip texts the tests assert.

## Quality floor (do not announce it, just meet it)
Responsive at 375, 768, 1280 and 1920 px with no horizontal overflow. Visible keyboard focus on every control (use a double ring of ink and highlighter, not a blue ring). Targets at least 44 px at 375 px. `prefers-reduced-motion` respected everywhere. Text contrast at least WCAG AA, computed, with a test (see below). Works fully offline: no external URL of any kind in the HTML, CSS or JS output. Plain-language copy: sentence case, active voice, buttons say what happens ("Try the demo", "Approve ACME PSU-0X4F-750 Rev C"), errors say what went wrong and what to do, empty states invite the next action. Keep every message string that existing tests assert, and change a test only when its assertion was about layout, and say why in the report.

## Process (follow this order)
1. Before any code, write `docs/design-plan.md`: the palette with names and hex values, the type roles, a layout concept with ASCII wireframes of the landing page, capture page and review page, and the principles. Then review the plan against the "template tells" list above and against what you would produce for any similar product; revise anything that reads like a default and write down what you changed and why. Commit the plan.
2. Build in the commit order below. After each screen, take screenshots in the browser pane at 375 and 1280 px, look at them, and critique them honestly. Fix what looks generic or crowded. Remove one decoration before you finish each screen.
3. Keep screenshots of the final screens in `docs/screenshots/` (PNG, under 300 KB each) for the README.

## Commits (one each, `npm test` green before each)
0. Baseline: this file, then the design plan.
1. Design tokens, local fonts, base styles, focus and motion rules, the shared header and sync tape (`nav.js`, `style.css`).
2. Landing page and `proof.html`.
3. Capture workbench.
4. Review desk.
5. Polish, accessibility numbers, page weight, screenshots.
6. Stretch (only if time remains): favicon as an SVG and a 1200x630 social preview image made from the plate.

## Tests to add (in the style of `style-rules.test.js`)
- No hex or named color in any shipped CSS or inline style has a hue between 75 and 290 degrees with saturation above 12 percent (this bans green, teal, blue and purple while allowing neutrals, yellow, orange, red and oxblood). Parse the CSS custom properties and every literal color.
- WCAG AA contrast (4.5 for body text, 3 for large text and UI borders) for every text-on-background pair the tokens define, computed in the test.
- No `http://` or `https://` URL in any shipped HTML, CSS or JS except documentation links in comments or in `<a>` elements that the user clicks; no `@import url(` and no font from a CDN.
- `prefers-reduced-motion` has a block that disables the plate animation, the stamp animation and the sync transition.
- The glyph cycling uses only characters from the confusable map (a test over every group), and the plate status text comes from the real matcher (a test with the seeded catalog).

## Acceptance (paste results verbatim in DESIGN-REPORT.md)
1. `npm test` in `web/` exits 0, with the new test count. `npm run verify` prints only PASS lines. `npm run build` exits 0.
2. `git grep -n innerHTML -- web` is empty. `firestore.rules` has no diff.
3. Screenshots at 375, 768, 1280 and 1920 px for the landing page, capture page and review page, listed in the report with their file names. Describe in two sentences what makes each one specific to PartWitness, and name one thing you removed.
4. A table of contrast ratios for every color pair, and the page weight of each page (HTML, CSS, JS, fonts), compared with before.
5. A list of every logic or test change outside pure styling, with the reason.
6. What was verified in the browser pane and what was not (real keyboard use, real phone, 200 percent zoom, reduced motion are manual checks for me).

## Out of scope
Backend, rules, sync, approve logic, App Check, hosting, README text, the demo video, Android, dark mode, any new runtime dependency. If something here conflicts with the code, choose the most reasonable option, note it in the report, and keep going. Stop and ask only for an irreversible decision.
