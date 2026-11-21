# PartWitness design plan

This plan comes before any code. Section 6 reviews it against the template tells and against what I would build for any similar product, and lists what that review changed.

## 1. What the product is, in design terms

A technician photographs a part label. The app reads it on the device and flags characters that could be mistaken for each other (B and 8, O and 0, S and 5). A second person records which catalog part the label really shows. The one idea the first screen must land in ten seconds: **a look-alike character can be a real mistake, and this app catches it.**

The product's own objects are a metal label plate, a stamp, an inspection tag, a ledger of decisions and a highlighter. The design uses those and nothing borrowed from software marketing.

## 2. Palette

Every value is computed (contrast ratios are re-computed by a test; hue and saturation are tested too: no hue between 75 and 290 degrees above 12 percent saturation).

| Name | Hex | HSL | Role |
|---|---|---|---|
| Concrete | `#E5E4E1` | 45, 7%, 89% | Page. A warm neutral, no blue cast |
| Paper | `#F3F2EF` | 45, 14%, 95% | Fields and sheets that must read as lighter than the page |
| Ink | `#161513` | 40, 8%, 8% | Type, plates, rules, the "synced" state |
| Steel | `#5C5B57` | 48, 3%, 36% | Secondary text and structural rules. Neutral |
| Highlighter | `#FFD60A` | 50, 100%, 52% | What the reader picked, selection, focus, a difference |
| Safety orange | `#E44A00` | 19, 100%, 45% | Doubt: an ambiguous character, a warning. Fill or ring, never text. 3.13:1 against concrete (the 3:1 a ring needs), 4.59:1 under ink text. First draft was `#FF5A1F`, which rings at only 2.45:1 |
| Oxblood | `#6B1A22` | 354, 61%, 26% | Decisions, rejections, the approval stamp |

Pairs used for text: ink on concrete 14.5, ink on paper 16.5, steel on concrete 5.2, ink on highlighter 13.1, ink on orange 4.6, paper on oxblood 10.4, concrete on oxblood 9.2, concrete on ink 14.5 (plate glyphs). Success is never green: it is **ink** (solid tape, solid stamp), with yellow for what was picked out.

Changes from the starting values: concrete moved from `#E4E6E8` to `#E5E4E1` and ink from `#121417` to `#161513` because the originals have a cool cast (hue 210 to 216), which would sit on the edge of the blue ban. Steel `#8C929A` (3.1:1 on concrete) became `#5C5B57` so secondary text passes 4.5:1.

## 3. Type

Three families, all SIL Open Font License, self-hosted as Latin-subset woff2 in `web/public/fonts/` with their license files (about 70 KB in total, limit 250 KB).

| Role | Family | Files | Use |
|---|---|---|---|
| Display | Big Shoulders Display 800 | 1 | Wordmark, page headlines, the stamp word. Sentence case, tight leading. A condensed face, so a long plain headline stays large and short in lines |
| Text | Public Sans 400 and 700 | 2 | Everything people read: copy, buttons, messages |
| Label data | Atkinson Hyperlegible Mono 500 and 800 | 2 | Text that comes off a label or out of a catalog: the plate glyphs, token strips, part numbers in comparisons. Its slashed zero and distinct B, 8, 5, S, I, 1 and l are the point |

The data face is never used for generic small UI labels. Headline size is set on purpose: the landing headline is the second-largest object on the page after the plate, at `clamp(2.6rem, 6vw, 5.2rem)`, line length held under 16 characters per line by width, not by ems.

## 4. Layout concept

Left-aligned, wide left margin, a 0.5 rem baseline grid. A single thin vertical rail on wide screens carries the shell (wordmark, Capture and Review, role, the sync tape). Below 900 px the rail becomes a top bar. No centered layouts, no card grid. Content is one column of text at most 62 characters wide next to large working objects (the plate, the label image).

Motion: one orchestrated entrance on the plate, one stamp press on approval, one tape transition on a state change. Everything else is still. All of it is switched off under `prefers-reduced-motion`.

