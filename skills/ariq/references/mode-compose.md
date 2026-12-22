# ARIQ Compose Mode (`/ariq compose`)

Synthesize existing evidence into an actionable recommendation — then **STOP** and wait for the user's decision.

## Decision Vocabulary

Pick one primary recommendation (note runner-up if close):

| Verdict | When to choose |
|---|---|
| `USE` | Existing solution satisfies must-haves with acceptable license, health, and low adoption cost. |
| `CONTRIBUTE` | Base is strong, missing work fits upstream scope, and upstream maintenance is active. |
| `FORK` | Base is strong and license permits divergence, with sustained custom direction needed. |
| `PARTIAL REUSE` | Reuse verified modules, patterns, or specs (with pinned commit + license notice) while writing custom glue/core. |
| `BUILD` | No candidate passes hard gates (or user's explicit learning/exploration goal justifies building from scratch). |

## Rules

1. **Evidence-bound:** Cite only already-inspected evidence (from this conversation or pasted `# ARIQ Research Handoff`). Do not invent missing checks; list them as unverified risks.
2. **Honor license gates:** Missing or `NOASSERTION` licenses cannot be recommended for code reuse until resolved. Flag copyleft obligations plainly.
3. **Honor learning/exploration intent:** Even when a mature product exists, clearly describe what remains valuable to build yourself for practice or exploration.
4. **Minimal verification experiments:** For every unverified risk, propose the smallest reversible test.
5. **Separate requirements from proposals:** Explicitly label **User-confirmed requirements**, **Research findings**, **AI recommendations**, and **Unverified assumptions**. Never elevate AI-proposed performance targets, specs, or timelines into user-confirmed requirements or acceptance criteria.
6. **STOP after presenting the recommendation:** Do NOT begin modifying project files, installing packages, or cloning repos until the user explicitly chooses a path.

## Output

- `/ariq compose` is the default mode that produces the complete copyable `# ARIQ Research Handoff` block.
- **No duplication:** Lead with a **single one-line conclusion ONLY**, then immediately present the one copyable `# ARIQ Research Handoff` block ending with concrete integration order, acceptance criteria (distinguishing confirmed requirements vs AI recommendations), and the exact decisions awaiting the user. Do not add prose before the block that repeats links, findings, or sections.
- **Use `ariq_build_handoff` sparingly:** Pass `validateOnly: true` to validate evidence discipline (`{ valid, warningCount, warnings, depth }`) without echoing full Markdown back into context; omit `validateOnly` only when server-rendered Markdown output is explicitly needed.
