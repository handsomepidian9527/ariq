# Changelog

All notable changes to **ARIQ** (*Adaptive Research, Inquiry & Questioning*) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
