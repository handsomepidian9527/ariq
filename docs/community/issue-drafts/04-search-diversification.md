# Search diversification across capability axes

**Labels:** `enhancement`, `research`

## Background
`ariq_search_repos` currently merges multi-query GitHub results using round-robin interleaving and demotes obvious empty shells. That prevents later queries from being starved, but does not prevent several queries from returning variations of the same dominant ecosystem or topic.

## Problem
When a user explores an unfamiliar space, receiving 5–8 repos that all wrap the same underlying library wastes quick/standard request budgets and creates an illusion of breadth.

## Expected Behavior
Investigate transparent, deterministic diversification signals (e.g., distinct owner caps, distinct language/ecosystem slots, or explicit opt-in topic clustering) without introducing hidden black-box ranking scores.

## Acceptance Criteria
- Deterministic algorithm with unit tests showing preserved low-star candidates and explicit reporting of any filtered/deferred duplicates.
- Opt-in flag or backward-compatible comparison against current round-robin merging.
- Document cases where diversification hurts recall on narrow, exact searches.

## Known Limitations
- GitHub REST search API returns limited metadata (`description`, `topics`, `language`); deeper architectural similarity cannot be verified from search summaries alone.
