# PartWitness: working rules
Hackathon project (#BuildHybridAI 2026, deadline Nov 30, 2:00 pm PST). Chrome-first; web/ is the product, android/ is untouched unless a task says so.

## Invariants (never violate)
1. The model proposes; code and a human decide. The model returns OCR token indices only, and fields are rebuilt in code.
2. Ambiguity comes from catalog skeleton keys. A bucket with more than one row is AMBIGUOUS; a single row is UNIQUE only on an exact match, else NEEDS_REVIEW.
3. PrivatePayload goes only to the ONLY_ON_DEVICE wrapper. Cloud-capable wrappers accept ShareablePayload (allowlisted tokens, no crop) only. No model instance gets tools.
4. PREFER_* and getGenerativeModel appear only in web/model-registry.js.
5. Every model result is guarded by opId and draftVersion; a late result never overwrites typed text.
6. Observations are immutable. An item changes only through approve(): one revision-checked batch that also writes an immutable decision, enforced by firestore.rules.
7. No innerHTML. Never log OCR text or images. Never commit .env.local, debug tokens, google-services.json, or local paths.

## Process
- Baseline commit first, then one commit per task item. Run `npm test` in web/ before each commit.
- No new dependencies without asking. No broad refactors.
- Finish with <MILESTONE>-REPORT.md: acceptance results verbatim, plus every deviation and why.
- Reviews are read-only and written to <MILESTONE>-REVIEW.md. Cite file:line for every finding.