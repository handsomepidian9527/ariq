# Scoped private candidate: install and diagnose without guessing
**Private candidate only**: this CLI is not in the public v0.2.0-alpha.2 release. Run commands from the candidate checkout after applying INSTALLATION_FIX.patch; never publish this research branch. No privileged install, per-model credential, or generic background discovery is needed. Normal ARIQ use remains manual and read-only. Installation is a separate, explicitly authorized write action.

## First use: try a new disposable project
Run Node ≥20.19 or ≥22.12 / 24, npm and (only for Codex configuration) Python ≥3.11 with its standard TOML parser. After `npm ci && npm run build`, in this checkout:

    project="$(mktemp -d)"
    node scripts/cli.mjs install --host codex --scope project --target "$project"
    node scripts/cli.mjs doctor --host codex --scope project --target "$project"
    node scripts/cli.mjs uninstall --host codex --scope project --target "$project"

Use a real project **only if you intend to write its files**. The packaged bin spells these actions `ariq install|update|uninstall|doctor`; with no arguments, `ariq` is still the stdio server for existing callers. Explicit host and scope are obligatory. Missing Python, invalid TOML, an unowned skill/server or changed managed files stop installation; there is no automatic fallback to global scope, permission changes or force overwrite. Do not mix the legacy installer and this scoped manager on the same skill. Remove a clean old install using its own owner-aware uninstaller, or review/preserve user-managed items before selecting a fresh scope.

## Five things that need separate evidence
1. **Skill installed:** doctor checks installed files and ownership hashes. An unmanaged/legacy skill can be present without matching the package.
2. **MCP registered:** a matching declaration in the chosen scope is not the same as effective host discovery. Default doctor says `declared_not_host_verified` / `local_ready_host_unverified`. Optional Codex-only: `ariq doctor --host codex --scope project --target "$project" --host-cli /absolute/trusted/path/to/codex` inspects only `codex mcp get ariq --json` from that project, never enables trust or invokes a model. Pass an **owner-trusted CLI** path; do not point at an executable supplied by an untrusted project. CLI and host approval/trust remain under user control. Project configs may be inactive until trusted. Only verified effective matching output earns `verified_effective_host_view`.
3. **Server reachable:** actual initialize response from the installed known ARIQ runtime copy, not a foreign command read from config.
4. **Tools available:** actual tools/list and one real, offline ariq_explore plan call in that same stdio session. Seven baseline tools must be present; opt-in extra tools need their own tests. Local probe uses its own sanitized anonymous environment and does not verify actual host tool filtering.
5. **Host conversation verified:** always `not_tested` here. Review the host UI/tool list, explicitly invoke the skill and confirm the call, then run a separate ordinary prompt and confirm no call. That last pair needs real authorized sessions. A healthy local result does not imply model-level verification.

Default doctor does not call a host CLI, search, edit configuration, or read chat history. JSON `localChecksOK` covers the local stages; default exit 0 = verified local installation only, **not host-ready**. With `--host-cli`, 0 additionally requires matching effective host config. Exit 2 = checked partial/not ready, 1 = cannot inspect safely or action refused.

|Host|Scope manager writes|Deliberately not automatic|
|---|---|---|
|Codex project|Project .agents/skills/ariq, project .codex/config.toml, project .ariq-local/codex runtime+receipt|Never edits user config/trust; explicit CLI check can reveal inactive project|
|Codex user|Only when explicitly selected: HOME/.agents/skills/ariq, HOME/.codex/config.toml, HOME/.ariq-local/codex. Current documented user skill path; differs from old installer.|Non-default CODEX_HOME rejected; no implicit promotion from project|
|Claude Code project|Project .claude/skills/ariq, **new or wholly owned** .mcp.json, local runtime+receipt|No takeover of pre-existing .mcp.json; configure manually if occupied. No live Claude confirmation. Claude project registration still requires host approval.|
|Antigravity, Claude user, other MCP hosts|Not managed by this new command|AGY self-contained plugin bundle / host's explicit add; other hosts choose stdio with installed Node, absolute trusted bundle, ARIQ_ANONYMOUS=1; legacy script has a Skill-only path. Do not copy a global command into a project silently.|

Codex activate with `$ariq`, Claude Code with `/ariq`; Antigravity consult its installed plugin commands. A plain mention is not authorization to explore. Official references: [Codex Skills locations](https://learn.chatgpt.com/docs/build-skills), [Codex MCP configuration](https://developers.openai.com/codex/mcp/), [Claude Code MCP scopes and approval](https://code.claude.com/docs/en/mcp), [Antigravity MCP](https://antigravity.google/docs/mcp/).

## Upgrade, rollback and limits
Use the reviewed new candidate package, then run `ariq update` with the same host and scope. It refuses missing/unowned installation or modified skills, runtime, or owned config. Existing unrelated Codex TOML stays byte-for-byte; an unmodified owned block can be removed even if unrelated sections were added. Claude existing (or subsequently edited) config is preserved and manual reconciliation required. A private runtime copy gives config a stable target even if the build checkout moves; the Node executable path must remain valid.

The manager handles failed writes or failed post-install verification using per-file preimages in memory: restore only a matching postimage, report conflicts, never overwrite concurrent edits. Uninstall removes only unchanged owned files/entry. It removes only directories recorded as newly created and still empty. Pre-existing, shared and nonempty directories are preserved; shared multi-host parents may remain. Preserves ordinary mode bits; refuses read-only, hardlinked or other-owner target files. POSIX ACLs, extended attributes, Windows permissions and network-mounted filesystems were not qualified; use manual setup for managed configs that depend on them. Uses exclusive cooperative lock, checks regular files and managed ancestry, and atomic sibling renames. **Not crash-atomic** across multiple files, not a secure sandbox against concurrent local filesystem attackers. Keep a normal backup; process/power loss may leave a lock/partial install. Inspect and reconcile manually before removing a stale lock. No automatic repair, lock-breaking, permission escalation or release publication. Rollback tests inject validation failure in isolated fixtures; they are not OS crash-recovery evidence.
