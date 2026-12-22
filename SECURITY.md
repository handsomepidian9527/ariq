# Security Policy

## Security & Privacy Design

ARIQ is a **read-only** local MCP server designed to minimize risk when researching public repositories:

- **Strict outbound allowlist:** API requests are restricted to `https://api.github.com` (HTTPS only, port 443 only, no URL credentials, blocks localhost/loopback/RFC1918/link-local hosts).
- **Query privacy filter:** Rejects outbound search queries containing local filesystem paths, emails, private IPs, secret token patterns (`ghp_`, `github_pat_`, `sk-`, `AIza`, `AKIA`, `Bearer`, PEM blocks), or long multi-line chat transcripts.
- **Untrusted external data:** READMEs and source files read from GitHub are wrapped in explicit `<<<UNTRUSTED_EXTERNAL_DATA ...>>>` delimiters and scanned for common prompt-injection patterns.
- **Token hygiene:** Tokens are optional (unauthenticated mode works by default) and are never echoed in error messages.
- **Proxy & environment hygiene:** Outbound API requests remain strictly restricted to `https://api.github.com` even behind a proxy, and raw fetch errors never echo request headers, tokens, or proxy URLs. Prefer forwarding `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (and `NODE_USE_ENV_PROXY` where applicable) from your shell environment — **never log or commit proxy credentials (`http://user:pass@...`) or sensitive endpoints** into config files, issues, or reports.
- **Zero disk writes & zero code execution:** ARIQ never clones repositories, executes candidate code, modifies user projects, or persists logs/caches by default.
- **Bounded memory & requests:** Oversized files (>2 MB) are rejected before downloading raw bodies; streaming byte caps and session request/time budgets prevent runaway consumption.

## Reporting a Vulnerability

Before public release, report issues directly to the repository owner via a private GitHub Security Advisory on `handsomepidian9527/ariq`. Do not include live secrets or private source code in reports.
