# ARIQ v0.2.0 Public Alpha — Pre-Public Checklist

> **HOLD:** Do NOT create the public GitHub repository, push code, create a Release/tag, open issues remotely, or publish to npm until the maintainer explicitly signs off on Section 4 below.

## 1. Name Collision Audit (`2026-12-23`)

- [x] **npm (`npm view`):** `ariq` = `E404` (available, preferred); `ariq-mcp` = `E404` (available, fallback). **npm publish is DEFERRED.**
- [x] **GitHub (`gh repo view` / `gh search repos`):** `handsomepidian9527/ariq` does not exist (available); `gh search repos "ariq mcp"` returned `[]`; general `"ariq"` search returned only academic (`ARIQA` image quality), personal portfolios/assignments, and unrelated small repos.
- [x] **Official MCP Registry (`registry.modelcontextprotocol.io/v0/servers?search=ariq`):** 0 servers named `ariq` (only 1 unrelated author substring match: `JheysonJhordyHuarauyaRiquelme/sprocguard`).
- [x] **MCP & Skill directories (`smithery.ai`, `glama.ai`, `mcp.so`, `pulsemcp.com`, `skills.sh`):** 0 matches found via web search.
- [x] **Commercial software awareness:** `ARIQ` (`getariq.com`) is a commercial marketing-agency analytics dashboard (GA4/Meta Ads/Shopify) — completely distinct category from open-source developer research MCP / Agent Skills. Keep positioning strictly on *Adaptive Research, Inquiry & Questioning* for developers/AI agents.

## 2. Clean Public Repository & Automated Checks

- [x] Fresh standalone repository initialized without inheriting private Needle Git history.
- [x] Commit author set to GitHub noreply email (`handsomepidian9527 <handsomepidian9527@users.noreply.github.com>`).
- [x] Single primary skill consolidated at `skills/ariq/` (8 modular internal references; old 6 `skills/needle*` dirs removed).
- [x] Safe legacy Needle detection & `--migrate-needle` implemented (`0.1.0`, `0.1.1`, `0.1.4`, `0.2.0-alpha.1` SHA-256 manifests).
- [x] Historical attributions & third-party licenses preserved verbatim (`THIRD_PARTY_NOTICES.md`, `LICENSE`).
- [x] `npm ci` (`0` vulnerabilities), `npm run notices` (exact diff match), `npm run check` (`tsc --noEmit` 0 errors, `dist/server.mjs` SHA-256 `aee50eaa2a04aceccd16cecc26a7d8ba26f2475d09143477ad109ad99c88092b`, **27/27 test files, 189/189 tests PASS**), `npm run demo` & `npm run demo:explore` PASS, `npm audit` / `npm audit --omit=dev` (`0` / `0`), `npm pack --dry-run` (**53 files**, `594.6 kB` packed / `3.2 MB` unpacked), `agy plugin validate integrations/antigravity/ariq --strict --json` (`findings: []`, `skills: 1`, `mcpServers: 1`, `rules: 1`).
- [x] Isolated `agy 1.6.2` ACP live verification (7 `ariq_*.json` schemas discovered, casual-chat 0 `ariq_*` calls, `/ariq search quick`, multi-turn `/ariq quick` with pinned-SHA `ealush/vest` `LICENSE` read) + direct stdio JSON-RPC abnormal-disclosure checks (`case6a`/`case6b`/`case6c`). Codex CLI and Claude Code live chats remain **Not yet verified**.
- [x] Privacy scan (0 real paths, 0 emails, 0 internal codenames; 8 hits are synthetic unit-test fixtures only), residual-`needle` audit (all intentional legacy migration/history/docs references), and relative markdown link check (**59/59 OK, 0 broken**).

## 3. Ready-to-Run Publication Commands (DO NOT RUN UNTIL APPROVED)

```bash
# 1. Create fresh GitHub repo (start PRIVATE for quick final UI review, or --public when ready)
gh repo create handsomepidian9527/ariq --private --description "ARIQ — Adaptive Research, Inquiry & Questioning. Manual-only, read-only research companion (MCP server + skill) for AI coding agents."

# 2. Push clean single-commit main
git remote add origin https://github.com/handsomepidian9527/ariq.git
git push -u origin main

# 3. Create Pre-release v0.2.0-alpha.1
git tag -a v0.2.0-alpha.1 -m "ARIQ v0.2.0-alpha.1 Public Alpha"
git push origin v0.2.0-alpha.1
gh release create v0.2.0-alpha.1 --prerelease --title "ARIQ v0.2.0-alpha.1 (Public Alpha)" --notes-file docs/RELEASE_NOTES_v0.2.0-alpha.md

# 4. Flip to Public when ready (after final UI check)
gh repo edit handsomepidian9527/ariq --visibility public

# 5. Optional: open selected draft issues from docs/community/issue-drafts/01..10.md
# (e.g., gh issue create --title "..." --body-file docs/community/issue-drafts/01-unknown-unknown-discovery.md --label research,enhancement,"help wanted")
```

## 4. Explicit Maintainer Sign-Off Required

- [x] Approve creating `handsomepidian9527/ariq` and pushing the clean single-commit `main` branch.
- [x] Approve switching `handsomepidian9527/ariq` visibility to **Public**.
- [x] Approve creating Pre-release `v0.2.0-alpha.1` using `docs/RELEASE_NOTES_v0.2.0-alpha.md`.
- [x] Select which of the 10 English issue drafts in `docs/community/issue-drafts/` to open publicly. (All 10 opened: `#1`–`#10`.)
- [x] Confirm **npm publishing remains deferred** (`ariq` preferred / `ariq-mcp` fallback).
