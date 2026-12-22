# Supporting low-resource and open-weight models

**Labels:** `research`, `help wanted`, `good first issue`

## Background
ARIQ aims to make disciplined pre-build research useful not only with frontier hosted models, but also with smaller, cheaper, or open-weight models running locally or on modest hardware.

## Problem
Long multi-step skill instructions and strict JSON tool schemas (`ariq_explore`, `ariq_build_handoff`) can cause smaller models to skip required fields, forget `sessionId`, confuse `lead` vs `inspected`, or silently fail to execute follow-up queries after user answers.

## Expected Behavior
Evaluate how compact skill prompts, simpler tool error recovery hints, or optional step-by-step response templates help smaller/open-weight models follow the research workflow without losing honesty guarantees.

## Acceptance Criteria
- Document exact model names, quantization/runtime, and host tool-calling interface tested.
- Measure schema validity rate, privacy-filter compliance, and honest gap disclosure rate across small vs larger models.
- Zero regression in frontier host behavior or `tools/list` byte budget.

## Known Limitations
- Local open-weight model performance varies widely by tool-calling template and context length; results must not be generalized across runtimes.