### 4.1 Landing page `/`

```
┌────┬──────────────────────────────────────────────────────────────────────┐
│ P  │                                                                      │
│ a  │   Reads part labels on the device                                    │
│ r  │   and flags the characters                                           │
│ t  │   you could mistake.                                  (display 800)  │
│ W  │                                                                      │
│ i  │   ┌─ plate ──────────────────────────────────────────────┐  1 The   │
│ t  │   │ ●                                                  ● │ ─ device │
│ n  │   │   A C M E                    (every glyph a button)  │   reads  │
│ e  │   │   P/N  P S U - 0 X 4 F - 7 5 0   ← ringed: S 0 5 0  │          │
│ s  │   │   REV  B                                             │  2 It    │
│ s  │   │   S/N  ███████████ (blacked out when toggled)        │ ─ flags  │
│    │   │ ●                                                  ● │   look-  │
│ ── │   └──────────────────────────────────────────────────────┘   alikes │
│ Cap│   Two catalog parts look like this       [Replay] [Another label]    │
│ Rev│                                                          3 A person  │
│    │   [ Try the demo ]   Open the reviewer desk (text link)  ─ confirms │
│tape│                                                                      │
│    │   What leaves the device   [ toggle ]   a short passage + the list   │
└────┴──────────────────────────────────────────────────────────────────────┘
```
The three steps are annotations on the plate, joined to it by leader lines, numbered 1, 2, 3 because it is a true sequence. There is no feature-card row.

### 4.2 Capture `/capture.html`

```
┌────┬────────────────────────────────────────────────────────────────────┐
│rail│  Read a label                                                      │
│    │  ▌1 Read   ·········· 2 Check ·········· 3 Confirm                │  current stage filled ink,
│    │                                                                    │  others outline
│    │  ┌── label image, large ───────────────────┐  Tokens (stamped strips)
│    │  │  ▒▒▒▒▒ highlighter strips over words    │  [ACME] [P/N:] [PSU-…]
│    │  │                                          │  hover or focus a strip chip → its strip lights
│    │  └──────────────────────────────────────────┘
│    │  Match: orange ring on ambiguous glyphs; candidate parts side by side
│    │  Item [ select ]   [ ] Share crop with reviewers     [ Confirm observation ]
└────┴────────────────────────────────────────────────────────────────────┘
```

### 4.3 Review `/review.html`

```
┌────┬──────────────────────────────────────────────────────────────────────┐
│rail│ Review                                          Item [ select ]      │
│    │ ┌─ observed plate ───────────┐   candidate plates (smaller)          │
│    │ │ ACME                       │   ┌ ACME ┐  PSU-0X4F-750  B           │
│    │ │ PSU-0X4F-750               │   │ char by char: differing = yellow,  │
│    │ │ B   ← ringed look-alike    │   │ look-alike pair = orange ring      │
│    │ └────────────────────────────┘   └──────┘  [ Approve … ]  ← stamp   │
│    │ Ledger of decisions:  item-1   7 → 8   decided by you                │
└────┴──────────────────────────────────────────────────────────────────────┘
```

## 5. Principles

1. **One bold place.** The plate is loud. Everything around it is quiet text on concrete.
2. **Nothing faked.** The plate's status line is the real matcher, the redaction toggle is the real redaction, the strips are the real OCR boxes.
3. **Colour has jobs.** Yellow is what the reader picked or what differs. Orange is doubt. Oxblood is a decision. Ink is done. Nothing else is coloured.
4. **Doubt is shown where it is.** A ring on the character, not a badge on the card.
5. **Motion answers the user.** The tape changes when saving changes. The stamp presses when approval is pressed. The entrance happens once.
6. **Plain words.** Sentence case, active voice, lines under 70 characters, buttons that say what happens.
7. **No icons.** Marks are made from type, rules and shapes drawn with CSS or `createElementNS`.

## 6. Review against the template tells, and what changed

I wrote a first draft of the above, then checked it line by line against the tells and against what I would produce for any similar product.

