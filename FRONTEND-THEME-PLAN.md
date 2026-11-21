# PartWitness Frontend Plan: the "Scanline" theme

Status: approved direction, not yet implemented. Owner: Sujith. Target: web only (#BuildHybridAI, submit by Nov 30, 2:00 pm PST).
Replaces the current "label plate" look (concrete, ink, highlighter, orange, oxblood). The owner wants a new, creative, distinctive theme. It must stay minimal and professional, and avoid generic "AI slop", basic purple/blue, and green-based looks.

---

## 1. Decision record

| Question | Decision |
|---|---|
| Why a new theme | The current look reads as the old theme; the owner wants a genuinely new identity. |
| Concept | A barcode scanner's red laser over a dark inspection bench. "Scanline": warm near-black surfaces, bone-white type, one signal colour (laser red). |
| Why it fits the product | PartWitness reads labels deterministically (barcode/OCR) and keeps a witnessed record. The laser line, viewfinder brackets and instrument readouts are literally what the product does. |
| Design rules | The existing design rules and tests are **deliberately amended** (section 11). They are not bypassed or deleted. Every change is listed, justified and tested. |
| Unchanged | Product logic, data flow, privacy rules, firestore.rules, element ids, message strings, matcher behaviour. |
| Framework | Plain HTML, CSS and JS as in the repo. No new runtime dependency. No WebGL. |

## 2. Invariants (must hold at every commit)

1. `firestore.rules` unchanged. `npm run verify` passes all checks. The existing test suite passes (674 at last report); tests may only be amended where section 11 says so.
2. Every existing element id and user-facing message string stays exactly as is (tests depend on them).
3. No change to data flow or privacy behaviour: no crop to any model, the allowlist redaction stays, the redaction preview stays, and the hostile-data rendering (visible bidi and control characters) stays visible.
4. All assets same-origin, so the later CSP work (M-F) stays possible: self-hosted fonts, no remote images or fonts, no inline event handlers, styles live in CSS files.
5. Every number on screen is either computed by real code on that page, counted from the real catalog or fixtures, or labelled "Sample data". Never an invented figure.
6. Copy follows product truth. Say "label" or "barcode" only according to what the shipped code actually reads.
7. Work happens on a branch (`theme/scanline`). The M-E5 hardening milestone takes priority; merge only when `npm run verify` is green and there are no conflicts with M-E5 files (test runner, fuzz, limits).

## 3. Theme concept: Scanline

Mood: a quiet instrument in a dark room. One red line does all the talking.

Rules of the look:
- **One signal colour.** Laser red is scarce: at most about 5% of any screen's pixels and at most one laser element per zone (nav, hero, table, drawer). Its jobs: the scan line, focus rings, the active or selected marker, the witnessed stamp, and destructive states.
- **Everything else is warm neutral**: near-black, graphite, bone, muted stone. No blue, purple or green anywhere, including gradients and shadows.
- **Instruments, not decoration.** Mono readouts, viewfinder brackets, tick marks, index chips. Nothing exists only to look nice.
- **Success is inverted, not green.** "Matched" is a bone-filled pill with dark text and a check glyph. This keeps the palette honest and is the theme's one memorable choice.

## 4. Design tokens (CSS custom properties, single source: `web/tokens.css` or the repo's equivalent)

### Colour (dark is the default theme)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0C0B0A` | page ground |
| `--surface-1` | `#141311` | panels, table body |
| `--surface-2` | `#1B1A17` | raised rows, inputs, readout wells |
| `--surface-3` | `#23211D` | hover, selected row base |
| `--line` | `rgba(237,231,219,0.10)` | hairlines |
| `--line-strong` | `rgba(237,231,219,0.18)` | focused or structural lines |
| `--text` | `#EDE7DB` | primary (bone) |
| `--text-mute` | `#A39D91` | secondary |
| `--text-faint` | `#6F6A60` | decorative only; fails AA as text, never use for readable text |
| `--laser` | `#FF3B30` | signal (about 5.5:1 on `--bg`) |
| `--laser-soft` | `rgba(255,59,48,0.14)` | selected-row wash, glow base |
| `--amber` | `#F2B24A` | needs review |
| `--bone` | `#EDE7DB` | inverted "matched" pill, primary button fill |

Claude Code must verify every text and pill pairing with a script and adjust values to reach WCAG AA (4.5:1 body, 3:1 large and UI components). The numbers above are the starting point, not a guarantee.

### Optional light variant "Paper" (P2 only, via `prefers-color-scheme`)
`--bg #F4F0E8`, `--text #14120F`, `--laser #D92B20`, same structure. Skip entirely if time is short.

### Type (self-hosted WOFF2, Latin subset, `font-display: swap`, preload the two critical files)
| Role | Family (SIL OFL) | Use |
|---|---|---|
| Display | Instrument Serif (regular plus italic) | one phrase per landing section; italic for emphasis |
| UI | Geist (variable) | all interface text, body 14px / 1.5 |
| Data | Geist Mono | IDs, counts, dates, token indices, readouts; `font-variant-numeric: tabular-nums` |

Budget: all font files together at most 150 KB. Verify each licence is OFL and store the licence text beside the files. If a family is unavailable, pick the closest OFL equivalent and say so.
Uppercase is allowed only for small mono instrument labels and stamps (11px or larger, tracked), never for headings or buttons.

### Space, radius, depth
- 4px base scale. Radii: 2px for data controls and pills' squared variant, 6px for panels, 999px only for the nav pill.
- Depth comes from lit edges, not blur: panels get a 1px top highlight (`inset 0 1px 0 rgba(237,231,219,0.06)`) and a hairline border. No drop-shadow stacks.
- **Glass**: only the floating nav pill, the drawer scrim and the sticky action bar (blur 12px max, hairline edge, solid fallback when `backdrop-filter` is unsupported).
- **Readout well (debossed)**: only OCR value fields and the token strip: `--surface-2` with an inner shadow. Used nowhere else.

## 5. Signature elements

1. **Laser line.** A 1px `--laser` line with a soft 8px glow, used in three places: the hero plate sweep (once on load), a 2px scroll-progress line at the top of the landing page (`transform: scaleX` only), and the capture page while OCR runs (indeterminate sweep, stops when done or failed).
2. **Viewfinder brackets.** Four corner brackets (12px, 1px, `--text`) around the label crop in the hero, the capture crop and the review evidence crop. On focus or hover they "lock on": they move 6px inward over 160ms. Pure CSS, transform only.
3. **Index chips.** OCR tokens render as mono chips `[03]  B8-4210`. Confusable characters (B/8, O/0, I/1) carry a thin laser underline. Hover or focus shows the real candidate resolution from the matcher, never invented text.
4. **Readout HUD.** A one-line mono strip under the plate: engine, token count, elapsed time. Values come from the real run on the page; before a run they show an em dash.
5. **Torch reveal** (fine pointers only, P2): on the hero plate, a radial mask follows the pointer so the worn label is lit where the cursor is. Transform and mask only on that one element; off for touch and reduced motion.
6. **Evidence stamp.** "WITNESSED" in mono caps, laser outline, rotated -3°, appears on the final story step and after a real approval. The stamp has no bounce easing.
7. **Status pills** (shape and glyph carry meaning, never colour alone):

| State | Look |
|---|---|
| Matched | bone fill, dark text, check glyph |
| Needs review | amber outline, dot glyph |
| Ambiguous | bone outline, laser split glyph ("/"). Changed from a laser outline to keep laser scarce in dense tables |
| Stale | hatched laser tape, text label |
| Rejected | laser fill, dark text |
| Pending | dashed bone outline |

## 6. Component spec (dense operational rules still apply inside the app)

- **Nav**: frosted pill on landing, compact 40px bar in the app; active item marked by a 2px laser underline that slides (transform) in 160ms.
- **Buttons**: primary = bone fill, dark text; secondary = hairline outline; destructive = laser outline; focus = 2px laser ring with 2px offset over `--bg`. Min hit area 44px on coarse pointers.
- **Inputs**: readout wells, mono for data fields, visible label always, error text with glyph plus text.
- **Table**: 36px rows (44px on coarse pointers), sticky header, hairline row dividers, selected row = `--laser-soft` wash plus a 2px laser left bar, all numbers mono with `tabular-nums`, sortable headers with a glyph.
- **KPI strip**: one compact row of mono numerals with small labels; no card chrome.
- **Drawer**: slide-over from the right, glass scrim, focus trap, Esc closes, focus returns to the row. Evidence crop at top with viewfinder brackets.
- **Banners**: offline, quota (`resource-exhausted`), stale and error states use the existing message strings, amber or laser by severity, always with a glyph.
- **Empty and loading states**: designed, not blank. Skeletons are static `--surface-2` bars with no shimmer; no spinner loops forever without a cancel path.

## 7. Pages and layout zones

### Landing (`web/index.html`)
1. Floating pill nav (frosted), scroll-progress laser line above it.
2. **Hero**: left, a one-line serif headline and one-line subhead, a "Try the demo" button (visible without scrolling at 1280x800) and a quiet secondary link. Right, the **live viewfinder plate**: real worn label crop, brackets, index chips resolving, scan sweep, readout HUD, spring tilt (up to 8°, pen or mouse only).
3. **Scan story** (sticky scene, 4 states, opacity and transform only, 160ms): Capture → Read → Verify → Witness, using the real worn label, the real confusable pair and the real review decision sentence.
4. **Bento** (3 cells, different sizes, each built from real product code): a near miss that needs review, a stale-record case, the queue counts after a real sample approval.
5. **Live desk preview**: the real `renderDesk` over four "Sample data" rows, drawer included.
6. **Proof strip**: three counted numerals in mono (from the real map and catalog).
7. **Closing line**: points at the live plate and focuses its first ringed character. Minimal footer.

### Capture (`capture.html`, technician) and Review (`review.html`, reviewer)
Same tokens, no marketing elements. Capture: viewfinder crop with brackets, laser sweep while OCR runs, token strip as index chips, readiness chips as small mono pills. Review: the dense desk described in section 6. Both keep every existing id and string.

### Any other page in `web/`
Claude Code inventories all HTML pages first and re-skins each through the shared tokens. No page keeps the old palette.

## 8. Motion (CSS only unless CLAUDE.md allows more)

- UI transitions (hover, tabs, drawer, row expansion, bracket lock-on): 120 to 180ms, ease-out, transform and opacity only.
- Allowed longer, once per page: the hero scan sweep (at most about 900ms, not looped).
- Plate tilt: spring-like settle from `emil-design-eng`, no wobble, off for touch and reduced motion.
- `prefers-reduced-motion: reduce`: no tilt, no sweep, no torch, no scroll-linked effects; states switch instantly and stay legible.
- Never animate width, height, top or left. Never loop a decorative animation.

## 9. Accessibility and performance budgets

- WCAG AA on every text and UI pairing, checked by script on the built page. Status never conveyed by colour alone.
- Full keyboard use; visible focus ring on every interactive element; drawer focus trap; semantic landmarks.
- Touch targets 44px on coarse pointers.
- No horizontal overflow at 375, 768, 1280 and 1920px.
- Fonts at most 150 KB total, no layout shift from font swap (match fallback metrics), hero text paints without JS.
- Torch and glass effects must be disabled gracefully (solid fallback) when unsupported or when reduced motion or `prefers-reduced-transparency` is set.

## 10. Skills workflow

1. `/impeccable init`: capture the new identity.
2. `ui-ux-pro-max`: generate and check the design-system tokens against section 4 (it may propose adjustments; keep the Scanline concept).
3. `design-taste-frontend`: art-direction review of the landing; reject template layouts.
4. `emil-design-eng`: author and review all motion (`review-animations`, `animation-performance`).
5. Build by tier (section 12).
6. Finish: `/impeccable audit` → fix → `/impeccable critique` → fix → `/impeccable polish` → `/impeccable quieter`.

Run each `/impeccable` command for real, through the Skill tool if slash invocation is unavailable. If a skill genuinely cannot run, say so plainly and do not present a manual substitute as its output.

## 11. Design-rules amendment (old rule → new rule)

Claude Code must first list the current design rules and the tests that enforce them, then apply exactly the changes below, update `docs/design-plan.md` (new section: "Scanline theme") and amend the matching tests so they enforce the **new** rules. No rule is removed silently.

| Old rule | New rule |
|---|---|
| Old palette (concrete, ink, highlighter, orange, oxblood) | Scanline tokens from section 4 only; no other colour literals outside the token file |
| No blur or glass | Allowed only on nav pill, drawer scrim, sticky action bar (section 4) |
| No gradients | Allowed only for the laser glow and the torch mask; no decorative gradients, none with blue, purple or green |
| No soft or emboss shadows | Allowed only for lit edges and readout wells (section 4) |
| No new fonts | Three self-hosted OFL families (section 4) |
| No all-caps labels | Allowed only for small mono instrument labels and stamps |
| Single display face | Serif display plus sans UI plus mono data |
| Ink-rule borders | 1px hairlines in `--line` / `--line-strong` |

Unchanged rules: `tabular-nums` on data, semantic pills, no emoji, no stock photos, no WebGL, motion limits, 44px touch targets, contrast AA.

## 12. Implementation tiers (time-boxed; finish a tier fully before the next)

- **P0 (about 3 hours):** branch, inventory, rules amendment and tests, tokens, fonts, buttons, pills, nav, landing hero with viewfinder plate and sweep, closing line, `capture.html` and `review.html` re-skinned through tokens.
- **P1 (about 3 hours):** scan story, 3-cell bento, live desk preview, proof strip, scroll-progress line, bracket lock-on, index chips with real candidate hover.
- **P2 (only if time and credits remain):** torch reveal, Paper light variant, readout HUD polish, static film grain (a single same-origin asset, no animation).

If M-E5 work conflicts, M-E5 wins. Do not touch the M-E5 test runner, fuzz tests or limits.

## 13. Acceptance criteria

- No page shows the old palette; a reviewer can name the theme in one word ("laser") and cannot name a UI kit it came from.
- Laser stays scarce: at most one laser element per zone; no blue, purple or green anywhere.
- All invariants in section 2 hold; `npm run verify` green; test amendments limited to section 11.
- Real-browser checks pass: the four story states (computed opacity, transform, transition duration 160ms), reduced motion, touch emulation, keyboard-only run, four widths without overflow, AA contrast script, font budget, no console errors.
- Copy and numbers are honest: no invented figures, "Sample data" where applicable, wording matches what the code reads.
- Not verifiable by emulation (owner to check by hand): a real phone, a screen reader, real touch scrolling.

## 14. Risks and notes

- Dark theme plus glass can hurt legibility in bright rooms; keep the optional Paper variant in mind for demos.
- Fonts add weight and a licence duty; keep the budget and store licences.
- Pure-red-on-black can vibrate for some readers; the laser is used as lines, outlines and small fills, not as large text blocks.
- Anything that needs a server (CSP headers, hosting) belongs to M-F, not this plan.
