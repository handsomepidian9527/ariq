# Scoped Installation, Verification (`doctor`), Upgrade & Uninstall

This guide covers ARIQ's unified scoped manager (`ariq install|doctor|update|uninstall`, or `node scripts/cli.mjs ...` from a checkout). Normal ARIQ research remains **manual-only and read-only**; installation is a separate, explicitly authorized write action.

With no arguments, `ariq` still starts the standard stdio MCP server so existing MCP clients keep working unchanged.

## Prerequisites

- **Node.js `>=20`** for running ARIQ, installing, diagnosing, and uninstalling.
- **No Python required.** Configuration validation uses mature, zero-transitive-dependency libraries bundled into `dist/config-parsers.mjs`: `smol-toml` (BSD-3-Clause, TOML 1.0/1.1 with BigInt precision and `0001-01-01` date support) and `jsonc-parser` (MIT, strict duplicate-key detection and lossless surgical JSON edits preserving unrelated large integers).
- Development tests (`npm ci && npm test`) require Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` (Vitest 4).

## Supported Host / Scope Matrix

| Host & Scope | What the scoped manager writes | Safety & intentional limits |
|---|---|---|
| `--host codex --scope project --target <dir>` | `<dir>/.agents/skills/ariq`, `<dir>/.codex/config.toml` (marked block), `<dir>/.ariq-local/codex/{server.mjs,receipt.json}` | Leaves unrelated TOML text byte-for-byte intact; never touches user config or enables Codex project trust. |
| `--host codex --scope user` | `~/.agents/skills/ariq`, `~/.codex/config.toml` (marked block), `~/.ariq-local/codex/{server.mjs,receipt.json}` | Uses documented `~/.agents/skills` (legacy installer used `~/.codex/skills`). Rejects non-default `CODEX_HOME`. |
| `--host claude --scope project --target <dir>` | `<dir>/.claude/skills/ariq`, `<dir>/.mcp.json` (surgical merge of `mcpServers.ariq`), `<dir>/.ariq-local/claude/{server.mjs,receipt.json}` | Preserves every other server and top-level key, and refuses if an `ariq` entry already exists or was edited. If the entry was removed (for example with `claude mcp remove ariq -s project`), `uninstall` still removes the ARIQ-owned files; `update` refuses. Claude user scope is not automated. |
| `--host antigravity --scope user` | `~/.gemini/config/skills/ariq`, `~/.gemini/config/mcp_config.json` (surgical merge of `mcpServers.ariq`), `~/.ariq-local/antigravity/{server.mjs,receipt.json}` | Preserves all other top-level keys and other `mcpServers` entries. `--scope project` is explicitly rejected (never silently promotes to user scope); for project-only skills use `npm run install:agy`. |

> Do not mix the legacy `scripts/install.mjs` installer and the scoped manager (`scripts/cli.mjs`) on the same skill directory. Remove an unmodified legacy install with its matching `uninstall:*` command first.

## Quick Trial in a Disposable Directory

```bash
# From a built checkout (after npm ci && npm run build), or an unpacked release tarball:
project="$(mktemp -d)"

# 1. Install
node scripts/cli.mjs install --host codex --scope project --target "$project"

# 2. Diagnose (read-only, zero network)
node scripts/cli.mjs doctor --host codex --scope project --target "$project"

