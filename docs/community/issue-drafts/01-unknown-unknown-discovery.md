# Unknown-unknown discovery beyond keyword synonyms

**Labels:** `research`, `enhancement`, `help wanted`

## Background
Developers often spend days building a workflow only to discover later that an open-source tool or technique already solved it under different terminology. ARIQ's `ariq_explore` and `/ariq discover` workflows try to start from capabilities instead of product names, but query generation still depends heavily on whatever vocabulary the host model picks.

## Problem
Keyword rephrasing frequently stays inside one conceptual neighborhood (synonyms of the user's starting terms). It fails to surface adjacent paradigms, practitioner manuals, or alternative architectures the user never thought to search for.

## Expected Behavior
Explore lightweight, non-opaque strategies (such as capability decomposition prompts, practitioner-source routing, or contrastive cross-domain framing) that measurably uncover distinct approaches absent from a naive baseline search.

## Acceptance Criteria
- A sanitized, reproducible task set where naive keyword search misses a documented alternative.
- At least one host-agnostic prompt or protocol change tested against a native baseline under equal request budgets.
- Clear negative results reported if a strategy only adds noise or extra tool calls.
- Preserves read-only, manual-only operation and zero forced external paid APIs.

## Known Limitations
- Built-in ARIQ retrieval only queries the GitHub REST API; non-GitHub discovery depends on host search.
- Novelty is subjective and cannot be computed reliably by lexical rules alone.
