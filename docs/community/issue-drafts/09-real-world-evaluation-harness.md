# Real-world developer evaluation harness

**Labels:** `research`, `help wanted`

## Background
ARIQ currently has strong engineering regression tests (automated unit, contract, installer, migration, and offline stdio E2E tests), but automated fixtures cannot prove that ARIQ helps real developers make better build-vs-reuse decisions.

## Problem
Synthesized fixtures and model-as-a-judge scores can easily reward verbose citations without reflecting whether a real developer actually learned something new, saved engineering time, or changed a decision.

## Expected Behavior
Build a small, ethical, opt-in evaluation protocol centered on real developer tasks: tracking whether ARIQ uncovered a previously unknown approach, whether cited code/licenses held up under human review, and when skipping ARIQ was better.

## Acceptance Criteria
- Completely sanitized, public task descriptions with clear ground-truth checking instructions.
- Separate engineering metrics (schema validity, URL/SHA accuracy, disclosure honesty) from human utility outcomes (novelty, adoption, decision change).
- Include negative cases (simple facts, already-known solutions, failed/rate-limited lookups).
- Never claim superiority over native hosts without blind, matched-budget comparisons.

## Known Limitations
- Human evaluation takes time and small samples cannot generalize across all programming domains.
