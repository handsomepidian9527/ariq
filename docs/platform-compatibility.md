# Platform Compatibility Matrix (`ARIQ v0.2.0-alpha.2`)

> Policy: Never substitute MCP stdio protocol tests, installer round-trips, or partial tool recognition for full live host verification. Any unverified flow is explicitly marked **Not yet verified**.
>
> Note: The isolated live `agy 1.6.2` ACP walkthrough below was executed on `v0.2.0-alpha.1` (`dist/server.mjs` SHA-256 `aee50eaa2a04aceccd16cecc26a7d8ba26f2475d09143477ad109ad99c88092b`). `v0.2.0-alpha.2` is a dependency/CI/docs fix release with identical runtime tool logic; it is re-verified via strict `npm ci`, full unit/stdio E2E tests, `agy plugin validate --strict`, and clean release tarball installation.

## Summary Matrix

| Check | Antigravity (`agy 1.6.2`) | Codex CLI | Claude Code |
|---|---|---|---|
| **Host version checked** | `agy 1.6.2` (macOS arm64) | Not installed locally | Not installed locally |
| **Plugin / manifest validation** | **Verified** (`agy plugin validate integrations/antigravity/ariq --strict --json`: `findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`) | Partial (`.codex-plugin/plugin.json` + `allow_implicit_invocation: false` prepared) | Not verified (`.claude-plugin/plugin.json` + `disable-model-invocation: true` prepared) |
| **From-scratch install, Needle migration & uninstall** | **Verified** (clean export `npm ci && npm run check`, single `ariq` skill, zero ARIQ file residue; empty `.agents/skills` kept) | **Verified** (single `ariq` skill, zero ARIQ file residue; empty `.agents/skills` kept) | **Verified** (single `ariq` skill, empty `.mcp.json` removed, zero ARIQ file residue; real Needle `v0.2.0-alpha.1` archive migrated cleanly via `--migrate-needle`) |
| **Isolated live runtime & 7-tool discovery** | **Verified live** (`agy acp` isolated `--app-data-dir ariq-v020-e2e --include-default-customizations=false`; all **7** `ariq_*.json` tool schemas discovered: `ariq_search_repos`, `ariq_inspect_repo`, `ariq_list_tree`, `ariq_read_file`, `ariq_search_code`, `ariq_build_handoff`, `ariq_explore`) | Not yet verified | Not verified (CLI not installed locally) |
| **Casual-chat non-trigger** | **Verified live** (`end_turn`, `16.05s`, `0` tool calls, `0` `ariq_*` calls) | Not yet verified | Not verified |
| **Direct `/ariq search quick`** | **Verified live** (`end_turn`, `47.30s`, loaded `skills/ariq/SKILL.md` + `mode-search.md` + `depth-and-budgets.md` + `evidence-rules.md`, called `ariq_search_repos` + web search) | Not yet verified | Not verified |
| **Multi-turn `/ariq` exploration** | **Verified live** (Turn 1 `81.35s`: `ariq_search_repos` + 2 web searches + 2 `ariq_explore` calls; Turn 2 `78.65s`: `ariq_search_repos` + `ariq_inspect_repo` + 2 pinned-SHA `ariq_read_file` calls on `ealush/vest` `LICENSE` + 2 `ariq_explore` calls) | Not yet verified | Not verified |
| **3 abnormal disclosures (`ariq_explore`)** | **Verified via direct stdio JSON-RPC** against built `dist/server.mjs` (`case6a` `incomplete`/`unperformedFollowup: true`, `case6b` `followedProposedQuery: false`/`queryDeviations`, `case6c` `queryExecuted: true`/`newInformationGained: false`/`leads_only`); not separately re-prompted via ACP LLM in this rename round | Not yet verified | Not verified |

## Isolated Live AGY Verification Details (`2026-12-23`)

- **Command flags:** `agy acp --process-per-session --sandbox --disable-telemetry --app-data-dir ariq-v020-e2e --include-default-customizations=false --dangerously-skip-permissions`
- **Bundle verified:** `dist/server.mjs` (SHA-256 `aee50eaa2a04aceccd16cecc26a7d8ba26f2475d09143477ad109ad99c88092b`)
- **Single-skill layout verified:** Only `skills/ariq/` installed into disposable git workspace (`.agents/skills/ariq/`); AGY dynamically loaded `SKILL.md` and only the mode reference needed (`references/mode-search.md`, `references/depth-and-budgets.md`, `references/evidence-rules.md`).
- **7 MCP tool schemas discovered** in isolated `ariq-v020-e2e/mcp/ariq/`: `ariq_build_handoff.json`, `ariq_explore.json`, `ariq_inspect_repo.json`, `ariq_list_tree.json`, `ariq_read_file.json`, `ariq_search_code.json`, `ariq_search_repos.json`.
- **Default `tools/list` size:** `9,000` bytes (7 `ariq_*` tools).
- **Pending hosts:** Live verification on Codex CLI and Claude Code for `ARIQ v0.2.0-alpha.2` remains tracked in [10-mcp-host-compatibility-matrix.md](./community/issue-drafts/10-mcp-host-compatibility-matrix.md).
