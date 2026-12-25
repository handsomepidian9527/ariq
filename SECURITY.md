# Security Policy

## Security & Privacy Design

ARIQ is a **read-only** local MCP server designed to minimize risk when researching public repositories:

- **Strict outbound allowlist:** API requests are restricted to `https://api.github.com` (HTTPS only, port 443 only, no URL credentials, blocks localhost/loopback/RFC1918/link-local hosts).
- **Public repositories only, fail closed:** ARIQ returns nothing from a private or internal repository, even when your token can read it. See [Public repositories only](#public-repositories-only).
- **Query privacy filter:** Rejects outbound search queries containing local filesystem paths, emails, private IPs, secret token patterns (`ghp_`, `github_pat_`, `sk-`, `AIza`, `AKIA`, `Bearer`, PEM blocks), or long multi-line chat transcripts.
- **Untrusted external data:** READMEs and source files read from GitHub are wrapped in explicit `<<<UNTRUSTED_EXTERNAL_DATA ...>>>` delimiters and scanned for common prompt-injection patterns.
- **Token hygiene:** Tokens are optional (unauthenticated mode works by default) and are never echoed in error messages.
- **Proxy & environment hygiene:** Outbound API requests remain strictly restricted to `https://api.github.com` even behind a proxy, and raw fetch errors never echo request headers, tokens, or proxy URLs. Prefer forwarding `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (and `NODE_USE_ENV_PROXY` where applicable) from your shell environment — **never log or commit proxy credentials (`http://user:pass@...`) or sensitive endpoints** into config files, issues, or reports.
- **Zero disk writes & zero code execution:** ARIQ never clones repositories, executes candidate code, modifies user projects, or persists logs/caches by default.
- **Bounded memory & requests:** Oversized files (>2 MB) are rejected before downloading raw bodies; streaming byte caps and session request/time budgets prevent runaway consumption.

## Public Repositories Only

The policy is enforced where GitHub responses enter ARIQ, so it covers repository search, code search, inspection, README and license reads, file reads, tree listings, activity, CI runs, and the experimental `ariq_discover`. There is no setting that turns it off.

- **What counts as public:** GitHub must return `private: false`, and `visibility` must be `public` or absent. Private, internal, missing, unknown, or contradictory values are refused.
- **Repository search:** `is:public` is added to every query, and each result is checked again. A non-public result is dropped without a count or notice. Results with missing or unrecognised flags are also dropped, but the search is reported as `partial` rather than empty.
- **Inside a repository:** Commit, tree, file, README, release, and CI responses carry no visibility flags. With a token, ARIQ confirms the repository first and requests nothing inside it until that succeeds. Without a token no check is needed, because GitHub serves anonymous callers public repositories only.
- **Code search:** The repository is confirmed first, and every match is checked. Unquoted `repo:`, `org:`, `user:`, and `enterprise:` in the query are rejected because they would widen the search to other repositories.
- **Errors:** Missing, private, internal, and unconfirmed repositories all give the same message, so an error does not reveal that a repository exists. The name you passed in is still echoed back.
- **Cost:** With a token, the first direct read of a repository that was not just found or inspected takes one extra GitHub request. It counts against the session request budget and appears in `requestsMade`. Search, inspection, and anonymous use take no extra requests.

**Known limits:**

- A confirmation is reused for up to five minutes, in memory only. A repository made private in that window can still be read until it expires.
- Repository names and queries you send still reach GitHub, as with any lookup.
- The policy covers ARIQ's own tools. It does not restrict what your AI host can read with other tools.

A token that can only read public repositories is still the safer choice. `ARIQ_ANONYMOUS=1` uses no token at all.

## Reporting a Vulnerability

Before public release, report issues directly to the repository owner via a private GitHub Security Advisory on `handsomepidian9527/ariq`. Do not include live secrets or private source code in reports.