**What I would produce by default for a "label verification" product:** a centered hero with a gradient wash and a product screenshot, a padlock or shield icon for privacy, a row of three identical rounded feature cards, green check marks for success, a pill-shaped status badge per item, an all-caps eyebrow over each heading, and arrow-suffixed buttons. The first draft of this plan still had four of those. Revisions:

| First draft | Why it was generic | Revised |
|---|---|---|
| A row of three step cards under the plate | Identical cards, the exact template | The three steps are annotations on the plate with leader lines. No row, no cards |
| Hazard stripes (yellow and black hatching) on the plate border and headings | Reads as a construction-warning template and dilutes the one bold place | Hatching exists in exactly one place: the sync tape's "saved on this device" state |
| Status pills with a coloured dot | Dot plus pill is the default status component; success dot was green | The tape is a strip: hatched orange for pending, solid ink for synced, oxblood for failure. Success is ink and a stamp |
| Observation cards with a radius and soft shadow | Identical rounded cards with soft shadows | Observations are ruled ledger sheets separated by a 3 px ink rule. Only label data sits on plates. No shadows anywhere |
| Plate as a dark rounded card with an inner glow | Card with a gradient, again | A hard-edged plate with chamfered corners (clip-path), rivets as plain circles, a 3 px inset rule, and a few wear marks. No gradient, no glow |
| "INSPECTION BENCH" eyebrow above the headline | Tracked all-caps eyebrow | Deleted. The headline stands alone |
| Plate captions such as "STEP 2 — FLAGS LOOK-ALIKES" | "WORD, then fragment" label | Plain sentences: "It flags look-alikes." |
| Meta strings such as `ACME · PSU-0X4F-750 · Rev B` | Middle-dot meta strings | Fields are laid out as a label would be, one per line, or separated by spaces. Where a separator is still needed it is a space or a comma |
| A padlock for privacy | Icon cliché | The black bar over the serial line is the privacy message, and it is interactive |
| Display face in all caps | Reads as a poster template | Sentence case, tight leading. Caps appear only where a real label has caps (the plate) |

**Things I kept because they follow from the subject:** a restrained neutral page, because the plate has to be the only loud object; a yellow highlighter, because the product literally highlights what the reader picked; a single heavy condensed face, because label plates are stamped in condensed type.

**A check on the palette:** concrete plus ink plus yellow could read as "hazard tape". It does not carry that meaning here because yellow never sits next to black as stripes, and orange and oxblood have separate jobs. If the finished screens look like a construction-site template, the first thing to cut is the hatching.

## 7. Decisions about conflicts in the brief

- **Middle dots in message strings.** The brief bans middle-dot meta strings and also says to keep every asserted message string. Separators are presentation, so I will replace them in user-visible copy and update the matching test assertions, and list every such change in the report. Strings that carry meaning stay unchanged.
- **Success is not green.** The sync tape's "Synced" is ink, the approval stamp is oxblood.
- **`approve.js` and `session.js` text.** Only separator characters in message text may change there; no logic.

## 8. Changes made while building

- The landing plate is paper with an ink border, not the dark card first drawn: a dark plate cannot show the black bar of a redacted character. The double inset border on it was removed.
- Orange darkened from `#FF5A1F` to `#E44A00` so rings pass 3:1 on concrete (see the palette table).
- Middle dots were removed from every visible string, and the tests that asserted them were updated (see section 7).
- Review desk: the oxblood "decided" mark first leaned 2 degrees like a rubber stamp. It now sits level; the tilt was decoration.

