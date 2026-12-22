# Adaptive research interviews grounded in retrieval impact

**Labels:** `research`, `enhancement`

## Background
`ariq_explore` allows at most one branching question per turn after at least two inspected receipts, with distinct follow-up queries per option, free-text reformulation, and skip.

## Problem
Models still sometimes manufacture unnecessary questions on straightforward tasks, or propose options that sound different in prose yet lead to nearly identical follow-up searches. Because ARIQ intentionally avoids inventing semantic scoring, it cannot automatically detect whether a proposed question will genuinely shift retrieval.

## Expected Behavior
Develop clearer protocol guidance and reproducible evaluation cases distinguishing high-value branching questions (which change the next retrieved evidence) from low-value boilerplate questions (which should be skipped or resolved by reading docs).

## Acceptance Criteria
- A curated set of public scenarios covering: settled task (0 questions expected), technical fact (lookup instead of asking), and real tradeoff fork (1 question with divergent searches).
- Measure whether user answers actually change subsequent retrieved sources compared to skipping the question.
- Preserve `skip: true`, free-text reformulation, and non-blocking `finish`.

## Known Limitations
- Automated scoring of "question usefulness" without human feedback is unreliable; human review remains required.
