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
- Always distinguish: `empty` vs `rate_limited` vs `failed` vs `not_configured` vs `degraded_unauthenticated` vs `privacy_rejected` vs `budget_capped`.
- Always distinguish **User-confirmed requirements**, **Research findings**, **AI recommendations**, and **Unverified assumptions**. Never promote AI-proposed performance targets, specs, or timelines into user-confirmed requirements or acceptance criteria.

## Read Receipt (`outputMode: "receipt"`) Policy

- On `ariq_read_file`, pass `outputMode: "receipt"` for clean reads of `LICENSE`/`NOTICE` or known-range source slices where `totalLines`/`sizeBytes` are not needed.
- `receipt-v1` preserves exact quoted text, line numbers, `pinnedCommitSha`, `permalink`, `evidenceType`, caution `note`, and `<<<UNTRUSTED_EXTERNAL_DATA>>>` boundaries, while automatically falling back to `full` on any anomaly, truncation, clamping, out-of-range, redaction, injection signal, or call-scoped gap (unaffected by unrelated prior session gaps).

### Verify before claiming
- A code-index result is a **lead** on the default branch. `verificationRef` is the desired revision, not evidence that the match occurs there. Open the file at that SHA; cite its pinned lines. Anonymous path matching proves a path, not its contents.
- Only a successful, complete listing may establish that no item matched. HTTP errors, truncated searches, budgets and disabled CI are gaps, never proof of absence. CI evidence identifies the run and its matching head SHA.
- Repository SPDX classification is live metadata; verify the applicable pinned license and any subtree exceptions before calling a candidate reusable OSS. SSPL and Elastic License 2.0 are source-available, not OSI-approved.
