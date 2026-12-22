# ARIQ Compare Mode (`/ariq compare`)

Compare commercial products, closed-source apps, websites, or open-source alternatives **only when explicitly requested** (also accepts `/ariq competitors` as an alias).

## Hard Rules

1. **Explicit-only:** Never expand into commercial competitors unless the user explicitly invokes `/ariq compare` / `/ariq competitors` (or unambiguously asks for comparison).
2. **Strict two-track separation:** Always split candidates into two clearly labeled groups:
   - **Functionally similar (commercial / closed-source):** Publicly documented capabilities, pricing/free tier clues, platform support, and constraints only. **NEVER fabricate internal architecture, file paths, or commit citations for closed-source products.** Mark internal implementation details as `unknown`.
   - **Code-reusable (open-source):** Public repositories with license, pinned commit SHA, and inspected evidence.
3. **No unverified claims:** Distinguish `doc_claim` (vendor marketing/docs) vs `community_signal` (user reviews/forums) vs `code_inspected`.
4. **Handoff readiness:** Include strengths, gaps, and licensing constraints so `/ariq compose` can follow cleanly.

## Output

- Lead with a concise comparison table keeping **commercial / closed-source capabilities** strictly separated from **code-reusable open-source evidence** (never fabricating closed-source internals), followed by concrete **differentiation opportunities**, licensing constraints, and explicit gaps.
- Clearly distinguish **User-confirmed requirements**, **Research findings**, **AI recommendations**, and **Unverified assumptions**.
- **No automatic Handoff:** Do **NOT** generate `# ARIQ Research Handoff` and do **NOT** call `ariq_build_handoff` unless the user explicitly asks for a handoff report (e.g., `--handoff`). Never duplicate tables/links in both prose and a report.
