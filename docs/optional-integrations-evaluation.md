# Optional Integrations Evaluation (No Mandatory Dependencies)

> Status: **Evaluation only** (v0.1.1 adds zero mandatory external dependencies). Every repository referenced below was inspected read-only at a pinned commit SHA via ARIQ (formerly ARIQ) on 2026-12-21.

## Evaluated Candidates

| Project | Pinned Commit SHA | License | Auth / Runtime | Disk Writes / Egress | Overlap with ARIQ |
|---|---|---|---|---|---|
| [`bgauryy/octocode`](https://github.com/bgauryy/octocode/tree/684c17db9cf8479e36c4b26095fb8b74ac34ac1e) | `684c17db9cf8479e36c4b26095fb8b74ac34ac1e` | MIT | Node ≥24.15; anonymous GitHub works, optional OAuth/token | Local graph snapshots + `.octocode/tmp/` in some skills; optional `securityCheck` (OSV) and `clasify` (`typesafe.ai`) | Heavy local+remote code forensics, LSP/AST, PR review, npm/PyPI, OSV |
| [`github/github-mcp-server`](https://github.com/github/github-mcp-server/tree/df181e566bda578db905b26aeac2d43dd87a5061) | `df181e566bda578db905b26aeac2d43dd87a5061` | MIT | Go binary / Docker / remote OAuth; supports `--read-only` | Official GitHub API only | Complete GitHub platform ops (issues, PRs, Actions, code search) |
| [`papethepope/mcp-wheelcheck`](https://github.com/papethepope/mcp-wheelcheck/tree/0347b5387aa1861707b2e3b04aba9a4d95ab2c0d) | `0347b5387aa1861707b2e3b04aba9a4d95ab2c0d` | MIT | TypeScript / Node ≥20; no mandatory API key | Queries npm, crates.io, PyPI, GitHub | Multi-registry package-level reuse lookup |
| [`smartulf123/check-before-you-build`](https://github.com/smartulf123/check-before-you-build/tree/d3ac8e11c285ec24f323935977affcaaed356702) | `d3ac8e11c285ec24f323935977affcaaed356702` | MIT | Zero-dep `.mjs` scripts + Claude plugin | Queries GitHub, npm, PyPI, HN, `skills.sh`, Smithery, MCP Registry + local cache | Curated catalog + `evidence.json` + `fun/me/launch` purpose framing |

## Detailed Assessment: `bgauryy/octocode`

### What Octocode Excels At (Reasons to Recommend as an Optional Companion)
- **Local + remote code forensics:** Caller tracing, AST/LSP integration, PR diff analysis, and stitched dependency graphs go far beyond ARIQ's read-only public GitHub scope.
- **Stronger network/security primitives:** Socket-level DNS-rebinding protection (`skills/common/scripts/lib/net-guard.mjs`), `preview: true` outbound egress inspection, line-preserving secret redaction, and optional OSV advisory checks.
- **Mature multi-host packaging:** Single `npx -y octocode-mcp` serving both MCP and CLI, with `install --ide`, `auth login`, and modular `SKILL.md` packs.

### Why ARIQ Should NOT Make Octocode a Mandatory Dependency
1. **Runtime requirement jump:** Octocode requires **Node ≥24.15**, whereas ARIQ targets **Node ≥20** for broad portability.
2. **Default zero-write & minimal-egress contract:** Some Octocode workflows (e.g., `octocode-brainstorming`, graph snapshots) write under `.octocode/tmp/` or configured snapshot dirs, and optional `clasify` calls external inference endpoints (`api.typesafe.ai`) unless disabled. ARIQ's core promise is **zero disk writes by default, single outbound host (`api.github.com`), and zero extra cloud services**.
3. **Triggering & cognitive weight:** ARIQ intentionally provides a tiny, strictly manual-only 6-tool surface for pre-build discovery and cross-session `# ARIQ Research Handoff` packaging. Bundling Octocode's full toolset increases schema token overhead and maintenance coupling.
4. **Independent failure modes:** Keeping ARIQ standalone ensures users can audit a single ~815 KB MIT bundle with no cascading upstream breaking changes.

## Recommended Optional Integration Strategy (v0.2+)

1. **Coexistence (available today, zero code change):** Users who already have `octocode` or `github-mcp-server` (`--read-only`) enabled alongside ARIQ can tell ARIQ during `/ariq trace` or `/ariq discover` to leverage host-available tools for deep caller tracing or OSV checks, while ARIQ enforces the manual-only research gate, untrusted boundary, and copyable `# ARIQ Research Handoff`.
2. **Selective concept/pattern borrowing (preferred over runtime coupling):**
   - Already borrowed conceptually in v0.1.1: line-preserving secret redaction & disproof-oriented evidence rules.
   - Candidate for v0.2 (small pure-TS additions, zero new deps):
     - Optional npm / PyPI / crates.io public lookup adapter (inspired by `mcp-wheelcheck`, MIT).
     - Optional GraphQL fast-path when a GitHub token is present (inspired by `mouseketool`, MIT).
     - Optional `purpose: "fun" | "me" | "launch"` field in `ariq_build_handoff` (inspired by `check-before-you-build`, MIT).
     - Automated `evals/` trigger + quality regression harness (inspired by `mouseketool` and `check-before-you-build`, MIT).
3. **Verdict:** **Do NOT add Octocode (or any other tool) as a required dependency.** Document it honestly in `README.md` as the stronger optional companion for deep code forensics, LSP graphs, and OSV security audits.
