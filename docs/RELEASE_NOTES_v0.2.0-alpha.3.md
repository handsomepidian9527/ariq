# Release Notes — ARIQ v0.2.0-alpha.3 (Public Alpha)

> **Adaptive Research, Inquiry & Questioning**
> *Discover what you didn't know to ask.*
>
> Installation reliability and diagnostics release. **No experimental research features were added** (`MULTISOURCE_PROTOTYPE`, `ADAPTIVE_DISCOVERY`, and `DISCOVERY_RANKING_EXPERIMENT` remain out of `main`).

## What Changed Since `v0.2.0-alpha.2`

- **Unified scoped lifecycle manager (`ariq install|doctor|update|uninstall` / `node scripts/cli.mjs`):**
  - Manages Codex (`project` & `user`), Claude Code (`project`, new or wholly owned `.mcp.json`), and Antigravity (`user`, surgical lossless merge of `~/.gemini/config/mcp_config.json`; `--scope project` explicitly rejected without silent promotion).
  - Keeps zero-argument `ariq` as the standard stdio MCP server; adds `ariq --version` / `-v`.
  - Tracks per-file ownership hashes, checks ancestor symlinks/hardlinks/permissions, rolls back handled write/verification failures where postimages match, and refuses to overwrite modified or unmanaged files/entries.
- **Zero-Python, lossless bundled config parsers (`dist/config-parsers.mjs`):**
  - Bundles `smol-toml@1.9.1` (BSD-3-Clause, `integersAsBigInt: 'asNeeded'`) for TOML validation with zero Python dependency (fixes `0001-01-01` dates and 64-bit integers).
  - Bundles `jsonc-parser@3.3.1` (MIT) for strict duplicate-key detection at all nesting depths and surgical JSON edits preserving unrelated large integers (e.g. `9007199254740993`) verbatim.
- **Hardened ownership & `doctor` accuracy:**
  - Explicit `hasAriqKey` checks across Codex, Claude, and Antigravity reject taking over or erasing existing `null`/`false`/`""`/`0`/`[]`/`{}` `ariq` keys (`conflict_or_other_entry`).
  - Five-stage read-only `doctor` separates `skillInstalled`, `mcpRegistered`, `serverReachable`, `toolsAvailable`, and `hostConversationVerified`, plus `runtimeStatus`.
  - `parseAgyMcpListMatch()` fails closed on duplicate, contradictory, or malformed/incomplete `ariq` rows.
  - Completed legacy `scripts/install.mjs` ancestor symlink guards and normalized CRLF line endings in `scripts/bundled-notices.mjs`.
- **Beginner-friendly bilingual documentation:** Updated `README.md`, `README.zh-TW.md`, and `docs/scoped-installation.md` with Skill vs. MCP Server explanations, exact host triggers (`/ariq` vs `$ariq`), supported search sources, unverified environments, and troubleshooting.

## Installation

> **npm status:** Publishing `ariq` / `ariq-mcp` to npmjs.org is **deferred** during Public Alpha. Install from the GitHub Release tarball or from source below.

### Option 1: GitHub Release Tarball (Recommended for Quick Trial / Install)

Download `ariq-0.2.0-alpha.3.tgz` and `SHA256SUMS.txt` from this release, verify the checksum, and then either unpack directly or install into a Node.js project:

```bash
# 1. Verify SHA-256 checksum (Linux: sha256sum -c SHA256SUMS.txt)
shasum -a 256 -c SHA256SUMS.txt

# 2A. Unpack and run directly (zero npm install needed; includes dist/server.mjs & dist/config-parsers.mjs)
tar -xzf ariq-0.2.0-alpha.3.tgz
cd package
node scripts/cli.mjs --version
node scripts/explore.mjs
# Install & diagnose:
# node scripts/cli.mjs install --host antigravity --scope user
# node scripts/cli.mjs doctor  --host antigravity --scope user --host-cli "$(command -v agy)"

# 2B. Or install into an existing Node.js project
# npm install ./ariq-0.2.0-alpha.3.tgz
```

### Option 2: From Source

**Runtime prerequisites:** Node.js `>=20`. (Development `npm ci` / `npm test` requires Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` for Vitest 4.)

```bash
git clone --branch v0.2.0-alpha.3 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
npm run demo:explore
```

## Host Verification Status & Known Limitations

| Host / Platform | Status |
|---|---|
| **Antigravity (`agy 1.6.3`, macOS arm64)** | **Verified** — isolated user-scope `install` / `agy mcp list` / `doctor --host-cli` / `update` / `uninstall`, `agy plugin validate --strict`, and isolated live ACP conversation (casual non-trigger + `/ariq search quick` real GitHub search + 7 schemas materialized under `ariq_ariq/`). |
| **Codex CLI (`0.172.0-alpha.2`, Linux Node 24.24.0)** | **Registry/Lifecycle verified** (independently by Jarvis on candidate patch); **live model conversation not yet verified**. |
| **Claude Code** | **Not yet verified** (no local CLI). |
| **Windows** | **Not yet verified**. |

- **npm publishing deferred:** Neither `ariq` nor `ariq-mcp` is published on npmjs.org yet.
- **Built-in retrieval is GitHub REST only:** Non-GitHub sources rely on your host's web search.
- **`smol-toml` legacy Date trade-off:** Keeps `useLegacyDate: true` for Node 20/22 compatibility (`2026-02-30` rolls over to `2026-03-02` via JS `Date`).
- **End-to-end token savings not yet proven:** ARIQ does **not** claim to save total billed tokens or outperform native AI assistants.
