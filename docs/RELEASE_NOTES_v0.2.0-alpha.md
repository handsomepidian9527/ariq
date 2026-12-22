# Release Notes — ARIQ v0.2.0 Public Alpha (`0.2.0-alpha.1`)

> **Adaptive Research, Inquiry & Questioning**
> *Discover what you didn't know to ask.*
>
> First public alpha release of **ARIQ** (formerly developed as **Needle**) — a manually invoked, read-only research companion (MCP server + single modular skill) for Claude Code, Codex, and Antigravity.

## Highlights

- **Formal rebrand from Needle → ARIQ:**
  - Brand: **ARIQ** (*Adaptive Research, Inquiry & Questioning*), tagline *"Discover what you didn't know to ask."*
  - Repository: `handsomepidian9527/ariq` (clean standalone repository with zero inherited private Git history).
  - MCP server name: `ariq`; default tools renamed to `ariq_search_repos`, `ariq_inspect_repo`, `ariq_list_tree`, `ariq_read_file`, `ariq_search_code`, `ariq_build_handoff`, and `ariq_explore`.
  - Environment variables renamed to `ARIQ_ANONYMOUS`, `ARIQ_NO_GH_TOKEN`, `ARIQ_GITHUB_TOKEN`, `ARIQ_DEFAULT_DEPTH`, `ARIQ_DISABLE_EXPLORE` (and opt-in `ARIQ_EXPERIMENT_*`).
  - Historical third-party attributions, copyright notices, and pinned commit SHAs are preserved verbatim in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
- **Single primary skill entry (`skills/ariq/`):** Consolidated the previous 6 top-level skill entries into one `ariq` skill with internal modular references (`mode-search.md`, `mode-discover.md`, `mode-trace.md`, `mode-compare.md`, `mode-compose.md`, `depth-and-budgets.md`, `evidence-rules.md`, `handoff-template.md`) to avoid polluting users' skill menus. Supports `search`, `discover`, `trace`, `compare` (plus `competitors` alias), `compose`, `quick`, `standard`, and `deep`.
- **Safe legacy Needle detection & opt-in migration (`--migrate-needle`):**
  - Default installs detect legacy Needle installs (skills, `.needle-install.json`, Claude `"needle"` MCP entry) without modifying them and print a preview command.
  - `--migrate-needle` removes only verified unmodified Needle-owned skills (`.needle-managed.json` or SHA-256 manifest match for `v0.1.0` / `v0.1.1` / `v0.1.4` / `v0.2.0-alpha.1`) and verified Needle-owned Claude `"needle"` MCP entries.
  - Symlinks, unmanaged directories (including unrelated tools named `ariq` or `needle`), and customized MCP entries are **always preserved**, even with `--force`.
- **Exploration enabled by default:** `ariq_explore` is part of the default 7-tool stdio MCP server (opt out anytime with `ARIQ_DISABLE_EXPLORE=1`), preserving all honest research-state disclosures (`incomplete`, `leads_only`, `followedProposedQuery: false`, `queryDeviations`, `noNewEvidenceNotice`, `semanticAssessment: "unknown_not_evaluated_by_tool"`).
- **Tighter context & cost defaults:** `quick` preset (`maxCandidates: 8`, `maxRequests: 4`, `perQuery` default `5` / max `8`), default `readmeMode="none"`, `outputMode="receipt"` with automatic fallback to `full`, and compact `tools/list` schema.
- **Public documentation & community setup:** Bilingual READMEs ([English](../README.md) / [繁體中文](../README.zh-TW.md)), GitHub Actions CI, issue/PR templates, and 10 English draft research/engineering issues.

## Name & Registry Status (`2026-12-23`)

- **npm:** `ariq` (preferred) and `ariq-mcp` (fallback) are both available (`E404`). **npm publishing is deferred** until after Public Alpha review; install from source for now.
- **GitHub:** `handsomepidian9527/ariq` confirmed available; zero competing MCP research servers found under `ariq mcp`.
- **Official MCP Registry:** Zero servers named `ariq`.
- **Note:** A commercial marketing-analytics SaaS product exists at `getariq.com`; ARIQ is a distinct open-source developer research MCP server and Agent Skill.

## Known Limitations

- Built-in retrieval is GitHub REST only; non-GitHub research depends on host web search.
- `ariq_explore` uses lexical normalization only (no semantic similarity or relevance scoring) and records host-reported receipts without fetching remote URLs itself.
- End-to-end token savings compared to native AI hosts are **not yet proven**.
- Live verification on Codex CLI and Claude Code for `0.2.0-alpha.1` is still **not yet verified**; see [platform-compatibility.md](./platform-compatibility.md).
