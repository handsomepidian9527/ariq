# Contributing to ARIQ

Thanks for helping improve ARIQ!

## Development Setup

### Node.js Requirements
- **Production runtime (`dist/server.mjs`, `scripts/install.mjs`):** Node.js `>=20` (`package.json` `engines.node`). Optional `NODE_USE_ENV_PROXY=1` requires Node.js `>=22.21.0` or `>=24.0.0`.
- **Development / build & test (`npm ci`, `npm run check`, `npm test`):** Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` (required by `vitest@4` / `vite@8` / `rolldown`; non-LTS Node 21 and 23 are outside Vitest 4's supported range).

```bash
npm install
npm run sync-skills   # keeps integrations/antigravity/ariq/skills in sync with skills/
npm run check         # runs sync-skills, tsc --noEmit, builds dist/server.mjs, and vitest run
```

## Core Principles

1. **Manual-only safety:** Never change skills to trigger implicitly on casual chat or external content.
2. **Evidence over vibes:** Keep evidence types explicit (`search_summary`, `api_metadata`, `doc_claim`, `code_inspected`, `test_inspected`, `license_file`, `external_ci`, `community_signal`, `unknown`). Reading tests never proves tests pass.
3. **Zero paid dependencies & zero forced keys:** The core GitHub research flow must continue working unauthenticated.
4. **Honest degradation:** Never collapse `rate_limited`, `failed`, `degraded_unauthenticated`, `privacy_rejected`, or `budget_capped` into `empty`.
5. **Licensing:** All contributions are licensed under MIT. Record any third-party code or patterns with pinned commit SHAs and copyright notices in `THIRD_PARTY_NOTICES.md`.
