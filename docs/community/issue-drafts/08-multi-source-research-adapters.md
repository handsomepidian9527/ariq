# Read-only multi-source research adapters

**Labels:** `enhancement`, `help wanted`

## Background
ARIQ's built-in MCP retrieval currently supports only the public GitHub REST API (`https://api.github.com`). Official documentation, academic papers, package registries (npm, PyPI, crates.io), and developer experience reports depend entirely on the host's web search.

## Problem
Relying solely on GitHub metadata misses non-GitHub tools, package deprecation/advisory data, standard specifications, and practical post-mortems documented outside repositories.

## Expected Behavior
Define an opt-in, strictly read-only adapter interface (with SSRF allowlists, privacy filtering, zero mandatory paid keys, and honest status reporting) for one or more additional public sources.

## Acceptance Criteria
- Start with a minimal RFC or single-source prototype (e.g., npm or crates.io read-only metadata, or arXiv/official docs lookup).
- Reuse `src/domain/privacy.ts` and `src/domain/untrusted.ts` boundaries for all outbound queries and inbound text.
- Preserve default zero-key operation and clear `empty` / `partial` / `rate_limited` / `failed` statuses.
- Do not bundle paid scraping APIs or unofficial endpoints.

## Known Limitations
- Additional sources add `tools/list` schema weight and rate-limit complexity; consider keeping them behind opt-in flags or modular adapters.
