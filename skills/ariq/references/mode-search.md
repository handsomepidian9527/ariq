# ARIQ Search Mode (`/ariq search`)

Directly search for tools, open-source implementations, or developer experience reports when the gap is already concrete.

## Rules

1. **Manual-only:** Run only on explicit `/ariq search` (or `$ariq search`).
2. **No boilerplate interview:** Do NOT force multi-turn questioning for a concrete request. Execute the search immediately.
3. **Read-only:** Do NOT install, clone, execute, or fork any candidate. Do NOT write files to disk.
4. **Depth control:** Honor `quick` / `--quick`, `standard` / `--standard`, `deep` / `--deep` (default `standard`).
   - In `quick` mode, return a concise shortlist with links, platform/commercial clues, and license clues. Explicitly mark verification as **not complete**.
5. **Query hygiene:** Send only concise public technical keywords to `ariq_search_repos`. Never pass chat history, secrets, or local paths.
6. **Evidence separation:** Distinguish `empty`, `rate_limited`, `failed`, `degraded_unauthenticated`, `privacy_rejected`, and `budget_capped`. Do not discard low-star repos automatically.
7. **Supplement with host search** (when available) for non-GitHub tools, free desktop apps, docs, and community posts. Never claim to have watched a video when only its title/description is available.

## Output

- **`quick` / `--quick`:** Output **ONLY** a concise candidate shortlist, essential source URLs, license clues, explicit gaps, and the unverified warning.
- **`standard` / `deep`:** Output a concise verified shortlist with pinned SHAs, inspected evidence/license findings, and gaps. Use `outputMode: "receipt"` on `ariq_read_file` for clean `LICENSE`/`NOTICE` or known-range slices.
- **No automatic Handoff:** Do **NOT** generate `# ARIQ Research Handoff` and do **NOT** call `ariq_build_handoff` unless the user explicitly asks for a handoff report (e.g., `--handoff`). Never duplicate links or candidate lists between prose and a report.
- Separate **User-confirmed requirements**, **Research findings**, **AI recommendations**, and **Unverified assumptions**.
