# ARIQ

**Adaptive Research, Inquiry & Questioning**

*Discover what you didn't know to ask.*

ARIQ is a manually invoked, read-only research companion for developers and AI agents.
It helps you discover what already exists, what you might have overlooked, and what is actually worth building — formerly developed under the working name **Needle**.

[繁體中文](./README.zh-TW.md) · [Quick Start](#quick-start) · [Compatibility](#compatibility-matrix) · [Migrating from Needle](#migrating-from-needle) · [Vision](#vision--why-we-built-this) · [Limitations](#current-limitations) · [Changelog](./CHANGELOG.md) · [Release Notes](./docs/RELEASE_NOTES_v0.2.0-alpha.5.md)

> **Status:** `v0.2.0-alpha.5` (Public Alpha) · MIT License · Node.js `>=20` runtime · Read-only & zero mandatory API keys · Single primary skill (`ariq`)

```text
You:    /ariq quick I want to improve form state handling, not sure which approach fits
ARIQ:   [1] Runs initial public search first (no boilerplate interview)
        [2] Surfaces 2–4 distinct approaches with sourced receipts (lead vs inspected)
        [3] Asks ONE question only if your answer changes the next search (or lets you skip)
        [4] Discloses gaps plainly: unperformed follow-up, query drift, duplicate/stale hits
        [5] Leaves the final decision to you — read-only, zero installs, zero disk writes
```

---

## Why ARIQ Exists

When you ask an AI coding assistant directly, it tends to:
- Answer from training memory and familiar, high-star tools.
- Skip inspecting actual files, commit SHAs, licenses, or maintenance signals.
- Jump straight to writing code before checking whether a capability, workflow, or small open-source library already solves the problem.

| | Asking an AI directly | Using ARIQ (`/ariq`) |
|---|---|---|
| Trigger | Immediate answer on every prompt | **Manual-only** (`/ariq` or `$ariq`) |
| Starting point | Often guesses or asks vague questions | **Searches first**, then asks at most 1 branching question per turn |
| Evidence | Mixed memory and unverified claims | Pinned GitHub SHAs, `#Lstart-Lend` permalinks, `lead` vs `inspected` receipts |
| Low-star repos | Often overshadowed by popular libraries | **No star cutoff**; round-robin query merging |
| Missing / failed lookups | Easily phrased as "nothing exists" | Separates `empty`, `partial`, `rate_limited`, `failed`, `privacy_rejected`, `budget_capped` |
| Unfinished follow-ups | Quietly glossed over | Explicitly disclosed (`incomplete`, `leads_only`, `queryDeviations`, `noGainSearches`) |

**When NOT to use ARIQ:** Skip ARIQ for known syntax lookups, ordinary coding questions, casual brainstorming, or facts your assistant can already answer directly.

---

## Single Primary Skill, Modular Capabilities

To keep your skill menu clean, ARIQ installs **one primary skill** (`ariq`) with internal modular references loaded only when needed:

| Command | Mode Reference | Purpose |
|---|---|---|
| `/ariq [topic]` | Built-in Exploration | Research-first adaptive exploration with at most 1 branching question per turn |
| `/ariq search [gap]` | `mode-search.md` | Direct gap search without boilerplate interviewing |
| `/ariq discover [goal]` | `mode-discover.md` | Decompose a goal into capabilities, workflows, assets, and QA checks |
| `/ariq trace [repo] [feature]` | `mode-trace.md` | Pinned-SHA trace: entrypoint → data flow → storage → deps → tests → license |
| `/ariq compare [domain]` | `mode-compare.md` | Explicit-only commercial vs reusable open-source comparison (`competitors` alias supported) |
| `/ariq compose` | `mode-compose.md` | Synthesize evidence into `USE` / `CONTRIBUTE` / `FORK` / `PARTIAL REUSE` / `BUILD` |

Depth modifiers work across all modes (with or without `--`): `quick`, `standard` (default), `deep`.

---

## Quick Start

### New to MCP? Skill vs. MCP Server

If you have never used MCP before, ARIQ has **two small local pieces** — you do not need any cloud account or paid API key:

- **Skill (`skills/ariq/`)** — A set of Markdown instructions that teaches your AI assistant *when and how* to run ARIQ. It stays dormant until you manually invoke it (`/ariq` in Antigravity or Claude Code, `$ariq` in Codex CLI).
- **MCP Server (`dist/server.mjs`)** — A local, read-only Node.js helper process started over standard input/output (stdio). It provides the **7 `ariq_*` tools** (GitHub search, pinned-SHA code reads, handoff checks, and the in-memory `ariq_explore` notebook).

A Skill being installed, an MCP server being registered, the local runtime responding to `doctor`, and a real host chat obeying manual-only invocation are **four separate checks**. See [docs/scoped-installation.md](./docs/scoped-installation.md) for the exact state model.

### 1. Option A — Install from GitHub Release tarball (recommended for quick trial)

Download `ariq-0.2.0-alpha.5.tgz` and `SHA256SUMS.txt` from the [`v0.2.0-alpha.5` GitHub Release](https://github.com/handsomepidian9527/ariq/releases/tag/v0.2.0-alpha.5):

```bash
# Verify SHA-256 checksum (Linux: sha256sum -c SHA256SUMS.txt)
shasum -a 256 -c SHA256SUMS.txt

# Unpack and run directly (includes built dist/server.mjs and dist/config-parsers.mjs)
tar -xzf ariq-0.2.0-alpha.5.tgz
cd package
node scripts/explore.mjs
# (Or install into a Node.js project: npm install ./ariq-0.2.0-alpha.5.tgz)
```

> **Upgrade from `v0.2.0-alpha.4` or earlier:** if your GitHub token can read private repositories, those releases can return their contents. `v0.2.0-alpha.5` reads public repositories only. Until you upgrade, use `ARIQ_ANONYMOUS=1`, or a token that can only read public repositories. If you installed with the scoped manager, run its `update` command from the new package, then restart your AI host.

### 2. Option B — Clone, install, and build from source

**Runtime prerequisites:** Node.js `>=20`. (Development `npm ci` / `npm test` requires Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` for Vitest 4.)
**Optional auth:** Works unauthenticated out of the box. For multi-repo or deep research, see [Optional GitHub Auth](#4-optional-github-auth-recommended-for-multi-repo-or-deep-research) below.

```bash
git clone --branch v0.2.0-alpha.5 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
```

### 3. Try the offline demos (zero host config, zero network, zero API keys)

```bash
npm run demo:explore
```

This runs the **real local stdio MCP server** (`dist/server.mjs` built in Option B, or bundled in Option A) against a synthetic offline inquiry fixture ([examples/explore-demo.json](./examples/explore-demo.json)) and prints JSONL tool calls showing all 7 default `ariq_*` tools, sourced branching, and follow-up tracking. It does **not** call any model, search the internet, or verify remote URLs.

For the GitHub read-receipt offline fixture:

```bash
npm run demo
```

### 4. Optional GitHub Auth (Recommended for Multi-Repo or Deep Research)

ARIQ requires **no login, no paid GitHub plan, and no mandatory API key** — zero-setup anonymous mode works out of the box (well-suited for `quick` shortlists, up to 4 requests/session). However, if you explore multiple repositories, read source files (`standard`: up to 40 requests/session; `deep`: up to 80 requests/session), or need full-text `ariq_search_code`, configuring a GitHub token beforehand significantly reduces mid-research interruptions ([GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)):

| GitHub REST API bucket | Anonymous | Authenticated (free GitHub account) |
|---|---|---|
| **Core REST API** (metadata, trees, files, commits, CI) | **60 requests / hour** (per IP) | **5,000 requests / hour** (~83×) |
| **Repository Search API** (`ariq_search_repos`) | **10 requests / minute** | **30 requests / minute** |
| **Code Search API** (`ariq_search_code`) | Not allowed (falls back to pinned file-path matching) | **10 requests / minute** (full-text search) |

*Note: Authentication raises limits substantially, but **does not eliminate rate limiting** — Search API per-minute caps and GitHub secondary rate limits can still return `rate_limited`.*

- **Recommended token (least privilege):** Create a GitHub **Fine-grained Personal Access Token** scoped to **Public Repositories (read-only)** (no private repository access, no write permissions), and supply it via `ARIQ_GITHUB_TOKEN` or `$XDG_CONFIG_HOME/ariq/token` (`~/.config/ariq/token`).
- **`gh auth login` difference:** `gh auth token` works as a fallback when no explicit token is set, but `gh auth login` typically grants **broader OAuth scopes (often including private `repo` access)** rather than public-only read-only scope. Prefer a public-only Fine-grained PAT for least privilege, or set `ARIQ_NO_GH_TOKEN=1` to disable only the `gh` fallback.
- **Important — remove `ARIQ_ANONYMOUS=1` and restart:** Default install commands and config examples set `ARIQ_ANONYMOUS=1` so first-time trials stay strictly credential-free. Because `ARIQ_ANONYMOUS=1` takes highest precedence and skips all credential discovery, **remove `ARIQ_ANONYMOUS=1`** from your MCP server config (or omit `--env ARIQ_ANONYMOUS=1` when registering manually), then **restart the MCP server or AI host** — the running server caches its resolved GitHub source for the process lifetime. *(If you installed via `scripts/cli.mjs`, manually editing the managed MCP entry causes `update` and `uninstall` to refuse to proceed — Codex detects a config block hash mismatch and JSON hosts reject entries failing `sameEntry`. Restore or reconcile the managed entry before running those commands.)*
- **Credential resolution order** (`src/infrastructure/github/token.ts`): `ARIQ_ANONYMOUS=1` (forces anonymous; skips all lookup including file reads) → `ARIQ_GITHUB_TOKEN` → `$XDG_CONFIG_HOME/ariq/token` (or `$HOME/.config/ariq/token`) → `GITHUB_TOKEN` → `gh auth token` (skipped when `ARIQ_NO_GH_TOKEN=1`) → unauthenticated public REST mode.
- **How `v0.2.0-alpha.5` uses your token (anonymous-first reads + fallback):** With a token enabled, ARIQ uses it for searches (`ariq_search_repos` with `is:public`, and full-text `ariq_search_code`), while **requesting repository contents anonymously first** so GitHub itself enforces public-only visibility. Only after GitHub's anonymous hourly quota (60/hr per IP) runs out does ARIQ fall back to your token until reset — verifying public visibility before releasing content (within a single tool call, an earlier confirmation may be reused before the read, and repository metadata lookups check the returned visibility flags directly; extra visibility checks count against the session budget, and the token is never used to bypass secondary rate limits; see [SECURITY.md](./SECURITY.md#public-repositories-only)).

---

## Installation by Host

### Unified Scoped Manager (Recommended)

The scoped manager (`node scripts/cli.mjs ...`, or `ariq ...` when installed as a package bin) installs a private runtime copy, the single `ariq` skill, and the host MCP config together, verifies the stdio handshake with `doctor`, supports atomic rollback on handled failures, and requires **no Python**.

```bash
# Antigravity (user scope — lossless surgical merge of mcpServers.ariq in ~/.gemini/config/mcp_config.json)
node scripts/cli.mjs install --host antigravity --scope user
node scripts/cli.mjs doctor  --host antigravity --scope user --host-cli "$(command -v agy)"
node scripts/cli.mjs update  --host antigravity --scope user
node scripts/cli.mjs uninstall --host antigravity --scope user

# Codex CLI (project or user scope — bundled smol-toml validation, zero Python required)
node scripts/cli.mjs install --host codex --scope project --target /path/to/your-project
node scripts/cli.mjs doctor  --host codex --scope project --target /path/to/your-project

# Claude Code (project scope — lossless merge of mcpServers.ariq in .mcp.json)
node scripts/cli.mjs install --host claude --scope project --target /path/to/your-project
node scripts/cli.mjs doctor  --host claude --scope project --target /path/to/your-project
# Then run `claude` in that project once and approve the "ariq" MCP server when asked.
node scripts/cli.mjs doctor  --host claude --scope project --target /path/to/your-project --host-cli "$(command -v claude)"
```

> With no arguments, `ariq` / `node scripts/cli.mjs` still starts the stdio MCP server. Existing configs, modified files, symlinks, and unmanaged entries named `ariq` are **never** overwritten. For details and exact trigger names (`/ariq` vs `$ariq`), see [docs/scoped-installation.md](./docs/scoped-installation.md).

### Manual / Legacy Host Setup

#### Antigravity

```bash
# Install the single manual-only `ariq` skill into your target project (.agents/skills/ariq/)
npm run install:agy -- --target /path/to/your-project
# (Or omit -- --target ... to install into the current directory)

# Register the read-only MCP server in credential-free mode
# (Uses "$(command -v node)" so GUI/daemon hosts resolve your Node 20+ binary)
agy mcp add --env ARIQ_ANONYMOUS=1 ariq "$(command -v node)" "$(pwd)/dist/server.mjs"
```

*(Alternatively, validate and load the self-contained plugin bundle: `agy plugin validate integrations/antigravity/ariq --strict`.)*

#### Claude Code

```bash
# Installs .claude/skills/ariq/ AND writes the "ariq" MCP entry in .mcp.json
npm run install:claude -- --target /path/to/your-project
# (Or omit -- --target ... to install into the current directory)
```

For skills-only mode (no MCP config changes):

```bash
node scripts/install.mjs --host claude --scope project --target /path/to/your-project --manual-only
```

#### Codex CLI

```bash
# Install the single manual-only `ariq` skill into your target project (.agents/skills/ariq/)
npm run install:codex -- --target /path/to/your-project
# (Or omit -- --target ... to install into the current directory)

# Register the read-only MCP server in credential-free mode
codex mcp add ariq --env ARIQ_ANONYMOUS=1 -- "$(command -v node)" "$(pwd)/dist/server.mjs"
```

*(Or copy [configs/codex-config.toml.example](./configs/codex-config.toml.example) into `.codex/config.toml` or `~/.codex/config.toml`.)*

#### Uninstall (Legacy Installer)

```bash
npm run uninstall:agy -- --target /path/to/your-project
npm run uninstall:claude -- --target /path/to/your-project
npm run uninstall:codex -- --target /path/to/your-project
```

The legacy installer tracks exact SHA-256 ownership in `.ariq-managed.json` and `.ariq-install.json`. It removes **only** unmodified ARIQ-owned files and empty ARIQ-created `.mcp.json` files; shared empty host parent directories (such as `.agents/skills` or `.claude/skills`) are intentionally kept. Symbolic links, unmanaged directories (including any unrelated tool named `ariq`), and customized MCP entries are **never** overwritten or deleted — even with `--force`. Do not mix the legacy installer and `scripts/cli.mjs` on the same skill directory.

---

## Migrating from Needle

If you previously installed ARIQ under its former name **Needle**:

- **Default install is non-destructive:** Running `install:agy`, `install:claude`, or `install:codex` installs `ariq` without modifying existing `needle*` skill directories, `.needle-install.json`, or `"needle"` MCP entries. If legacy Needle files are detected, the installer prints a notice and preview command.
- **Preview safe migration first:**
  ```bash
  node scripts/install.mjs --host claude --scope project --target /path/to/your-project --migrate-needle --dry-run
  ```
- **Run safe migration:**
  ```bash
  node scripts/install.mjs --host claude --scope project --target /path/to/your-project --migrate-needle
  ```
  `--migrate-needle` removes **only**:
  - Unmodified Needle-owned skill directories (`.needle-managed.json` with `managedBy: "needle-mcp"`, or exact SHA-256 match against unmodified Needle `v0.1.0` / `v0.1.1` / `v0.1.4` / `v0.2.0-alpha.1` manifests).
  - Verified Needle-owned Claude `"needle"` MCP entries (matching `.needle-install.json` receipt or unmodified default shape alongside clean legacy skills).
  - Symlinks, unmanaged directories, and customized/unrelated `"needle"` MCP entries are **always preserved** with warnings.
  - For Antigravity and Codex, remove the old MCP entry manually when ready: `agy mcp remove needle` / `codex mcp remove needle`.

Note: When `ARIQ_ANONYMOUS=1` is not set, ARIQ resolves optional credentials in order: `ARIQ_GITHUB_TOKEN` → `$XDG_CONFIG_HOME/ariq/token` (`~/.config/ariq/token`) → `GITHUB_TOKEN` → `gh auth token` (unless `ARIQ_NO_GH_TOKEN=1`), and never silently reads legacy `NEEDLE_GITHUB_TOKEN` or `~/.config/needle/token`.

---

## Compatibility Matrix

Host versions used for each check are in [docs/platform-compatibility.md](./docs/platform-compatibility.md).

| Capability | Antigravity | Codex CLI | Claude Code |
|---|---|---|---|
| **Manifest / plugin validation** | **Verified on `alpha.5`** (`agy plugin validate --strict`: `findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`) | Partial (`.codex-plugin/plugin.json` prepared) | Partial (`.claude-plugin/plugin.json` prepared) |
| **Scoped lifecycle & migration** | **Verified on `alpha.5`** (user-scope tarball lifecycle, `alpha.4` → `alpha.5` upgrade) | **Tarball lifecycle and `alpha.4` → `alpha.5` upgrade verified on `alpha.5`** (without Codex CLI); CLI registry verified on `alpha.3` (not re-run since) | **Verified on `alpha.5`** (`.mcp.json` merge, `alpha.4` → `alpha.5` upgrade, uninstall, `doctor --host-cli` pending); detached uninstall and rejected/preflight states verified on `alpha.4` |
| **MCP tool discovery (`7` default `ariq_*` tools)** | Live ACP verified on `alpha.3` (**not re-run since**) | Not yet verified | Partial (live `claude -p` sessions on `4d5b42a`: `connected` + 7 tools, **not re-run on `alpha.5`**; **interactive approval prompt not yet verified**) |
| **Casual-chat non-trigger** | Live ACP verified on `alpha.3` (**not re-run since**) | Not yet verified | Verified on `4d5b42a` with `claude -p` (**not re-run on `alpha.5`**) |
| **Direct `/ariq search quick`** | Live ACP verified on `alpha.3` (**not re-run since**) | Not yet verified | Verified on `4d5b42a` with `claude -p` (**not re-run on `alpha.5`**) |
| **Multi-turn `/ariq` exploration** | Live ACP verified on `alpha.2` (`agy 1.6.2`, **not re-run since**) | Not yet verified | Partial on `4d5b42a` (`claude -p` + `--resume` across separate processes: `--resume` restored chat history without the in-memory `ariq_explore` session; follow-up turn made no `ariq_*` calls; **not re-run on `alpha.5`**) |
| **Abnormal disclosures (`ariq_explore`)** | Verified via stdio JSON-RPC | Not yet verified | Not yet verified |

See [docs/platform-compatibility.md](./docs/platform-compatibility.md) and [docs/mcp-compatibility.md](./docs/mcp-compatibility.md) for exact versioned evidence and proxy details.

---

## Seven Default Read-Only MCP Tools (`dist/server.mjs`)

1. `ariq_search_repos` — Multi-query GitHub search with privacy filter, no star cutoff, round-robin ranking, and per-query status (`ok`, `partial`, `empty`, `rate_limited`, `failed`, `privacy_rejected`, `budget_capped`).
2. `ariq_inspect_repo` — Pinned commit SHA, SPDX + license file excerpt (when `missing` / `NOASSERTION`), top-level tree, 90-day activity, SHA-scoped CI runs, default `readmeMode="none"`.
3. `ariq_list_tree` — Pinned repository file tree with `pathPrefix` filter and truncation reporting.
4. `ariq_read_file` — Bounded line-numbered slice with secret redaction, untrusted boundary, permalink (`#Lstart-Lend`), and compact `outputMode="receipt"` (auto-falls back to `full` on any anomaly or gap).
5. `ariq_search_code` — Code search within one repo (auth: live default-branch discovery hints; unauth: pinned path fallback).
6. `ariq_build_handoff` — Evidence-discipline validator and optional `# ARIQ Research Handoff` formatter (supports `validateOnly: true`, no disk writes).
7. `ariq_explore` — Enabled by default (opt out with `ARIQ_DISABLE_EXPLORE=1`). Ephemeral in-memory inquiry notebook for host public searches: tracks plans, `lead` vs `inspected` receipts, optional 1-question branching, and **honest disclosures** (unperformed follow-up, query deviation, duplicate/no-gain vs executed query, lead-only/empty outcome).

*(Three legacy experimental tools remain strictly opt-in behind `ARIQ_EXPERIMENT_DISCOVERY=1`, `ARIQ_EXPERIMENT_COVERAGE=1`, and `ARIQ_EXPERIMENT_DECISION=1`.)*

### Depth Presets & Cost Control

| Preset | Candidates | Deep Inspects | Files Read | Bytes Read | Max Requests | Max Duration | `perQuery` default / max |
|---|---:|---:|---:|---:|---:|---:|---|
| `quick` | 8 | 0 | 0 | 0 | 4 | 15s | 5 / 8 |
| `standard` (default) | 15 | 5 | 20 | 256 KB | 40 | 45s | 10 / 20 |
| `deep` | 25 | 8 | 40 | 512 KB | 80 | 90s | 10 / 20 |

---

## Privacy, Security & Token Cost

- **Manual-only by policy:** The `ariq` skill carries `disable-model-invocation: true` (Claude Code), `allow_implicit_invocation: false` (Codex), and manual-only rules (Antigravity). This is host policy, not authentication — never expose the stdio server over a shared network.
- **Read-only & ephemeral:** Never clones, installs, executes, forks, or writes persistent history/caches. `ariq_explore` keeps up to 24 in-memory sessions with 30-minute idle expiry.
- **Public repositories only:** Private and internal repositories are never returned, even when your token can read them; if GitHub does not confirm that a repository is public, ARIQ refuses it. Repository contents are read without a token first. If you set one, and not `ARIQ_ANONYMOUS=1`, it is used for searches, and for contents once GitHub's anonymous quota runs out. The extra visibility checks count against the session budget. This applies from `v0.2.0-alpha.5` on; earlier releases do not have it. Details and limits: [SECURITY.md](./SECURITY.md#public-repositories-only).
- **Privacy filter & SSRF allowlist:** Blocks local paths, emails, private IPs/localhost, secret token patterns, and long transcripts; outbound HTTP is strictly restricted to `https://api.github.com`.
- **Untrusted external data:** READMEs and code slices are wrapped in `<<<UNTRUSTED_EXTERNAL_DATA ...>>>` delimiters with injection-pattern detection and line-preserving secret redaction.
- **Token cost honesty:** `quick` mode, `readmeMode="none"`, `outputMode="receipt"`, and concise MCP tool descriptions reduce avoidable wire/context overhead, **but ARIQ has NOT proven overall end-to-end token savings compared to native AI hosts.** Measure actual billed tokens on your own host and tasks.

---

## Current Limitations

- **Built-in retrieval is GitHub REST only:** Non-GitHub sources (docs, papers, forums, packages, desktop tools) rely on your host's web search.
- **No semantic evaluation:** `ariq_explore` uses lexical normalization only — it cannot judge semantic equivalence, relevance, or user novelty (`semanticAssessment: "unknown_not_evaluated_by_tool"`).
- **Host-reported receipts:** `ariq_explore` never fetches URLs itself; it records what the host claims it observed and inspected. On builds with [optional requirement tracking](./skills/ariq/references/evidence-rules.md#tracking-requirements), only checks the host names are tracked. Evidence for saved vertices, for example, leaves offline drawing open.
- **URL conservatism:** `ariq_explore` rejects URLs containing query strings, encoded delimiters, or secret-like fragments. Keep necessary query-bearing links in the host's own notes.
- **No automatic cross-host guarantees:** Manual-only enforcement depends on the host respecting skill frontmatter and rules.
- **GitHub Release / source-only during Public Alpha (npm deferred):** Install from the `v0.2.0-alpha.5` GitHub Release tarball or from source (`git clone` + `npm ci && npm run check`). Both `ariq` (preferred) and `ariq-mcp` (fallback) were checked as available (`E404`) on npmjs.org as of 2026-12-23, and npm publishing is intentionally deferred until after Public Alpha review.
- **Unverified hosts & platforms:** Claude Code interactive approval prompt, interactive chats, and `alpha.5` live re-runs (non-interactive `claude -p` was tested on `4d5b42a` only), Codex CLI live model chats, and Windows permission edge cases have **not** yet been verified on `v0.2.0-alpha.5`. On Windows, [isolated Codex and Antigravity CLI checks](docs/platform-compatibility.md#windows-run) passed with spaces and non-ASCII paths. Antigravity live ACP was verified on `v0.2.0-alpha.3` and has not been re-run since.
- **No proven advantage or token savings:** ARIQ does **not** claim to save total billed tokens or improve overall answer quality compared to native AI assistants.

---

## Troubleshooting

| Symptom / Error | Cause | How to Fix |
|---|---|---|
| `Built runtime dist/server.mjs not found` | Running from a source clone before building | Run `npm ci && npm run build` (or `npm run check`) first. |
| `npm ci` / `vitest` fails on older Node | Vitest 4 requires Node `^20.19.0 \|\| ^22.12.0 \|\| >=24.0.0` | Upgrade Node (runtime `dist/server.mjs` only needs Node `>=20`). |
| `Existing ... is not ours: preserved` | An unmanaged skill, config, or unrelated `ariq` entry already exists | Inspect it manually or remove the old install with its own uninstaller; ARIQ never overwrites user files. |
| `Owned files or registration modified/missing` | You edited a managed skill, runtime, or MCP entry | Revert your edit or reconcile/remove manually so your changes are not lost. |
| Codex project `doctor --host-cli` exits `2` | Codex keeps project `.codex/config.toml` inactive until trusted | Mark the project trusted inside Codex CLI itself, or use `--scope user` if you explicitly want user-wide registration. |
| `Antigravity MCP configuration is user-scoped` | Passed `--host antigravity --scope project` | Use `--host antigravity --scope user` explicitly for MCP + skill, or `npm run install:agy` for project-only skills. |
| GitHub `rate_limited` status | Anonymous hourly quota (60/hr per IP), Search API per-minute limit, or GitHub secondary rate limit reached | Wait for reset, or configure a public-only read-only Fine-grained PAT via `ARIQ_GITHUB_TOKEN` or `~/.config/ariq/token`, **remove `ARIQ_ANONYMOUS=1`**, and **restart the MCP server or AI host** before retrying (note: Search and secondary limits can still apply when authenticated). |
| `Repository not available: it was not found, or GitHub did not confirm that it is public` | Misspelled name, a private or internal repository, or visibility information from GitHub that is missing or contradictory | Check the name. ARIQ reads public repositories only, and does not say which case applies. |
| Stale `.ariq-scoped-manager.lock` | Previous install/update crashed or received `SIGKILL` | Check no `ariq` process is running, inspect the target files, then delete the lock file manually. |
| `node scripts/demo.mjs` fails on unpacked `.tgz` | `demo.mjs` imports `@modelcontextprotocol/sdk` (not bundled in `.tgz`) | Run the zero-dependency `node scripts/explore.mjs` instead, or run `npm ci` from a source clone before `npm run demo`. |

---

## Vision — Why We Built This

ARIQ began (under its working name **Needle**) from a familiar frustration: a developer can spend days researching and building a solution, only to stumble across a short social-media video showing an open-source tool that already solved the workflow far better.

Why didn't our AI agent help us find it at the start?

ARIQ is built around three distinct information gaps:
- **Unknown Unknowns** — approaches, tools, or workflows you didn't even know to search for.
- **Known Unknowns** — specific tradeoffs, implementations, or licenses you know you need to verify.
- **Unknown Knowns** — capabilities buried in tools you already recognize by name, or assumptions carried over from stale memory.

### What Works Today vs. Long-Term Vision

| Area | Available Today (`v0.2.0-alpha.5`) | Long-Term Vision (Not Yet Achieved) |
|---|---|---|
| Discovery | Manual GitHub REST search + host-assisted `ariq_explore` receipts | Proactively surfacing technical routes the user never thought to ask about |
| Low-star tools | No star-count cutoff + round-robin query merging | Reliable discovery of genuinely useful, low-visibility open-source tools |
| Interviews | At most 1 evidence-backed branching question per turn + skip/free-text | Adaptive research-and-interview loops driven by real information gain |
| Bias & memory | Distinguishes `confirmed_now` / `past_preference` / `model_inference` in-session | Reducing long-term confirmation bias without turning old guesses into hard filters |
| Token cost | Tighter `quick` preset, `readmeMode="none"`, `outputMode="receipt"`, concise schemas | Proven reductions in redundant research and unnecessary token consumption |
| Model accessibility | Skill-only fallback + simple JSON stdio protocol | Enabling smaller and open-weight models to conduct high-quality research |
| User control | Read-only, manual-only, human makes every adoption decision | Keeping full decision authority with the developer as agents grow more capable |

We do **not** claim ARIQ outperforms native AI models or saves tokens today. We are openly sharing the unsolved problems and inviting contributors to tackle them together — see our [draft community issues](./docs/community/issue-drafts/README.md).

---

## Roadmap — What We're Trying to Solve

Key open research & engineering tracks (tracked in [docs/community/issue-drafts/](./docs/community/issue-drafts/README.md)):
1. Unknown-unknown discovery beyond keyword synonyms
2. Adaptive research interviews that measurably shift retrieval
3. Support for low-resource and open-weight models
4. Search diversification across technical axes
5. Low-star repository discovery with quality signals beyond stars
6. Reproducible end-to-end token efficiency measurement
7. Memory and confirmation-bias guardrails
8. Multi-source read-only research adapters (docs, papers, package registries)
9. Real-world human-centered evaluation harness
10. Live MCP host compatibility matrix across Claude Code, Codex, and Antigravity

### Planned Engineering Backlog (Not Yet Implemented)
- **Deep-mode preflight quota check:** Inspect cached `X-RateLimit-*` headers (and optionally `GET /rate_limit`, which does not count against primary limits but can still hit secondary limits if called excessively ([GitHub Docs](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api))) before `deep` sessions and warn early when remaining quota is below session budget — without blocking anonymous use.
- **Actionable rate-limit prompts:** Clearly distinguish primary hourly exhaustion vs. Search/secondary rate limits, show reset timestamps when available, and point to public-only Fine-grained PAT setup (including removing `ARIQ_ANONYMOUS=1`).
- **Interrupt-safe checkpoint & resume:** Allow continuing a `rate_limited` or `budget_capped` research session without repeating completed lookups while preserving ARIQ's zero-disk-write-by-default guarantee (e.g., via explicit opt-in continuation state or copyable handoff checkpoints).

---

## Contributing, License & Third-Party Notices

- Contributions welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and the [issue templates](./.github/ISSUE_TEMPLATE/).
- Released under the [MIT License](./LICENSE).
- Prior-art attributions and dependency licenses: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- Exact licenses of packages contributing bytes to `dist/server.mjs`: [RUNTIME_NOTICES.txt](./RUNTIME_NOTICES.txt) (regenerate with `npm run notices`).
