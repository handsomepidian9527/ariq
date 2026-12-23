# Changelog

All notable changes to **ARIQ** (*Adaptive Research, Inquiry & Questioning*) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0-alpha.3] - 2026-12-24

Installation reliability and diagnostics release. No experimental research features merged; npm registry publishing remains deferred during Public Alpha.

### Added
- Scoped installation lifecycle manager (`ariq install|doctor|update|uninstall` / `node scripts/cli.mjs ...`) with ownership manifests, atomic sibling-temp swaps, rollback on handled failures, parent-directory symlink guards, and `ariq --version` (preserving zero-arg stdio MCP ABI).
- Explicit Antigravity user-scope registration (`--host antigravity --scope user`) with lossless surgical JSON edits via bundled `jsonc-parser@3.3.1` (MIT) and `doctor --host-cli <abs-agy>` effective registry check. Refuses `--scope project` explicitly without silent promotion.
- Five-stage read-only `doctor` diagnostics separating `skillInstalled`, `mcpRegistered` (including `conflict_or_other_entry` and `invalid_config`), `serverReachable`, `toolsAvailable`, and `hostConversationVerified`, plus `runtimeStatus` (`current` / `outdated` / `modified` / `missing` / `unverified`).
- Beginner-friendly bilingual README guidance explaining Skill vs. MCP Server, host-specific triggers (`/ariq` vs `$ariq`), supported search sources, unverified environments, and troubleshooting.

### Fixed
- Replaced Python 3.11+ `tomllib` dependency with bundled zero-transitive-dep `smol-toml@1.9.1` (BSD-3-Clause, `dist/config-parsers.mjs`, `integersAsBigInt: 'asNeeded'`), fixing macOS Python 3.9 / Ubuntu 22.04 Python 3.10 / no-Python environments as well as `0001-01-01` dates and 64-bit integers.
- Fixed Antigravity `mcp_config.json` precision loss on unrelated large integers (e.g. `9007199254740993`) via raw-slice and scanner-token post-edit verification; rejected duplicate JSON keys at all nesting depths.
- Fixed strict `hasAriqKey` ownership across Codex, Claude, and Antigravity so existing unmanaged `null`/`false`/`""`/`0`/`[]`/`{}` `ariq` entries are preserved and never taken over or deleted.
- Fixed `parseAgyMcpListMatch()` to fail closed on duplicate, contradictory, or malformed/incomplete `ariq` rows.
- Completed legacy `scripts/install.mjs` ancestor symlink checks (`destRoot`, receipts, Claude `.mcp.json`, and pre-write checks) and normalized CRLF line endings in `scripts/bundled-notices.mjs`.
- Handled corrupt `receipt.json` / `.mcp.json` gracefully in `doctor` and improved missing `dist/server.mjs` error messages.

### Notes
- No experimental discovery, multi-source, or ranking patches were merged into `v0.2.0-alpha.3`.
- Known trade-off: `smol-toml` stays on `useLegacyDate: true` for Node 20/22 compatibility (`2026-02-30` rolls over to `2026-03-02` via JS `Date`).
- Codex CLI live model conversation, Claude Code live model conversation, and Windows remain **not yet verified**. End-to-end token savings remain **not yet proven**.

## [0.2.0-alpha.2] - 2026-12-23

Bug-fix Public Alpha release superseding `v0.2.0-alpha.1`. No new product features; npm registry publishing remains deferred during Public Alpha.

### Fixed
- Aligned `devDependencies.esbuild` to `^0.28.0` and synchronized `package-lock.json` so strict `npm ci` passes cleanly on Node.js 20 (`npm` 10.8.x) and Node.js 22 (`npm` 10.9.x) without optional peer conflicts from nested `vite@8` under `vitest@4`.
- Removed the broken `npm install` fallback from `.github/workflows/ci.yml` and restored strict `npm ci` verification across the Node.js 20 / 22 matrix.
- Reordered Quick Start instructions in `README.md` and `README.zh-TW.md` so users build `dist/server.mjs` (`npm ci && npm run check`) before running `npm run demo:explore`, and added GitHub Release tarball install instructions.

### Changed
- Synchronized version metadata across `package.json`, `package-lock.json`, plugin manifests, server entrypoint (`src/main.ts`), primary skill (`skills/ariq/SKILL.md`), demo driver (`scripts/explore.mjs`), bug report template, and version-sync tests to `0.2.0-alpha.2`.
- Added `CHANGELOG.md` and GitHub Release tarball distribution (`ariq-0.2.0-alpha.2.tgz` + `SHA256SUMS.txt`).

### Notes
- Legacy Needle SHA-256 manifests (`0.1.0`, `0.1.1`, `0.1.4`, `0.2.0-alpha.1`) remain preserved in `scripts/legacy-manifests.mjs` for `--migrate-needle`.
- Codex CLI and Claude Code live chats remain **not yet verified**.
- End-to-end token savings compared to native AI hosts remain **not yet proven**.

## [0.2.0-alpha.1] - 2026-12-23

Initial public alpha release under the **ARIQ** brand (formerly developed under the working name **Needle**).

> **Note:** This initial tag has a known `npm ci` lockfile installation failure on Node.js 20 / 22 (`npm` 10.x) due to an `esbuild@0.25` vs `vite@8` optional peer conflict. Use **`v0.2.0-alpha.2`** instead.

### Added
- Standalone public repository (`handsomepidian9527/ariq`) with zero inherited private Git history.
- Single primary manual-only skill (`skills/ariq/`) with 8 modular internal references supporting `search`, `discover`, `trace`, `compare` (`competitors` alias), `compose`, `quick`, `standard`, and `deep`.
- Default 7-tool read-only stdio MCP server (`ariq_search_repos`, `ariq_inspect_repo`, `ariq_list_tree`, `ariq_read_file`, `ariq_search_code`, `ariq_build_handoff`, `ariq_explore`) plus 3 opt-in experimental tools (`ARIQ_EXPERIMENT_*`).
- Non-destructive legacy Needle detection and opt-in safe migration (`--migrate-needle`).
- Bilingual READMEs (`README.md`, `README.zh-TW.md`), compatibility docs, GitHub Actions CI, issue/PR templates, and 10 English community issue drafts.
