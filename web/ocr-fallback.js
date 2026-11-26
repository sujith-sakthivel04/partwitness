// A second and third look when the first OCR pass finds no catalog match. Orchestration only: the reading itself is injected, so a
// test can run it without a browser. The deadline is shared with the first pass: it is the same 20 s watchdog, never a second one.
import { manualFallback, matchManualEntry } from "./manual-entry.js";
import { normalizeTokens } from "./privacy/redact.js";

// The extra passes, in order: local thresholding (uneven light), Tesseract's own deskew, then a bounded search over fixed angles
// (a turned copy of the image, for OCR only), smallest angle first.
export const ROTATION_ANGLES = Object.freeze([5, -5, 10, -10, 15, -15]);
export const FALLBACK_PASSES = Object.freeze(["sparse-local", "sparse-rotate", ...ROTATION_ANGLES.map(angle => `rotate:${angle}`)]);
// A turned reading with no better match is still kept, and the search stops, when it has at least this many more words.
export const CLEARLY_MORE_WORDS = 4;
// A fallback pass is only started with at least this much of the shared deadline left, and is stopped one second before it.
export const MIN_REMAINING_MS = 4000;
const END_MARGIN_MS = 1000;

const RANK = Object.freeze({ NONE: 0, NEEDS_REVIEW: 1, AMBIGUOUS: 2, UNIQUE: 2 });

// How good a reading is, by what the no-model reading and the real matcher make of it: 0 no catalog match, 1 needs review
// (a close part), 2 a catalog match (unique or ambiguous). Only the order matters.
export function readingRank(tokens) {
  const values = manualFallback("unavailable", normalizeTokens(tokens));
  return RANK[matchManualEntry(values).match.kind] ?? 0;
}

// Reads with the first pass; when that gives no catalog match, tries each fallback pass in turn and keeps a pass only if its
// reading ranks strictly higher. Stops at the first reading that is a catalog match. Returns { tokens, pass } where pass is
// "first" or the mode that was kept. An abort of `signal` (the watchdog) rejects, exactly as the first pass alone would.
export async function readWithFallback(image, {
  read, signal, deadlineAt = Infinity, now = () => Date.now(), rank = readingRank, passes = FALLBACK_PASSES,
}) {
  let best = await read(image, { signal, mode: "sparse" });
  let bestRank = rank(best);
  let kept = "first";
  for (const mode of passes) {
    if (bestRank >= RANK.AMBIGUOUS) break;
    const remaining = deadlineAt - now();
    if (remaining < MIN_REMAINING_MS) break;
    const own = new AbortController();
    const timer = setTimeout(() => own.abort(), remaining - END_MARGIN_MS);
    const both = signal ? AbortSignal.any([signal, own.signal]) : own.signal;
    try {
      const tokens = await read(image, { signal: both, mode });
      const score = rank(tokens);
      if (score > bestRank) { best = tokens; bestRank = score; kept = mode; }
      else if (mode.startsWith("rotate:") && score === bestRank && tokens.length >= best.length + CLEARLY_MORE_WORDS) {
        best = tokens; kept = mode;
        break;
      }
    } catch (error) {
      if (signal?.aborted) throw error; // the watchdog: same as a first pass that took too long
      if (own.signal.aborted) break;     // this pass ran out of its share: keep what we have
      // any other failure of an extra pass is not the label's problem: keep what we have
    } finally {
      clearTimeout(timer);
    }
  }
  return { tokens: best, pass: kept };
}
