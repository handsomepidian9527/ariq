# Changelog

All notable changes to **ARIQ** (*Adaptive Research, Inquiry & Questioning*) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0-alpha.5] - 2026-12-25

Security release. Upgrade if you use ARIQ with a GitHub token that can read private or internal repositories.

### Security
- ARIQ now reads public repositories only. Previously, a token that could read private or internal repositories let them appear in search results and be inspected or read. Repositories that GitHub does not confirm as public are refused, with the same message as repositories that do not exist. Repository content is now read without the token until GitHub's anonymous quota runs out; after that, and for code search, extra visibility checks count against the session budget. See `SECURITY.md`.
- GitHub's secondary rate limits are recognised even when only the error message identifies them. They are reported as a rate limit, and the token is not used to get around them.
- `ariq_search_code` rejects unquoted `repo:`, `org:`, `user:`, and `enterprise:` in the query, which could widen the search beyond the given repository.

### Fixed
- `ariq_explore` now flags a preference that is reported both as recalled from earlier and as confirmed now without a recorded answer, and the skill tells hosts never to treat recalled preferences as current requirements.
- Zero-hit search retries no longer add a "No GitHub matches" message when the retry itself failed or was limited, list each dropped word once, and state that `unmatchedTerms` checks only name, description, and topics (`unmatchedTermsBasis`).

### Notes
- Code search and, once GitHub's anonymous quota is used up, repository reads cost more requests than in `v0.2.0-alpha.4`. Session budgets are unchanged, so heavy users with a token may reach them sooner. See the table in `SECURITY.md`.
- The refusal of private and internal repositories was tested with synthetic data only, not with a real private repository.

## [0.2.0-alpha.4] - 2026-12-25

Claude Code `.mcp.json` lossless merge, staged `doctor` host-truth diagnostics, and bounded zero-hit search recovery. No experimental research features merged; npm registry publishing remains deferred during Public Alpha.

### Added
- Staged `doctor` output (`stages`: `installed`, `registered`, `userApproval`, `hostConnected`, `hostToolsUsable`, plus `verifiedUpTo`, `localBundleProbe`, and `registeredCommand`). Each stage is proven independently and `hostToolsUsable` is always `not_verified` because `doctor` cannot prove live conversation behavior.
- `--host-cli` support for Claude Code (`doctor --host claude --scope project --target <dir> --host-cli <abs-claude>`), parsing `claude mcp get ariq` fail-closed into `verified`, `pending_approval`, `rejected_by_user`, `failed_to_connect`, `other_scope_or_missing`, `different_entry`, or `not_verified` with actionable `nextStep` messages.
- Bounded zero-hit repository search recovery (`relaxEmpty: true` on the MCP tool): retries up to 3 completed `empty` plain queries (>3 words) once using the first 3 words, fetches a single 20-item page, re-ranks locally by dropped-term metadata mentions (never by stars), keeps original query `status: "empty"`, exposes `relaxed.droppedTerms` and `relaxed.unmatchedTerms`, re-checks privacy on shortened queries, and counts retries against the existing request budget.

### Fixed
- Enabled lossless surgical merge of `mcpServers.ariq` into pre-existing Claude Code project `.mcp.json` files (sharing the bundled `jsonc-parser` editor), preserving unrelated servers, unknown keys, CRLF/tabs, and integers beyond `Number.MAX_SAFE_INTEGER` (including `1e400`) verbatim while continuing to reject invalid JSON and duplicate keys untouched.
- Supported upgrading from `v0.2.0-alpha.3` Claude receipts (which lack `entryHash`/`mcpServersCreated`) and allowed `uninstall` to clean up ARIQ-owned files even after `claude mcp remove ariq` detached the registration (while `update` still refuses).
- Fixed `doctor` to verify the registered Node.js executable statically (`same_node_as_doctor`, `present_not_executed`, `missing`, `unsupported`) without ever executing arbitrary commands read from project config or receipts.
- Fixed legacy GitHub owner names ending in a hyphen (e.g. `bk201-`) in `src/domain/repo-name.ts`, and prevented a single unreadable search item (`InvalidRepoNameError`) from discarding an entire GitHub search page (skipping it and reporting the page as `partial`).
- Updated `skills/ariq/SKILL.md` (and synced Antigravity copy) to guide host models to send concise 2–3 word queries (core function + most distinguishing requirement) to avoid GitHub AND-matching zero hits.

### Notes
- No experimental discovery, multi-source, or ranking patches were merged into `v0.2.0-alpha.4`.
- Claude Code approved interactive connection & live conversations, Codex CLI live conversations, and Windows remain **not yet verified**. Antigravity live ACP was verified on `v0.2.0-alpha.3` and was not re-run on `v0.2.0-alpha.4`.
- ARIQ does **not** claim proven end-to-end token savings or overall answer quality improvement over native AI hosts.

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
