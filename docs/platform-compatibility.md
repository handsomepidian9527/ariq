# Platform Compatibility Matrix (`ARIQ v0.2.0-alpha.5`)

> Policy: Never substitute MCP stdio protocol tests, installer round-trips, or CLI registry checks for full live model conversation verification. Any unverified flow is explicitly marked **Not yet verified**.

## Summary Matrix

Cells name the host version they were checked with, where it was recorded.

| Check | Antigravity (macOS arm64) | Codex CLI | Claude Code (macOS arm64) | Windows |
|---|---|---|---|---|
| **Plugin / manifest validation** | **Verified on `alpha.5`** (`agy 1.6.4`; `agy plugin validate integrations/antigravity/ariq --strict --json`: `findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`) | Partial (`.codex-plugin/plugin.json` + `allow_implicit_invocation: false` prepared) | Partial (`.claude-plugin/plugin.json` + `disable-model-invocation: true` prepared) | Not verified |
| **Scoped lifecycle (`install` / `doctor` / `update` / `uninstall`)** | **Verified on `alpha.5`** (`agy 1.6.4`; isolated user-scope tarball lifecycle, `alpha.4` -> `alpha.5` upgrade, `doctor --host-cli`) | **Tarball lifecycle and `alpha.4` -> `alpha.5` upgrade verified on `alpha.5`** (macOS arm64, without Codex CLI); CLI registry verified on `alpha.3` (`0.172.0-alpha.2`, Linux, Node 24.24.0; not re-run since) | **Verified on `alpha.5`** (`2.1.358`; `.mcp.json` merge, `alpha.4` -> `alpha.5` upgrade, uninstall, `doctor --host-cli` pending); detached uninstall and `doctor --host-cli` rejected/preflight verified on `alpha.4` (`2.1.355`) | Not verified |
| **Isolated live runtime & 7-tool discovery** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Partial (live `claude -p` sessions: `connected` + 7 tools; **interactive approval prompt not yet verified**) | Not verified |
| **Casual-chat non-trigger** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Verified with `claude -p` (3 prompts, 0 `ariq_*` calls) | Not verified |
| **Direct `/ariq search quick` (real GitHub)** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Verified with `claude -p` (1 run, anonymous mode) | Not verified |
| **Multi-turn `/ariq` exploration** | Live ACP verified on `alpha.2` (`agy 1.6.2`, **not re-run since**) | Not yet verified | Partial (`claude -p` + `--resume`, 1 run: searched first, asked one question, changed its recommendation after the answer; **follow-up turn made no `ariq_*` calls**) | Not verified |
| **Legacy Needle `--migrate-needle`** | Verified on `v0.2.0-alpha.1` archive | Verified via Vitest | Verified on `v0.2.0-alpha.1` archive | Not verified |

## Notes

- **Claude Code `doctor` stages:** With `--host-cli`, `doctor` distinguishes `installed`, `registered`, `userApproval`, `hostConnected`, and `hostToolsUsable` (always `not_verified`). A project server stays `pending_approval` (exit `2`) until approved inside `claude`.
- **Claude Code live runs (2026-12-25):** Built from `main` at `4d5b42a` (after the `alpha.4` tag; the server still reports `0.2.0-alpha.4`), Claude Code `2.1.355`, Claude Sonnet 5.6, Node.js 25.2.1, macOS 26.1 arm64. Each run used a scoped install in a throwaway project, non-interactive `claude -p`, and `enabledMcpjsonServers: ["ariq"]` in `.claude/settings.local.json` instead of the approval prompt. Uninstall left no ARIQ files.
  - Casual chat: three prompts (an idea related to ARIQ's use case, "I want to make an AI game", and one mentioning ARIQ by name) made no tool calls.
  - `/ariq search quick`: loaded `mode-search.md` and `depth-and-budgets.md`, then called `ariq_search_repos` once and host web search once.
  - `/ariq quick` with a follow-up: turn 1 called `ariq_search_repos` and `ariq_explore` (`observe`, five `lead` receipts). The question was asked in chat, not through the `question` step. Turn 2 used host web tools only and never called `finish`, so the `ariq_explore` disclosures were not produced.
  - `doctor --host-cli` still reported `pending_approval` (exit `2`) with that setting in place, although `claude -p` connected.
- **Lazy plugin MCP schema materialization in `agy 1.6.3`:** Right after `session/new` (within 5s), the isolated plugin `mcp/ariq_ariq/` directory had not yet been lazily written to disk; after the first explicit `/ariq` turn it contained all 7 `ariq_*.json` schemas (observed on `alpha.3`).
- **Pending verification:** The interactive approval prompt and interactive chats on Claude Code, live model conversations on Codex CLI, re-running live ACP on `alpha.5`, and Windows paths/permissions remain tracked in [Issue #10](https://github.com/handsomepidian9527/ariq/issues/10) ([10-mcp-host-compatibility-matrix.md](./community/issue-drafts/10-mcp-host-compatibility-matrix.md)).
