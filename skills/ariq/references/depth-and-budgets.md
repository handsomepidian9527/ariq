# Depth Settings & Default Budgets

All ARIQ modes share the same depth model. A per-call modifier (`quick` / `--quick`, `standard` / `--standard`, `deep` / `--deep`) overrides the environment default (`ARIQ_DEFAULT_DEPTH`).

| Preset | Candidates | Deep Inspects | Files Read | Bytes Read | Max Requests | Max Duration |
|---|---:|---:|---:|---:|---:|---:|
| `quick` | 8 | 0 | 0 | 0 | 4 | 15s |
| `standard` (default) | 15 | 5 | 20 | 256 KB | 40 | 45s |
| `deep` | 25 | 8 | 40 | 512 KB | 80 | 90s |

When any budget cap is hit, ARIQ returns **partial results plus explicit `gaps`** describing what was skipped or truncated. It never silently omits missing checks.

With a token, ARIQ may spend extra requests confirming that a repository is public: on every code search, and on every read once GitHub's anonymous quota (60 an hour) is used up. With or without a token, a file that is not found costs one more request while that quota lasts, to check that the repository itself is available. These requests count toward Max Requests, so reads may be capped sooner.

`quick` mode is strictly for candidate shortlists and license clues (`perQuery` defaults to `5`, clamped at `8`, zero deep inspections or file reads) — it must never imply that code, license files, tests, or maintenance were verified.