# 3. Uninstall cleanly
node scripts/cli.mjs uninstall --host codex --scope project --target "$project"
```

Use a real project or `--scope user` only when you intend to write its configuration.

## How to Trigger ARIQ in Each Host

| Host | Exact Manual Trigger | Policy |
|---|---|---|
| **Antigravity** | `/ariq` | Manual-only skill + rule (`~/.gemini/config/skills/ariq`) |
| **Claude Code** | `/ariq` | `disable-model-invocation: true` |
| **Codex CLI** | `$ariq` | `allow_implicit_invocation: false` |

Ordinary conversation (for example, casually mentioning a tool or asking a general coding question) should **never** trigger ARIQ.

## Five Separate Verification States (`ariq doctor`)

`doctor` is read-only and zero-network by default. It never executes an arbitrary command read from host config — it only probes the verified, unmodified ARIQ bundle recorded in its receipt, using the Node.js that runs `doctor`. The registered Node.js path is checked statically and reported as `registeredCommand`: `same_node_as_doctor`, `present_not_executed` (exists, but a different binary that `doctor` deliberately did not run), `missing` (for example after a Node.js upgrade; `ok` is `false`, run `update`), `unsupported`, or `not_checked`.

1. **`skillInstalled`:** `verified` (hashes match receipt), `present_unverified` (modified/unowned), or `absent`.
2. **`mcpRegistered`:** `declared_not_host_verified` (matching entry exists in the selected config file), `verified_effective_host_view` (confirmed via explicit `--host-cli`), `conflict_or_other_entry` (an existing unmanaged `ariq` key such as `null`, `false`, `""`, `[]`, or another command is present and preserved), `missing_in_selected_scope`, or `invalid_config` (syntax error, non-UTF-8, or duplicate JSON keys).
Read `stages` first. Each stage is proven separately and never inferred from an earlier one; `verifiedUpTo` names the last consecutive proven stage:

| Stage | Proven by | Values |
|---|---|---|
| `installed` | file hashes match the receipt and this build | `verified`, `not_verified` |
| `registered` | matching `ariq` entry in the selected config file | `verified`, or the `mcpRegistered` reason |
| `userApproval` | Claude Code only, with `--host-cli` | `approved`, `pending`, `rejected`, `unknown`, `not_checked`, `not_reported_by_host_cli` |
| `hostConnected` | Claude Code only, with `--host-cli` | `connected`, `not_connected`, `unknown`, `not_checked`, `not_reported_by_host_cli` |
| `hostToolsUsable` | a real host conversation; `doctor` cannot prove it | always `not_verified` |

`localBundleProbe`, `serverReachable`, and `toolsAvailable` describe only the bundle that `doctor` starts itself. They do **not** mean that the host is connected.

3. **`serverReachable`:** `verified` when the installed ARIQ bundle responds cleanly to stdio `initialize`.
4. **`toolsAvailable`:** `verified` when `tools/list` exposes all 7 default `ariq_*` tools and an offline `ariq_explore` plan smoke call succeeds with zero network requests.
5. **`hostConversationVerified`:** Always `not_tested` by `doctor`. Confirming real model behavior requires an actual chat session (one explicit `/ariq` or `$ariq` invocation and one ordinary casual prompt confirming zero `ariq_*` calls).

`doctor` also reports `githubAuth` — a read-only, zero-secret summary matching `src/infrastructure/github/token.ts` precedence (reporting `mode`, `anonymous`, `forcedAnonymousBy`, `credentialSource`, `ghFallbackDisabled`, `tokenFilePresent`, and `shadowedCredentialSources` when `ARIQ_ANONYMOUS=1` overrides configured tokens). It never reads symlinked token files, never executes `gh auth token`, and never outputs token values or absolute home paths.

Optional effective-registry check (pass an **owner-trusted** absolute CLI path):

```bash
# Codex
node scripts/cli.mjs doctor --host codex --scope project --target "$project" --host-cli "$(command -v codex)"

# Antigravity (reads `agy mcp list` under $HOME)
node scripts/cli.mjs doctor --host antigravity --scope user --host-cli "$(command -v agy)"

# Claude Code (reads `claude mcp get ariq`; if the server is approved, Claude Code starts it for a health check)
node scripts/cli.mjs doctor --host claude --scope project --target "$project" --host-cli "$(command -v claude)"
```

Claude Code does not start project `.mcp.json` servers until you approve them. After `install`, run `claude` in the project once and approve `ariq`. Until then `doctor --host-cli` reports `effectiveHostView: "pending_approval"` and exits `2`.

Exit codes: `0` = all requested checks passed (`local_ready_host_unverified` without `--host-cli`, or `effective_registry_verified` with `--host-cli`); `2` = inspected but incomplete/not verified; `1` = refused due to unsafe path, invalid flag, or conflict.

## Upgrade, Rollback, Ownership & Limits

- **Update:** Run `node scripts/cli.mjs update --host ... --scope ... [--target ...]` from the newer build/tarball. Unmodified ARIQ-owned files are replaced atomically via sibling temp files + `rename`; any locally edited skill, runtime, or config entry causes refusal with zero overwrites.
- **Uninstall:** Removes only unmodified ARIQ-owned files and directories recorded as newly created and still empty. Pre-existing empty directories, shared parent trees, and unrelated config entries (including servers added after ARIQ was installed) are preserved.
- **Rollback on handled failure:** If a write or post-install stdio verification fails, the manager restores prior file images only where the current file still matches its written postimage (concurrent user edits are preserved and reported as `rollback incomplete`).
- **Symlink & permission guards:** Refuses symlinks, non-regular files, hardlinks (`nlink !== 1`), read-only files, and foreign-owned target files anywhere under the selected anchor directory.
- **Cooperation & crash limits:** Uses an exclusive lock file (`.ariq-scoped-manager.lock`). It is **not crash-atomic** across power loss/SIGKILL and is not an OS sandbox against concurrent local attackers. If a lock remains after a crash, inspect running processes and target files manually before deleting the lock file.
- **Not qualified on:** POSIX ACLs, extended attributes, network-mounted filesystems, or Windows permissions.
