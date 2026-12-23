# Release Notes — ARIQ v0.2.0-alpha.2 (Public Alpha)

> **Adaptive Research, Inquiry & Questioning**
> *Discover what you didn't know to ask.*
>
> Bug-fix Public Alpha release superseding **`v0.2.0-alpha.1`**. This release fixes the Node.js 20 / 22 (`npm` 10.x) `npm ci` lockfile conflict, restores strict `npm ci` in CI, and fixes the Quick Start build order in both READMEs. **No new product features were added.**

## What Changed Since `v0.2.0-alpha.1`

- **Fixed `npm ci` on Node.js 20 / 22 (`npm` 10.x):** Aligned `devDependencies.esbuild` to `^0.28.0` and synchronized `package-lock.json` to resolve the optional peer conflict with nested `vite@8` under `vitest@4`.
- **Restored strict CI:** Removed the broken `npm install` fallback from `.github/workflows/ci.yml` so both Node.js 20 and Node.js 22 verify clean installation with strict `npm ci`.
- **Fixed Quick Start documentation ordering:** Reordered `README.md` and `README.zh-TW.md` so users build `dist/server.mjs` (`npm ci && npm run check`) before running `npm run demo:explore`, and added consistent GitHub Release tarball install instructions.
- **Version & release hygiene:** Synchronized package, lockfile, manifests, server, skill, demo driver, bug report template, and version-sync tests to `0.2.0-alpha.2`; added [CHANGELOG.md](../CHANGELOG.md); attached installable `ariq-0.2.0-alpha.2.tgz` and `SHA256SUMS.txt` release assets.
- **Preserved legacy Needle migration:** Verified unmodified Needle SHA-256 manifests (`0.1.0`, `0.1.1`, `0.1.4`, `0.2.0-alpha.1`) remain intact in `scripts/legacy-manifests.mjs` for `--migrate-needle`.

## Installation

> **npm status:** Publishing `ariq` / `ariq-mcp` to npmjs.org is **deferred** during Public Alpha. Install from the GitHub Release tarball or from source below.

### Option 1: GitHub Release Tarball (Recommended for Quick Trial / Install)

Download `ariq-0.2.0-alpha.2.tgz` and `SHA256SUMS.txt` from this release, verify the checksum, and then either unpack directly or install into a Node.js project:

```bash
# 1. Verify SHA-256 checksum
shasum -a 256 -c SHA256SUMS.txt
# (Linux alternative: sha256sum -c SHA256SUMS.txt)

# 2A. Unpack and run directly (zero npm install needed; includes built dist/server.mjs)
tar -xzf ariq-0.2.0-alpha.2.tgz
cd package
node scripts/explore.mjs
# Install skill into a project:
# node scripts/install.mjs --host claude --scope project --target /path/to/your-project

# 2B. Or install into an existing Node.js project
# npm install ./ariq-0.2.0-alpha.2.tgz
```

The exact SHA-256 digest of `ariq-0.2.0-alpha.2.tgz` is published in `SHA256SUMS.txt` on the GitHub Release (and listed inline in the GitHub Release page notes).

### Option 2: From Source

**Runtime prerequisites:** Node.js `>=20`. (Development `npm ci` / `npm test` requires Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` for Vitest 4.)

```bash
git clone --branch v0.2.0-alpha.2 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
npm run demo:explore
```

## Known Limitations & Unverified Items

- **npm publishing deferred:** Neither `ariq` nor `ariq-mcp` is published on npmjs.org yet.
- **Built-in retrieval is GitHub REST only:** Non-GitHub sources (docs, papers, forums, packages) rely on your host's web search.
- **No semantic evaluation:** `ariq_explore` uses lexical normalization only and records host-reported receipts without fetching remote URLs itself.
- **End-to-end token savings not yet proven:** Do not assume ARIQ reduces total billed tokens versus native AI hosts; measure on your own host and tasks.
- **Unverified hosts:** Codex CLI and Claude Code live chats remain **not yet verified**. The isolated live Antigravity (`agy 1.6.2`) ACP walkthrough was performed on `v0.2.0-alpha.1`; `v0.2.0-alpha.2` contains no tool-logic changes and is verified via strict `npm ci`, full test suite, `agy plugin validate --strict`, and clean release download checks. See [platform-compatibility.md](./platform-compatibility.md).
