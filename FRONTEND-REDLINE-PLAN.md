# PartWitness Frontend Plan v2: the "Redline" identity

Status: proposed, not yet implemented. Supersedes the visual direction of `FRONTEND-THEME-PLAN.md` (Scanline). Everything in that plan's section 2 (invariants) still applies unchanged.
Owner goal: the frontend must look distinctive and unmistakably human-designed, not like generated "AI dashboard" output.

---

## 1. Diagnosis: why Scanline still reads as AI-made

These are the tells to remove. They are the current default look of AI-generated sites:
- near-black ground with cream or bone text and a single warm accent
- serif display headline with one italic emphasised word
- tiny mono micro-labels, hairline borders, a floating pill nav
- bento grid, numbered step chips, "As photographed / As read" caption pairs
- everything restrained and symmetrical, with no point of view

Polish does not fix this. A real, product-specific idea does. A second cause: the original references (dark, frosted, serif) all belong to the same trend family. New references should come from outside SaaS.

## 2. Concept: the engineering drawing sheet, with redline markup

PartWitness exists to check a part against a catalog and have a person approve the revision. That is exactly what an engineering drawing sheet with redline markup is. The whole interface becomes a drawing sheet:
- **Sheet frame** with zone rulers (A to F across, 1 to 6 down) and a **title block** bottom-right.
- **Balloons and leader lines** tie parts of the label crop to rows in the readout.
- **Redline** is the reviewer's pen: look-alike characters get a hand-drawn-feeling red circle and a margin note.
- **Revision table** is the decision history (7 → 8).
- **Revision cloud** (scalloped outline) marks anything stale or changed.
- **Detail view** ("DETAIL A, scale 4:1") is the magnified scratched Rev, with the scale computed from real pixels.

Why it is product-true: parts, revisions, approvals and markup are the product's own domain. Why it is professional: it is monochrome ink on paper with thin lines and a lot of white space.
Alternative, if you want something more playful: "Thermal Roll" (the page is a label printing from a thermal printer, with perforated tear lines and a print-head animation). It uses the same token and type system. Choose one; do not mix.

## 3. Anti-tell rules (acceptance tests, verified by looking and by grep)

1. No serif display face. No italic emphasis word in headlines.
2. No dark-ground, cream-text, single-accent combination. The theme is light.
3. No floating pill nav, no bento grid, no numbered chips used as decoration.
4. No symmetrical hero of "left text, right card". The hero is the sheet itself.
5. No purple, blue or green anywhere, including shadows. No cream tint on the ground (the ground is neutral: R, G and B within 2 of each other).
6. Every ornament must be a real drawing convention that carries information (title block, balloon, zone ref, revision cloud). If it only decorates, cut it.

## 4. Tokens (single source: `web/tokens.css`; light only)

| Token | Start value | Use |
|---|---|---|
| `--paper` | `#EFEFED` | ground |
| `--paper-2` | `#E7E7E4` | panels, wells |
| `--ink` | `#151515` | primary text, rules, "matched" fill |
| `--ink-2` | `#3A3A38` | secondary text |
| `--ink-3` | `#6A6A66` | tertiary text (about 4.8:1 on paper) |
| `--rule` | `#151515` | frame and structural lines (1px, 2px for the sheet border) |
| `--grid` | `rgba(21,21,21,0.06)` | faint drafting grid |
| `--redline` | `#C8261A` | markup, ambiguity, destructive (about 4.85:1) |
| `--hold` | `#9A5B00` | needs review (about 4.7:1) |

Claude Code verifies every pairing by script and adjusts to WCAG AA. Redline is scarce: at most one redline mark per zone, the same rule as before. Selection is **ink inversion** (ink fill, paper text), not a colour wash.

## 5. Type (self-hosted WOFF2, Latin subset, OFL, at most 150 KB in total)

| Role | Family | Use |
|---|---|---|
| Interface | Atkinson Hyperlegible Next | body and controls, 14px |
| Data | Atkinson Hyperlegible Mono | IDs, part numbers, tokens, dates, `tabular-nums` |
| Lettering | Barlow Condensed (semi-bold, uppercase, tracked) | titles, title-block labels, sheet headings |

Product reason, and a story for the README: Atkinson Hyperlegible was designed to make look-alike characters distinguishable (0/O, 1/I, B/8), the same problem PartWitness solves. The landing demonstrates it: the same part number set in an ambiguous face and in the hyperlegible mono, side by side. Verify availability and OFL licences; if a family is missing, choose the nearest OFL equivalent and say so. Store licence texts beside the files.

## 6. Signature elements

