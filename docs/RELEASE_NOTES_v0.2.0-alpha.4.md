# Release Notes — ARIQ v0.2.0-alpha.4 (Public Alpha)

> **Adaptive Research, Inquiry & Questioning**
> *Discover what you didn't know to ask.*
>
> Installation reliability, honest host-state diagnostics, and zero-hit search recovery release. **No experimental research features were added** (`MULTISOURCE_PROTOTYPE`, `ADAPTIVE_DISCOVERY`, and `DISCOVERY_RANKING_EXPERIMENT` remain out of `main`).

## What Changed Since `v0.2.0-alpha.3`

- **Claude Code `.mcp.json` lossless merge & upgrade compatibility:**
  - `install` / `update` / `uninstall` now merge `mcpServers.ariq` into pre-existing Claude project `.mcp.json` files using the bundled `jsonc-parser` editor instead of refusing occupied files.
  - Preserves unrelated servers, unknown top-level keys, CRLF/tab formatting, and integers beyond `Number.MAX_SAFE_INTEGER` (including `1e400`) verbatim; still refuses invalid JSON, comments, trailing commas, and duplicate keys without modifying the file.
  - Supports upgrading from `v0.2.0-alpha.3` Claude receipts (without `entryHash` / `mcpServersCreated`), and allows `uninstall` to clean up ARIQ-owned files even after `claude mcp remove ariq` detached the registration (`update` still refuses).
  - Still refuses to overwrite an `ariq` entry edited by the user.
- **Staged `doctor` diagnostics & Claude Code `--host-cli` truth:**
  - Adds `stages` (`installed`, `registered`, `userApproval`, `hostConnected`, `hostToolsUsable`), `verifiedUpTo`, `localBundleProbe`, and static `registeredCommand` checks (`same_node_as_doctor`, `present_not_executed`, `missing`, `unsupported`).
  - Never infers host approval or connection from local bundle probes, and never executes an arbitrary command named by a project config or receipt. `hostToolsUsable` is always `not_verified` because `doctor` cannot prove live conversation behavior.
  - Adds `doctor --host claude --scope project --target <dir> --host-cli <abs-claude>`, parsing `claude mcp get ariq` fail-closed so pending-approval, rejected, and failed-to-connect servers are reported as non-ready (exit `2`) with actionable `nextStep` guidance.
  - Preserves all prior JSON fields for backwards compatibility; Codex and Antigravity CLIs report `not_reported_by_host_cli` for approval and connection stages.
- **Bounded zero-hit repository search recovery & `SKILL.md` guidance:**
  - Retries up to 3 completed `empty` plain queries (>3 words) once using the first 3 words (`relaxEmpty: true` on the MCP tool), fetching a single 20-item page and re-ranking locally by dropped-term mentions in metadata (never by stars).
  - Keeps original query `status: "empty"`, exposes `relaxed.droppedTerms` and `relaxed.unmatchedTerms`, re-validates shortened queries through the privacy filter, and counts retries against the existing request budget. Failed, rate-limited, partial, and privacy-rejected queries never trigger fallback retries.
  - Updates `src/domain/repo-name.ts` to accept legacy GitHub owner names ending in a hyphen (e.g. `bk201-`), and makes `GitHubRestSource.search()` skip single unreadable entries (`InvalidRepoNameError`) while marking the page `partial` instead of discarding the entire page.
  - Updates `skills/ariq/SKILL.md` (and synced Antigravity copy) to advise 2–3 word queries (core function + most distinguishing requirement), matching our blind-graded search study where model-rewritten queries (strategy C: `2.53` avg strict@5) outperformed both fixed 3-word truncation (B: `0.94`) and server-side dropped-term re-ranking (D@20: `1.62`).

## Installation

> **npm status:** Publishing `ariq` / `ariq-mcp` to npmjs.org is **deferred** during Public Alpha. Install from the GitHub Release tarball or from source below.

### Option 1: GitHub Release Tarball (Recommended for Quick Trial / Install)

Download `ariq-0.2.0-alpha.4.tgz` and `SHA256SUMS.txt` from this release, verify the checksum, and then either unpack directly or install into a Node.js project:

```bash
# 1. Verify SHA-256 checksum (Linux: sha256sum -c SHA256SUMS.txt)
shasum -a 256 -c SHA256SUMS.txt

# 2A. Unpack and run directly (zero npm install needed; includes dist/server.mjs & dist/config-parsers.mjs)
tar -xzf ariq-0.2.0-alpha.4.tgz
cd package
node scripts/cli.mjs --version
node scripts/explore.mjs
# Install & diagnose (Claude Code project example):
# node scripts/cli.mjs install --host claude --scope project --target /path/to/your-project
# node scripts/cli.mjs doctor  --host claude --scope project --target /path/to/your-project --host-cli "$(command -v claude)"

# 2B. Or install into an existing Node.js project
# npm install ./ariq-0.2.0-alpha.4.tgz
```

### Option 2: From Source

**Runtime prerequisites:** Node.js `>=20`. (Development `npm ci` / `npm test` requires Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` for Vitest 4.)

```bash
git clone --branch v0.2.0-alpha.4 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
npm run demo:explore
```

## Host Verification Status & Known Limitations

| Host / Platform | Status |
|---|---|
| **Claude Code (`2.1.355`, macOS arm64)** | **Install/merge/upgrade & `doctor --host-cli` (unapproved/rejected/preflight) verified**; **approved interactive connection, explicit `/ariq` live conversation, and casual non-trigger NOT yet verified**. |
| **Antigravity (`agy 1.6.3`, macOS arm64)** | **Tarball lifecycle & `agy plugin validate --strict` verified on `v0.2.0-alpha.4`**; live ACP conversation verified on `v0.2.0-alpha.3` (**not re-run on `v0.2.0-alpha.4`**). |
| **Codex CLI (`0.172.0-alpha.2`, Linux Node 24.24.0)** | **Tarball lifecycle verified on `v0.2.0-alpha.4`**; CLI registry verified on `v0.2.0-alpha.3` (**not re-run on `v0.2.0-alpha.4`**); **live model conversation NOT yet verified**. |
| **Windows** | **Not yet verified**. |

- **npm publishing deferred:** Neither `ariq` nor `ariq-mcp` is published on npmjs.org yet.
- **Built-in retrieval is GitHub REST only:** Non-GitHub sources rely on your host's web search.
- **`relaxed` fallback limits:** Keeps only the first 3 words; if those omit the core function (e.g. `git pre commit`), fallback results can still be off-target (`unmatchedTerms` discloses this). Each retry uses 1 extra request (up to 3 per call) against GitHub's anonymous limit (10 search req/min).
- **`parseClaudeMcpGet` format coupling:** Parses human-readable `claude mcp get ariq` output from Claude Code 2.1.355 and fails closed (`not_verified`) if the CLI output format changes.
- **No proven token savings or quality superiority:** ARIQ does **not** claim to save end-to-end billed tokens or improve overall answer quality compared to native AI assistants. In our post-fix synthetic comparison (5 tasks, 1 run/arm, Sonnet subagents via stdio bridge), blind-graded quality was indistinguishable from native Claude while ARIQ cost more; human evaluation remains open in Issue #9.
