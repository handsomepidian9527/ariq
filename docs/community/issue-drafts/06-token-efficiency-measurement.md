# Reproducible end-to-end token efficiency measurement

**Labels:** `performance`, `research`

## Background
ARIQ v0.2.0 Public Alpha reduces `tools/list` schema size (from 10,953 to 9,030 bytes for the 7 default `ariq_*` tools), defaults `ariq_inspect_repo` to `readmeMode="none"`, provides `outputMode="receipt"` on `ariq_read_file`, and tightens `quick` mode limits (`maxCandidates: 8`, `maxRequests: 4`, `perQuery` default `5`).

## Problem
Wire bytes of individual MCP responses do **not** prove end-to-end billed token savings compared to using a native AI host directly. On simple lookups, extra MCP handshake and schema overhead can actually increase total tokens.

## Expected Behavior
Design a reproducible measurement protocol comparing native host, Skill-only, and Skill+MCP arms across identical public tasks, reporting actual host-reported billed/usage tokens (not rough character estimates) alongside evidence quality.

## Acceptance Criteria
- Document exact host, model, version, caching behavior, and task prompts.
- Separate fixed per-session overhead (`tools/list` + skill instructions) from variable per-call cost.
- Publish both positive and negative outcomes (including tasks where skipping ARIQ is cheaper).
- Zero claims of token savings unless backed by matched-quality billed measurements.

## Known Limitations
- Many hosts do not expose exact prompt-cache hit rates or per-tool token breakdowns.
