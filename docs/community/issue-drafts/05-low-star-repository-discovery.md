# Low-star repository discovery without noisy shells

**Labels:** `enhancement`, `research`, `help wanted`

## Background
ARIQ intentionally applies no star-count cutoff so useful small or newly created open-source repositories are not automatically hidden behind famous projects.

## Problem
Removing star cutoffs increases exposure to empty templates, archived forks, SEO spam, and unmaintained experiments. Distinguishing genuinely usable low-star tools from dead shells currently requires manual inspection calls that quickly consume `standard` budgets.

## Expected Behavior
Propose verifiable, transparent pre-inspection metadata signals (e.g., license presence, recent commits vs repo creation, non-empty README/code indicator, fork status) that help prioritize candidate inspection without silently discarding low-star repositories.

## Acceptance Criteria
- Never hide or hard-filter low-star repositories solely by star count.
- Expose clear reasons for any demotion so users can override or inspect flagged items.
- Include offline fixture tests covering legitimate 2-star tools alongside empty template repos and archived forks.

## Known Limitations
- Star count and push recency alone cannot prove code quality, security, or real-world usability.
