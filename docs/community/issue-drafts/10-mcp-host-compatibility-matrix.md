# Live MCP host compatibility matrix across hosts & OSes

**Labels:** `documentation`, `help wanted`, `good first issue`

## Background
ARIQ ships manifests, skills, and safe installer support for Antigravity, Claude Code, and Codex CLI, plus CI across Node 20 and Node 22. However, live end-to-end verification in every host/OS combination has not been completed.

## Problem
Each host differs in how it enforces manual-only invocation (`disable-model-invocation`, `allow_implicit_invocation`, rules), handles proxy env vars, discovers skills, and presents stdio MCP tool schemas.

## Expected Behavior
Collect reproducible, sanitized live verification reports from real users on Claude Code, Codex CLI, and Antigravity across macOS, Linux, and Windows to fill out `docs/platform-compatibility.md`.

## Acceptance Criteria
Reports include:
- Exact ARIQ version, host name & version, Node.js version, OS.
- Default 7-tool discovery check (`ariq_explore` included).
- Casual-chat non-trigger test (0 `ariq_*` calls).
- Explicit direct search (`/ariq search quick ...`).
- Vague multi-turn exploration (`/ariq quick ...` with follow-up).
- Clean uninstall and zero residue check.
- Redact all tokens, local paths, and personal data.

## Known Limitations
- Contributors must mark untested steps as **Not tested** rather than inferring pass status from installer or stdio tests.
