# Platform Compatibility Matrix (`ARIQ v0.2.0-alpha.3`)

> Policy: Never substitute MCP stdio protocol tests, installer round-trips, or CLI registry checks for full live model conversation verification. Any unverified flow is explicitly marked **Not yet verified**.

## Summary Matrix

| Check | Antigravity (`agy 1.6.3`, macOS arm64) | Codex CLI (`0.172.0-alpha.2`, Linux Node 24.24.0) | Claude Code | Windows |
|---|---|---|---|---|
| **Plugin / manifest validation** | **Verified** (`agy plugin validate integrations/antigravity/ariq --strict --json`: `findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`) | Partial (`.codex-plugin/plugin.json` + `allow_implicit_invocation: false` prepared) | Not verified (CLI not installed locally) | Not verified |
| **Scoped lifecycle (`install` / `doctor` / `update` / `uninstall`)** | **Verified** (user scope, lossless JSON edits, `agy mcp list`, `doctor --host-cli`, zero residue on clean home) | **Verified** (independently verified by Jarvis on Linux: CLI registry, `doctor`, `update`, `uninstall`, zero Python needed) | Unit/Vitest only (project scope `.mcp.json` + conflict/corrupt guards) | Not verified |
| **Isolated live runtime & 7-tool discovery** | **Verified live** (`agy 1.6.3 acp` isolated `--app-data-dir`; all 7 `ariq_*.json` schemas materialized under `mcp/ariq_ariq/` post-turn; `ariq_explore`, `ariq_inspect_repo`, `ariq_search_repos` read during `/ariq search quick`) | Not yet verified | Not verified (CLI not installed locally) | Not verified |
| **Casual-chat non-trigger** | **Verified live** (`end_turn`, `4,232 ms`, `0` tool calls) | Not yet verified | Not verified | Not verified |
| **Direct `/ariq search quick` (real GitHub)** | **Verified live** (`end_turn`, `45,421 ms`, loaded `SKILL.md` + 3 references, called real `ariq_search_repos` + web search) | Not yet verified | Not verified | Not verified |
| **Legacy Needle `--migrate-needle`** | Verified on `v0.2.0-alpha.1` archive | Verified via Vitest | Verified on `v0.2.0-alpha.1` archive | Not verified |

## Notes

- **Lazy plugin MCP schema materialization in `agy 1.6.3`:** Right after `session/new` (within 5s), the isolated plugin `mcp/ariq_ariq/` directory had not yet been lazily written to disk; after the first explicit `/ariq` turn it contained all 7 `ariq_*.json` schemas.
- **Pending verification:** Live model conversations on Codex CLI and Claude Code, and Windows paths/permissions, remain tracked in [Issue #10](https://github.com/handsomepidian9527/ariq/issues/10) ([10-mcp-host-compatibility-matrix.md](./community/issue-drafts/10-mcp-host-compatibility-matrix.md)).
