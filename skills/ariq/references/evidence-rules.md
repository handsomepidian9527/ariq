# ARIQ Evidence Rules

Every factual claim in an ARIQ report must carry:
- **Claim** (concise factual statement)
- **Evidence type** (one of the values below)
- **Source URL** (exact GitHub blob/API/doc URL)
- **Version / Pinned Commit SHA** (e.g., `1f9e9fe7...` or `v1.2.4`; `unknown` if unavailable)
- **Location** (e.g., `src/store.ts#L42-L88` or `LICENSE#L1-L21`; `unknown` if unavailable)
- **Limitations** (what this evidence does NOT prove)

## Evidence Type Taxonomy

| Type | Meaning | Must State Limitation |
|---|---|---|
| `search_summary` | Metadata returned by repository/web search | Not verified against code or license file |
| `api_metadata` | Repo metadata, release tag, or tree listing from GitHub API | API license field (`spdx_id`) may differ from file headers or bundled code |
| `doc_claim` | Statement from README or docs | Documentation may be outdated or aspirational; cross-check code |
| `code_inspected` | Actual source file read at a pinned commit SHA | Static reading only; runtime behavior/performance not executed |
| `test_inspected` | Test file read at a pinned commit SHA | **Reading tests does NOT verify that tests pass** |
| `license_file` | LICENSE / NOTICE file read at a pinned commit SHA | Practical triage only, not legal advice; check dependencies too |
| `external_ci` | GitHub Actions workflow run for a specific `headSha` | Scoped strictly to that commit SHA and workflow/OS matrix |
| `community_signal` | Forum post, Reddit/HN thread, blog, video description | Leads/clues only, not authoritative proof |
| `unknown` | Could not be inspected or confirmed | Explicitly state why (missing, rate limited, auth required, etc.) |

## Ranking, Absence & Requirement-Boundary Rules

- Do **not** discard low-star repositories solely because of star count.
- `ariq_search_repos` sorts a candidate last only for a reason named in `demotedFor` (`empty_shell`, `zero_size`, `archived_fork`, `undescribed_template`). These are metadata clues, not verdicts: a small, new, or badly described tool can trigger one. If the name or topic fits, inspect it anyway. Demoted candidates cut by the cap are listed in `candidateStats.demotedNotReturned`, at most 8 of them; `demotedCount` counts all, including those returned. If more were cut than listed, say the list is incomplete and use a narrower query to see the rest. `singleDayHistory` is shown for information and changes nothing.
- Do **not** claim "nobody has built this." When empty, list the exact sources checked and queries run.
- `Repository not available` means not found **or** not confirmed public. Report it as unavailable; do not guess which, and do not fetch the repository another way unless the user asks.
- Always distinguish: `empty` vs `rate_limited` vs `failed` vs `not_configured` vs `degraded_unauthenticated` vs `privacy_rejected` vs `budget_capped`.
- Always distinguish **User-confirmed requirements**, **Research findings**, **AI recommendations**, and **Unverified assumptions**. Never promote AI-proposed performance targets, specs, or timelines into user-confirmed requirements or acceptance criteria.

## Tracking requirements

On `observe` or `inspect`, optionally declare up to six public `route:check` IDs per session. Each part starts with a lowercase letter and uses only `a-z`, digits, `_` or `-` (48 characters total). Use separate IDs for different candidates. Later declarations add to the set. A repeated `observe` can add checks even after an empty search. It ignores repeated results and rejects the whole call if it includes evidence links. Use `inspect` for those links.

For example, declare `requirements: ["labelme:vertices", "labelme:offline"]`. If a converter reads saved vertex lists, put `supports: ["labelme:vertices"]` on that inspected source with its locator. Offline drawing stays `unresolved`. Use `rulesOut` only for explicit contrary evidence. A lead, a user preference or silence settles neither check.

`observe`, `inspect` and `finish` return the declared checks with receipt IDs for `reported_support`, `reported_block` or `conflicting` reports. A check with no links stays `unresolved`. `picks` limits the evidence displayed at finish, leaving the checks intact.

Use `inspect` with the original `query`, URL, capability and kind. Adding links at the same locator keeps the receipt ID. A different passage with its own locator and links gets a separate ID, so contrary reports can coexist. Two passages with the same URL and capability still count as one interview option.

These links report the host's reading. The tool cannot detect omitted checks or judge the passages. If the server omits `requirements` or you are working Skill-only, keep track yourself.

## Recalled Memory & Past Preferences

For hosts that carry memory, profiles, or notes across conversations. ARIQ keeps no memory of its own and cannot see the host's.

- `confirmed_now` is only for what the user said **in this conversation**. Anything recalled is `past_preference`; anything you deduced is `model_inference`. Confidence or repetition does not promote it. When unsure where it came from, use `past_preference`.
- A recalled preference may order what you look at first or suggest a question. It must not remove a candidate, narrow a query without saying so, or fill in a requirement. If the current request conflicts with it, the current request wins.
- A recalled opinion about a tool ("slow", "unmaintained") may be out of date. Check a current source before repeating it; until then it is an unverified assumption.
- If a recalled preference changed the shortlist or its order, say so in one line and name the option it moved down, so the user can overrule it.

## Read Receipt (`outputMode: "receipt"`) Policy

- On `ariq_read_file`, pass `outputMode: "receipt"` for clean reads of `LICENSE`/`NOTICE` or known-range source slices where `totalLines`/`sizeBytes` are not needed.
- `receipt-v1` preserves exact quoted text, line numbers, `pinnedCommitSha`, `permalink`, `evidenceType`, caution `note`, and `<<<UNTRUSTED_EXTERNAL_DATA>>>` boundaries, while automatically falling back to `full` on any anomaly, truncation, clamping, out-of-range, redaction, injection signal, or call-scoped gap (unaffected by unrelated prior session gaps).

### Verify before claiming
- A code-index result is a **lead** on the default branch. `verificationRef` is the desired revision, not evidence that the match occurs there. Open the file at that SHA; cite its pinned lines. Anonymous path matching proves a path, not its contents.
- Only a successful, complete listing may establish that no item matched. HTTP errors, truncated searches, budgets and disabled CI are gaps, never proof of absence. CI evidence identifies the run and its matching head SHA.
- Repository SPDX classification is live metadata; verify the applicable pinned license and any subtree exceptions before calling a candidate reusable OSS. SSPL and Elastic License 2.0 are source-available, not OSI-approved.
