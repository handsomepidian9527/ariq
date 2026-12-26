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

**Since `v0.2.0-alpha.5`.** Earlier releases do not have this policy: with them, a token that can read private repositories lets ARIQ return their contents. Upgrade, or use `ARIQ_ANONYMOUS=1`, or a token that can only read public repositories.

- **What counts as public:** GitHub must return `private: false`, and `visibility` must be `public` or absent. Private, internal, missing, unknown, or contradictory values are refused.
- **Repository search:** `is:public` is added to every query, and each result is checked again. A non-public result is dropped without a count or notice. Results with missing or unrecognised flags are also dropped, but the search is reported as `partial` rather than empty.
- **Inside a repository:** Metadata, commits, trees, files, READMEs, releases, and CI runs are requested **without your token** first. GitHub serves anonymous callers public repositories only, so GitHub itself decides at the moment of the read.
- **When the token is used:** GitHub allows 60 anonymous requests an hour per IP address. Once they are used up, ARIQ falls back to your token, if you set one and not `ARIQ_ANONYMOUS=1`, until the quota resets. It then confirms the repository before the read and again after it, and releases the content only if the second check passes. It does not use the token to get around GitHub's other rate limits.
- **No reuse between calls:** A confirmation is never carried from one tool call to the next.
- **Code search:** GitHub requires the token here. The repository is confirmed before and after the search, and every match is checked. Unquoted `repo:`, `org:`, `user:`, and `enterprise:` in the query are rejected because they would widen the search to other repositories.
- **Errors:** Missing, private, internal, and unconfirmed repositories all give the same message, so an error does not reveal that a repository exists. The name you passed in is still echoed back.
- **Cost:** Every lookup counts against the session request budget and appears in `requestsMade`. If the budget runs out before the second check, the content is discarded.

Requests per tool call, with a token set (measured with synthetic data):

| Tool call | Anonymous quota left | Quota used up |
|---|---|---|
| Repository search, per query | 1 | 1 |
| Inspection at a branch or tag, or without `ref` | 6 | 11 |
| Inspection at a full commit SHA | 5 | 9 |
| File read or tree listing at a branch or tag | 2 | 5 |
| File read or tree listing at a full commit SHA | 1 | 3 |
| Code search at a branch or tag | 3 | 5 |
| Code search at a full commit SHA | 3 | 3 |

Some calls need more:

- A README or license excerpt in an inspection, or a file over 1 MB: 1 more, or 2 with the quota used up.
- A file that is not found: 3 more while the anonymous quota lasts (confirming visibility, retrying once in case the repository just became public, and confirming visibility after a still-anonymous 404), up to 3–4 follow-up requests if the anonymous quota runs out mid-call and switches to token-backed confirmation/retry, or 0 extra beyond the visibility checks once the quota is already used up.
- Retries after a short rate limit are counted too.

The first call after the quota runs out also spends one refused attempt, or a few when several run at once. Without a token, only the points in the list above apply.

**Known limits:**

- **What cannot be ruled out:** ARIQ relies on GitHub's own answer. A repository can become private just after GitHub served the content or passed the last check, and that content is still returned. ARIQ also cannot detect GitHub answering from data that is briefly out of date, including in its search index, or a repository that turned private and public again between the two checks.
- Repository names and queries you send still reach GitHub, as with any lookup.
- The policy covers ARIQ's own tools. It does not restrict what your AI host can read with other tools.

A token that can only read public repositories is still the safer choice. `ARIQ_ANONYMOUS=1` uses no token at all.

## Reporting a Vulnerability

Before public release, report issues directly to the repository owner via a private GitHub Security Advisory on `handsomepidian9527/ariq`. Do not include live secrets or private source code in reports.
