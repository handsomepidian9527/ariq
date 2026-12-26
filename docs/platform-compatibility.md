# Platform Compatibility Matrix (`ARIQ v0.2.0-alpha.5`)

> Policy: Never substitute MCP stdio protocol tests, installer round-trips, or CLI registry checks for full live model conversation verification. Any unverified flow is explicitly marked **Not yet verified**.

## Summary Matrix

Cells name the host version they were checked with, where it was recorded.

| Check | Antigravity (macOS arm64) | Codex CLI | Claude Code (macOS arm64) | Windows |
|---|---|---|---|---|
| **Plugin / manifest validation** | **Verified on `alpha.5`** (`agy 1.6.4`; `agy plugin validate integrations/antigravity/ariq --strict --json`: `findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`) | Partial (`.codex-plugin/plugin.json` + `allow_implicit_invocation: false` prepared) | Partial (`.claude-plugin/plugin.json` + `disable-model-invocation: true` prepared) | Antigravity strict validation passed (`agy 1.5.32`). Other manifests **Not tested**. |
| **Scoped lifecycle (`install` / `doctor` / `update` / `uninstall`)** | **Verified on `alpha.5`** (`agy 1.6.4`; isolated user-scope tarball lifecycle, `alpha.4` -> `alpha.5` upgrade, `doctor --host-cli`) | **Tarball lifecycle and `alpha.4` -> `alpha.5` upgrade verified on `alpha.5`** (macOS arm64, without Codex CLI); CLI registry verified on `alpha.3` (`0.172.0-alpha.2`, Linux, Node 24.24.0; see Windows for a separate `alpha.5` run) | **Verified on `alpha.5`** (`2.1.358`; `.mcp.json` merge, `alpha.4` -> `alpha.5` upgrade, uninstall, `doctor --host-cli` pending); detached uninstall and `doctor --host-cli` rejected/preflight verified on `alpha.4` (`2.1.355`) | Codex CLI project and user registration and Antigravity user lifecycle verified. See [Windows run](#windows-run). |
| **Isolated live runtime & 7-tool discovery** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Partial (`2.1.355`; live `claude -p` sessions on `4d5b42a`: `connected` + 7 tools, **not re-run on `alpha.5`**; **interactive approval prompt not yet verified**) | Codex app-server listed all 7 tools including `ariq_explore`. Live chat and Antigravity host discovery **Not tested**. |
| **Casual-chat non-trigger** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Verified on `4d5b42a` with `claude -p` (`2.1.355`, 3 prompts, 0 `ariq_*` calls; **not re-run on `alpha.5`**) | **Not tested** |
| **Direct `/ariq search quick` (real GitHub)** | Live ACP verified on `alpha.3` (`agy 1.6.3`, **not re-run since**) | Not yet verified | Verified on `4d5b42a` with `claude -p` (`2.1.355`, 1 run, anonymous mode; **not re-run on `alpha.5`**) | **Not tested** |
| **Multi-turn `/ariq` exploration** | Live ACP verified on `alpha.2` (`agy 1.6.2`, **not re-run since**) | Not yet verified | Partial on `4d5b42a` (`2.1.355`, separate `claude -p` processes with `--resume`, 1 run: searched first, asked one question, changed recommendation after answer; `--resume` restored chat history without the in-memory `ariq_explore` session; **follow-up turn made no `ariq_*` calls**; **not re-run on `alpha.5`**) | **Not tested** |
| **Legacy Needle `--migrate-needle`** | Verified on `v0.2.0-alpha.1` archive | Verified via Vitest | Verified on `v0.2.0-alpha.1` archive | **Not tested** |

## Windows run

2026-12-26 · Windows x64 build 10.0.26300 · Node.js 24.14.1 · ARIQ `0.2.0-alpha.5` built from `b23c0e0`. Both checks used disposable homes with anonymous GitHub configuration. No real user settings were changed.

| Check | Codex CLI 0.180.0-alpha.5.1 | Antigravity CLI 1.5.32 |
|---|---|---|
| Local discovery | Seven default tools including `ariq_explore`. Offline plan used zero requests. | Same local probe via `doctor`. |
| Effective registry | `doctor --host-cli` exited 2 in an untrusted Git project. After the fixture granted trust only in its temporary home, project and user MCP registration checks passed. | `doctor --host-cli` verified the isolated user entry via `agy mcp list`. |
| Update and uninstall | A broken project update rolled back byte-for-byte. A changed bundle and skill then passed verification. Uninstall left only `.git` in the project and preserved unrelated user TOML. | Same-build update succeeded. The disposable home was empty after uninstall. |
| Host tool and skill discovery | Codex app-server returned seven tools for `ariq` without a tool error. The temporary home exposed the skill with `scope: repo`. A [separate project check](#codex-skill-scope-on-windows) found no ARIQ skill under the same environment overrides. | **Not tested** |
| Casual chat, explicit quick search and multi-turn follow-up | **Not tested** | **Not tested** |

To reproduce, build with `npm ci` and `npm run build`. With the native Codex executable, Git and tar on PATH, run `node test/manual/scoped-host-smoke.mjs` (on Windows use Node's bundled npm). The smoke packs locally and uses a project path containing spaces and non-ASCII characters. Review and redact output before sharing.

For the original Codex tool discovery check, use a new, empty temporary home as the working directory. Point `HOME` and `USERPROFILE` there, set `CODEX_HOME` to its `.codex` subdirectory and isolate `APPDATA`, `LOCALAPPDATA`, `TEMP` and `TMP` there. Verify Node's home before installing in Codex user scope. Start `codex app-server --stdio` under the same environment. After the `initialize` / `initialized` handshake, request `mcpServerStatus/list` with `{"serverName":"ariq","detail":"full"}`. Check the actual tool names. Stop the server and uninstall. The ARIQ registration, managed runtime directory and skill were absent afterwards. This check used no account or model turn. The first run in a restricted sandbox reported access denied starting MCP. The result above was observed outside that sandbox.

For Antigravity, run `agy plugin validate integrations/antigravity/ariq --strict --json` (one rule, skill and MCP server, no findings). In a separate process set `HOME` and `USERPROFILE` to the same new empty directory with a space and non-ASCII characters. Redirect `APPDATA` and `LOCALAPPDATA` inside it and confirm Node's `os.homedir()` points there. Run the [user-scope lifecycle](./scoped-installation.md) from the checkout, passing the absolute path to `agy.exe` only to `doctor --host-cli`. Check remaining files, including hidden entries, after uninstall.

Claude Code, elevated file symlinks, custom ACLs and network drives were **Not tested** on Windows. The installer regression tests exercised directory junctions on this machine. Local registration does not establish approval, actual tool use or manual-only behavior in a model conversation.

### Codex skill scope on Windows

On 2026-12-26 we repeated skill discovery with a local pack of `1fe357f` and the same Windows, Node and Codex versions as above. The [scoped smoke test](https://github.com/handsomepidian9527/ariq/blob/1fe357f400d9ab0289c6a18008a447e7f3839e26/test/manual/scoped-host-smoke.mjs) verified user MCP registration. We separately queried `skills/list` from a sibling Git project. Both the sandboxed and ordinary runs returned the following results with zero skill errors.

| Directory in `cwds` | After user install | After uninstall |
|---|---|---|
| Empty Git project outside the temporary home | No ARIQ entry | No ARIQ entry |
| Temporary home | One enabled `ariq` at the installed path, `scope: repo` | No ARIQ entry |

To repeat this manual check independently of the smoke script, which cleans up its own directories, follow these steps.

1. Create two sibling directories, a disposable home and an empty Git project. Use the Codex environment overrides above and verify Node's home. Install ARIQ in user scope only.
2. Start `codex app-server --stdio` **in the Git project**. After initialization, send `skills/list` with `{"cwds":["<absolute-project>","<absolute-temporary-home>"],"forceReload":true}`.
3. Match results by `cwd`. Require the project result to include an enabled `ariq` with `scope: user` at the installed `.agents/skills/ariq/SKILL.md` path before reporting user discovery.
4. Stop the server, uninstall from the same disposable home and repeat the listing with a fresh server. Check that both entries are clear.

Overriding `HOME` and `USERPROFILE` does not move the Windows profile known folder. [This Codex version](https://github.com/openai/codex/blob/60f833706f78dd3b923817d27484e6c6b1d79684/codex-rs/ext/skills/src/host_roots.rs#L60-L76) gets the user home from [`dirs::home_dir`](https://docs.rs/dirs/6.0.0/dirs/fn.home_dir.html), which uses that folder. We did not install into the actual profile. Discovery from that location remains **Not tested**.

## Notes

- **Claude Code `doctor` stages:** With `--host-cli`, `doctor` distinguishes `installed`, `registered`, `userApproval`, `hostConnected`, and `hostToolsUsable` (always `not_verified`). A project server stays `pending_approval` (exit `2`) until approved inside `claude`.
- **Claude Code live runs (2026-12-25, not re-run on `alpha.5`):** Built from `main` at `4d5b42a` (after the `alpha.4` tag and before `alpha.5`; the server reported `0.2.0-alpha.4`, and search behavior and skill text have changed in `alpha.5`), Claude Code `2.1.355`, Claude Sonnet 5.6, Node.js 25.2.1, macOS 26.1 arm64. Each run used a scoped install in a throwaway project, non-interactive `claude -p`, and `enabledMcpjsonServers: ["ariq"]` in `.claude/settings.local.json` instead of the approval prompt. Uninstall left no ARIQ files.
  - Casual chat: three prompts (an idea related to ARIQ's use case, "I want to make an AI game", and one mentioning ARIQ by name) made no tool calls.
  - `/ariq search quick`: loaded `mode-search.md` and `depth-and-budgets.md`, then called `ariq_search_repos` once and host web search once.
  - `/ariq quick` with a follow-up: turn 1 called `ariq_search_repos` and `ariq_explore` (`observe`, five `lead` receipts), and asked the question in chat rather than through the `question` step. Turn 2 ran in a separate `claude -p` process with `--resume`, which restored the chat history but did not restore the in-memory `ariq_explore` session from turn 1. Turn 2 used host web tools only and never called `ariq_*` or `finish`, so `ariq_explore` disclosures were not produced (whether the missing in-memory session affected turn 2's tool choice was not established).
  - `doctor --host-cli` still reported `pending_approval` (exit `2`) with that setting in place, although `claude -p` connected.
- **Lazy plugin MCP schema materialization in `agy 1.6.3`:** Right after `session/new` (within 5s), the isolated plugin `mcp/ariq_ariq/` directory had not yet been lazily written to disk; after the first explicit `/ariq` turn it contained all 7 `ariq_*.json` schemas (observed on `alpha.3`).
- **Pending verification:** The interactive approval prompt, interactive chats, and re-running live Claude Code checks on `alpha.5` (previous `claude -p` runs were on `4d5b42a`), live model conversations on Codex CLI, re-running live ACP on `alpha.5`, and Windows live chats and permission edge cases remain tracked in [Issue #10](https://github.com/handsomepidian9527/ariq/issues/10) ([10-mcp-host-compatibility-matrix.md](./community/issue-drafts/10-mcp-host-compatibility-matrix.md)).