1. **Sheet frame**: 2px inner border, zone rulers with tick marks on all four edges. A small mono readout in the corner shows the zone under the pointer or the scroll position (for example `C4`). Real values only.
2. **Title block** (bottom-right of the sheet, sticky on desktop, a compact strip on mobile). Fields are real or an em dash: TITLE (page name), ITEM (the selected item id), REV (the item's current revision from the data), SHEET (n of N sections), DRAWN (technician) and CHECKED (reviewer) filled from the live session role. Never invented drawing numbers or dates.
3. **Balloons and leader lines** on the label crop: numbered circles with SVG leader lines to the readout rows. Hover or focus on either end highlights both.
4. **Redline markup**: confusable characters get a hand-drawn-feeling SVG circle (slightly imperfect path, 1.5px) and a margin note such as `0 or O?` in the data face. Candidate text comes from the real matcher.
5. **Revision table**: the decision history rendered as REV | DESCRIPTION | DATE | CHECKED, from the real ledger data.
6. **Revision cloud**: scalloped SVG outline around stale or changed items (replaces hatched tape).
7. **Detail view**: "DETAIL A" circle with the magnified scratched Rev; the scale label is computed from the real crop and display sizes.
8. **Crosshair on the label crop**: the pointer shows live pixel coordinates in a mono readout (fine pointers only).
9. **Status as drafting marks**:

| State | Mark |
|---|---|
| Matched | ink fill, paper text, check glyph |
| Needs review | hold outline, dot glyph |
| Ambiguous | bone-free redline "/" glyph on an ink outline |
| Stale | revision cloud around the cell or row |
| Rejected | redline fill, paper text |
| Pending | dashed ink outline |
| Decided | ink-outline stamp "Decided" (the existing message string) |

## 7. Landing structure (the page is a set of sheets)

1. **Sheet 1: the hero is the drawing.** The label crop is large and central, with balloons, leader lines and the redline circles; a parts-list readout on the right; the H1 in lettering style top-left inside the frame; the title block bottom-right; "Try the demo" visible without scrolling at 1280x800.
2. **Sheet 2: how it reads** (replaces the scan story): three views of the same label: front view, DETAIL A (the Rev magnified), and the confusable pair resolved, with the real matcher's sentence.
3. **Sheet 3: the type problem**: the same part number in an ambiguous face and in the hyperlegible mono, with the look-alike characters circled in redline.
4. **Sheet 4: the live desk** (the real `renderDesk` over "Sample data" rows, with the revision table beside it).
5. **Closing block**: one sentence and the button, set as the last title block. No marketing strip.
Each sheet has a different layout. They must not look like four copies of one card pattern.

## 8. App pages (`capture.html`, `review.html`, others)

CSS-first. Re-skin through tokens plus the sheet frame and title block as pure CSS where possible. If markup is needed, additive wrappers only; no id or string changes; if it cannot be done additively, stop and ask. The reviewer desk should read as a bill of materials: dense table, ink-inversion selection, drawer as a detail sheet with the redline evidence crop and the revision table. M-E5 may be editing these files, so keep markup edits there to a minimum and rebase often.

## 9. Motion (CSS and SVG, no new dependency)

- UI transitions: 120 to 180ms, transform and opacity.
- One-time "plot" sequence on the hero: leader lines and redline circles draw on with `stroke-dashoffset`, at most about 900ms total, never looped. `stroke-dashoffset` on those SVG paths is added to the allowed properties.
- Crosshair readout and zone readout update with no animation.
- Full `prefers-reduced-motion` support: everything is drawn instantly.

## 10. Design-rules amendment (old rule → new rule)

List the current rules and tests first, then apply exactly this and update `docs/design-plan.md` and the tests. No silent removals.

| Current rule | New rule |
|---|---|
| Scanline dark tokens | Redline light tokens from section 4 only |
| Blur only on nav pill and drawer scrim | No blur anywhere |
| Gradients only for the laser | No gradients |
| Lit-edge shadows, wells and glow | No shadows; depth comes from rules and spacing |
| Instrument Serif, Geist, Geist Mono | Atkinson Hyperlegible Next and Mono, Barlow Condensed (3 families, 150 KB) |
| Caps only on stamps | Caps allowed for lettering and title-block labels |
| Only transform and opacity may animate | Also `stroke-dashoffset` on the plot sequence |
| Pill nav | Flat bar or title strip (no pill) |

Unchanged: `tabular-nums` on data, hue ban (no purple, blue, green), no emoji, no stock photos, no WebGL, touch targets 44px on coarse pointers, AA contrast, reduced-motion support.

## 11. Tiers and gates (time-boxed; this is optional polish, M-E5 and M-F come first)

Branch `theme/redline`. Hard stop: if P0 is not clean and verified by the end of Nov 23, drop the branch and keep Scanline. Do not touch the M-E5 test runner, fuzz tests or limits.
- **P0 (about 4 hours):** inventory, rules amendment and tests, tokens and fonts, sheet frame, title block, status marks, landing sheet 1 (the hero drawing), app pages re-skinned through tokens.
- **P1 (about 3 hours):** sheets 2 to 4, balloons with linked hover, redline markup, detail view, revision table, crosshair readout.
- **P2 (only if time and credits remain):** revision-cloud polish, print stylesheet so the page prints as a drawing, Thermal Roll variant as a separate branch.

## 12. Acceptance criteria

- All invariants from the Scanline plan's section 2 hold; `npm run verify` green; test changes limited to section 10.
- Every title-block field and every number is real data, a real computed value, or an em dash. "Sample data" where applicable. No invented figures.
- Anti-tell rules in section 3 all pass.
- **Five-second test:** show the landing and the review page to three people for five seconds each and ask "does this look AI-generated?" and "what is it about?". Record the answers. The owner decides whether it passes.
- Real-browser checks: reduced motion, touch, keyboard only, widths 375, 768, 1280 and 1920 without overflow, AA contrast script, console clean, font budget.
- Not verifiable by emulation (owner checks by hand): a real phone, a screen reader, real touch scrolling.

## 13. Risks

- Time: this is a second retheme during hardening. The gate in section 11 exists to protect M-E5 and M-F.
- A drawing sheet can look cluttered; the sheet stays quiet: thin lines, much white space, markup only where there is real data.
- Light theme in a dark room is bright; acceptable for a demo video.
- Light grey ground can drift to cream or green-grey; the neutral check in section 3 guards this.
- References: study non-SaaS sources (engineering drawings, parts catalogues, shipping labels, rail timetables), not more dark-mode SaaS sites.
