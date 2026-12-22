# Preventing memory and confirmation bias across sessions

**Labels:** `research`, `enhancement`

## Background
Within a single `ariq_explore` session, facts are tagged separately as `confirmed_now`, `past_preference`, or `model_inference`, and past preferences never silently remove candidates.

## Problem
AI agents that carry long-term memory across conversations frequently turn old preferences, outdated tool reputations, or previous guesses into invisible filters — causing confirmation bias and hiding newer or better-fitting solutions.

## Expected Behavior
Explore explicit user-controlled rules and test cases ensuring prior preferences can guide exploration questions without silently excluding alternatives or overriding current task requirements.

## Acceptance Criteria
- Offline tests verifying that stale preferences never suppress a newly relevant candidate or settled-dimension check.
- Guidance for hosts that persist cross-session memory to label recalled facts distinctly from `confirmed_now`.
- Zero hidden persistent memory database added inside ARIQ itself.

## Known Limitations
- ARIQ cannot inspect or override a host's internal memory system; enforcement depends on host behavior and prompt discipline.
