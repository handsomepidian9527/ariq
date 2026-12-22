# Prior-Art Comparison (Same-Requirement Evaluation)

Before building ARIQ (originally prototyped as ARIQ), we evaluated three MIT-licensed open-source repositories against the exact same MVP requirements. All commit SHAs and licenses were verified directly via the GitHub API on 2026-12-21.

## Evaluated Repositories

| Repository | Pinned Commit SHA | License | Runtime / Stack | Primary Purpose |
|---|---|---|---|---|
| [`iDiagoValeta/mouseketool`](https://github.com/iDiagoValeta/mouseketool/tree/1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d) | `1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d` | MIT | TypeScript / Node ≥24 / MCP stdio | Pre-build GitHub repository discovery & inspection (`search_repositories`, `inspect_repository`, `read_repository_file`) |
| [`ghspain/github-build-or-reuse`](https://github.com/ghspain/github-build-or-reuse/tree/5cae7fc94f87dd015be0427a5f5c3f7456ad26d5) | `5cae7fc94f87dd015be0427a5f5c3f7456ad26d5` | MIT | Portable Agent Skill + multi-host plugin manifests | Decision gate skill (`USE / CONTRIBUTE / FORK / BUILD`) |
| [`mnemox-ai/idea-reality-mcp`](https://github.com/mnemox-ai/idea-reality-mcp/tree/83281b4cf7b66da8e80ad6e2527a5f5c3f7456ad26d5) | `83281b4cf7b66da8e80ad6e2527a5f5c3f7456ad26d5` | MIT | Python / FastMCP | Multi-source pre-build reality check with 0–100 score |

## Requirement-by-Requirement Matrix

| ARIQ Requirement | `mouseketool` | `github-build-or-reuse` | `idea-reality-mcp` | ARIQ Decision |
|---|---|---|---|---|
| TypeScript / stdio MCP server | ✅ Hexagonal TS + `esbuild` bundle | ❌ Skill-only (no MCP server) | ❌ Python / FastMCP | **Adapt** `mouseketool` architecture |
| Works without mandatory API key/token | ❌ Requires token (`TokenMissingError`) | N/A | Partial (optional keys) | **Build new** unauthenticated REST fallback |
| Pinned commit SHA + line-numbered permalinks | ❌ Reads default branch HEAD, no line numbers | Guidance only | ❌ Metadata only | **Build new** (`resolveCommitSha`, `formatLineNumberedSlice`, `buildPermalink`) |
| Separate tree listing & code search tools | ❌ Top-level tree only inside `inspect_repository` | Guidance only | ❌ No | **Build new** (`ariq_list_tree`, `ariq_search_code` with honest degradation) |
| External CI status scoped to SHA | ❌ Activity counts only | Guidance only | ❌ No | **Build new** (`ciRuns` with explicit `headSha` scope) |
| Depth presets + session budgets + gaps | ❌ Fixed limits | Guidance only | Partial (`quick`/`deep`) | **Build new** (`quick`/`standard`/`deep` + `BudgetTracker`) |
| Outbound query privacy filter & SSRF guard | Partial (`parseRepoName`, token redaction) | Policy text only | ❌ No | **Adapt** `parseRepoName` + **build new** `privacy.ts` & SSRF allowlist |
| Untrusted README boundary + injection detection | ❌ Raw README string | Policy text only | ❌ No | **Build new** (`untrusted.ts`) |
| Manual-only invocation across 3 hosts | Implicit skill | `allow_implicit_invocation: true` | Implicit | **Adapt** manifest layout, **enforce** `disable-model-invocation: true` & `allow_implicit_invocation: false` |
| Bilingual / multi-term query ideas | Prompt-driven | Prompt-driven | Deterministic dictionary | **Concept reference only** (host LLM handles reasoning) |
| Zero persistent disk writes by default | Optional JSONL run log (`noop` default) | No | Optional history/API | **Zero disk writes** (in-memory session budgets only) |
| No opaque star-only or 0–100 score cutoff | ✅ Multi-query rank, no star cutoff | ✅ Explicitly warns against star-only | ❌ 0–100 score | **Adapt** `mouseketool` ranking |

## Final Reuse Verdict

- **`iDiagoValeta/mouseketool` (MIT):** **PARTIAL REUSE** (architectural patterns, `parseRepoName`, `mergeResults`, `assessHealth`, `Concurrency`, token fallback ordering, `esbuild` single-file bundling). Preserved notice in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).
- **`ghspain/github-build-or-reuse` (MIT):** **PARTIAL REUSE** (multi-host plugin manifest conventions, `USE/CONTRIBUTE/FORK/BUILD` decision gates, license triage framing). Changed trigger policy to strict manual-only.
- **`mnemox-ai/idea-reality-mcp` (MIT):** **Concept reference only** (no code copied).