## 9. Landing story, bento, sample desk and numbers (added later)
A brief asked for a scroll story, a bento, a live product preview and a proof strip. Built within the rules above:
- **Scroll story** (Capture, Read, Verify, Witness): a sticky specimen whose layers change with `data-step`; only opacity and transform move, 160 ms. Bars are drawn from the characters of the part number and are decoration; the page says "label", never "barcode", because the product reads text, not barcodes.
- **Bento:** five cells of different sizes with ink borders, each with a micro-visual made of real text, rings and pills. No icons.
- **Sample desk:** the real `renderDesk` over four made-up rows, labelled as sample data. The match kinds and candidates come from the real matcher; approving changes this page's copy only.
- **Numbers:** counted from `contracts/confusable-map.json` and the catalog, not invented.
- **Plate tilt:** pointer tilt up to 8 degrees, mouse and pen only, off under reduced motion. No moving shine, because that needs a gradient.
- **Left out on purpose:** frosted nav and scrim (blur), emboss shadows, a graph-paper grid (gradient), a serif display face (needs a new font file and breaks the plan's type roles), all-caps status text, thin numerals (the display face has one weight), invented proof figures.

## 10. Scanline theme (supersedes the label-plate look; FRONTEND-THEME-PLAN.md is the source)
The label-plate theme (concrete, ink, highlighter, orange, oxblood) is replaced by "Scanline": a barcode scanner's red laser over a dark inspection bench. Warm near-black surfaces, bone type, one signal colour. Tokens live in `web/tokens.css` and nothing else may hold a colour. Fonts are three self-hosted OFL families (Instrument Serif regular and italic, Geist variable, Geist Mono variable), Latin subsets, 83 KB in all, licences beside them.

**Rules amended on purpose (old rule, new rule, test that enforces the new rule).** Nothing was removed silently.

| Old rule | New rule | Enforced by (`design-rules.test.js`) |
|---|---|---|
| Palette: concrete, paper, ink, steel, highlighter, orange, oxblood | Scanline tokens only; no colour literal outside `tokens.css`; the old colours and variable names are gone | "Scanline tokens", "no colour literal outside tokens.css" |
| No blue, purple, teal or green | Unchanged, now also checked on rgba literals and the theme's own tokens | "no colour literal ... has a hue from 75 to 290", "warm families" |
| No blur or glass | Only the floating nav pill (`.landing .rail`), the drawer scrim and the sticky action bar; 12px at most; solid fallback in `@supports` | "blur and glass only on ..." |
| No gradients | Only for the laser (scan glow, hatched stale tape) or a mask; never decorative | "gradients are only for the laser" |
| No soft or emboss shadows | Only lit edges, readout wells (inset) and the laser glow; no drop-shadow | "shadows are only lit edges ..." |
| No new fonts, one display face | Three self-hosted OFL families, 150 KB budget | "three self-hosted OFL families" |
| No all-caps labels | Only `.stamp-mark` and `.sc-stamp` (small mono, tracked, 11px or larger) | "capitals only on ..." |
| Ink-rule borders | 1px hairlines in `--line` and `--line-strong` | by construction; no test |

**Unchanged and still tested:** AA contrast on every token pair (`PAIRS`), tabular numerals on data, no emoji, no external URL, reduced motion (every animation and transition off), 44px touch targets and the narrow-screen shell (`style-rules.test.js`), and now also: only transform and opacity move, UI transitions are 160ms, the one longer motion is the hero sweep (0.9s), nothing loops.

**Deviations from the plan, with the reason**
- Nav links keep a 44px hit height (`style-rules.test.js` and the touch-target rule), so the app bar is 44px, not 40px.
- The "Decided" stamp is drawn in capitals by CSS, but its text stays "Decided" (a message string tests depend on), so it does not read "WITNESSED".
- The ambiguous pill uses a "/" glyph for "split" because the Geist subset has no half-filled circle; the check glyph is drawn with borders because Geist has no check mark.
- The hero's index chips and real candidate hover are P1.

**Laser scarcity amendment (polish pass).** Measuring the laser-hue pixel share showed dense tables carrying many laser outlines, so the ambiguous pill is now a bone outline with a laser "/" glyph. Laser outlines remain only for Stale (hatched tape), Rejected (fill), the active row marker, focus rings, the stamp and the scan line. Enforced by `design-rules.test.js` "the ambiguous pill is a bone outline".
