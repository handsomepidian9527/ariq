# Third-Party Notices

ARIQ (formerly developed as Needle) is an MIT-licensed open-source project. It adapts architectural patterns, license-triage ideas, and cross-host packaging layouts from prior MIT-licensed open-source projects, and relies on open-source npm dependencies.

No proprietary or unclearly licensed code is included.

---

## Prior-Art Projects Reviewed & Reused/Adapted

### 1. `iDiagoValeta/mouseketool`
- **Repository:** https://github.com/iDiagoValeta/mouseketool
- **Pinned commit SHA:** `1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d`
- **License:** MIT License
- **Copyright notice:** `Copyright (c) 2026 Ignacio Diago Valeta`
- **How it was reused/adapted in ARIQ:**
  - Hexagonal TypeScript layering (`src/domain/`, `src/application/`, `src/infrastructure/`).
  - Single-file `esbuild` bundling approach (`scripts/build.mjs` → `dist/server.mjs`).
  - Repository name parsing & validation pattern (`src/domain/repo-name.ts`), extended with strict HTTPS GitHub URL and path traversal / SSRF guards.
  - Multi-query candidate deduplication & ranking without star-count cutoffs (`src/domain/candidate.ts`).
  - UTC whole-month staleness calculation & SPDX license classification (`src/domain/health.ts`), extended with `missing` / `unknown` distinction (`NOASSERTION`).
  - FIFO concurrency limiter (`src/infrastructure/github/concurrency.ts`).
  - Safe token-source fallback ordering and error redaction (`src/infrastructure/github/token.ts`), adapted to allow **unauthenticated** public GitHub REST access by default.
- **Original MIT License text:**
  > Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
  >
  > The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### 2. `ghspain/github-build-or-reuse`
- **Repository:** https://github.com/ghspain/github-build-or-reuse
- **Pinned commit SHA:** `5cae7fc94f87dd015be0427a5f5c3f7456ad26d5`
- **License:** MIT License
- **Copyright notice:** `Copyright (c) 2026 GitHub Community Spain`
- **How it was reused/adapted in ARIQ:**
  - Portable multi-host plugin manifest conventions (`plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `agents/openai.yaml`).
  - `USE / CONTRIBUTE / FORK / BUILD` decision vocabulary (extended with `PARTIAL REUSE` in `/ariq compose`).
  - License triage and untrusted-repository-content framing concepts.
  - **Key modification:** ARIQ enforces strict manual-only invocation (`disable-model-invocation: true` for Claude Code, `allow_implicit_invocation: false` for Codex, manual-only rules and optional manual-load mode for Antigravity).
- **Original MIT License text:** Same standard MIT permission/warranty terms as above.

### 3. `mnemox-ai/idea-reality-mcp`
- **Repository:** https://github.com/mnemox-ai/idea-reality-mcp
- **Pinned commit SHA:** `83281b4cf7b66da8e80ad6e2527a5f5c3f7456ad480`
- **License:** MIT License
- **Copyright notice:** `Copyright (c) 2025 Mnemox AI (mnemox-ai)`
- **How it was used:** Concept reference only (multi-term and bilingual keyword expansion ideas). **No code, Python runtime, scoring formula, or API assets were copied.**
- **Original MIT License text:** Same standard MIT permission/warranty terms as above.

### 4. `bgauryy/octocode`
- **Repository:** https://github.com/bgauryy/octocode
- **Pinned commit SHA:** `684c17db9cf8479e36c4b26095fb8b74ac34ac1e`
- **License:** MIT License
- **Copyright notice:** `Copyright (c) 2026 Guy Bary`
- **How it was used:** Concept reference only (line-preserving secret redaction inside retrieved text and disproof-oriented evidence framing). **No code or packages from Octocode are bundled or required.**
- **Original MIT License text:** Same standard MIT permission/warranty terms as above.

---

## Runtime npm Dependencies

Licenses verified from `package-lock.json` (all non-dev direct and transitive packages are permissive):

- Direct runtime dependencies:
  - `@modelcontextprotocol/sdk` — MIT License (bundled into `dist/server.mjs`)
  - `zod` — MIT License (bundled into `dist/server.mjs`)
- Transitive runtime dependency license distribution (verified from `package-lock.json`):
  - **MIT**, **ISC**, **BSD-2-Clause** (`json-schema-typed`), **BSD-3-Clause** (`fast-uri`, `qs`).
  - Zero GPL/AGPL/ELv2/SSPL or unknown licenses in runtime dependencies.

## Development Dependencies (Build / Test / Bundled CLI Config Parsers)

- `typescript` — Apache-2.0 (not bundled)
- `esbuild` — MIT (not bundled)
- `vitest` — MIT (not bundled)
- `@types/node` — MIT (not bundled)
- `jsonc-parser` — MIT License (zero transitive deps; bundled into `dist/config-parsers.mjs` for strict JSON duplicate-key checking and lossless surgical edits)
- `smol-toml` — BSD-3-Clause (zero transitive deps; bundled into `dist/config-parsers.mjs` for TOML config validation with BigInt support)

*(Exact versions and transitive dependency licenses can be audited with `npm ls --all` after installation.)*

See RUNTIME_NOTICES.txt beside this file for the license texts of packages contributing bytes to the executable MCP bundle, including transitive dependencies. Regenerate from the lockfile with node scripts/bundled-notices.mjs .
