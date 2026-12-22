# ARIQ MCP Response Metadata Compatibility & Migration Guide (incl. Needle v0.1.4 History)

> **Scope:** Documents the intentional pre-1.0 MCP response metadata changes introduced in `v0.1.4` Option A (originally introduced under the project's former name Needle in pre-alpha `v0.1.4`), provides client migration examples, and records the 3-platform Skills dependency audit.
> **Note:** Earlier `README.md` / `README.zh-TW.md` wording describing the metadata changes as "backward-compatible" was **inaccurate** and has been corrected. Because ARIQ is still pre-1.0 and unpublished, `v0.1.4` retains the lean metadata schema to preserve verified token savings rather than re-adding redundant fields.

## 1. Breaking Metadata Schema Changes (`v0.1.3` → `v0.1.4`)

Applies to all five budget-bearing MCP tools (`ariq_search_repos`, `ariq_inspect_repo`, `ariq_list_tree`, `ariq_read_file`, `ariq_search_code`):

| Field | `v0.1.3` behavior | `v0.1.4` behavior | Impact on custom MCP clients |
|---|---|---|---|
| `budget.gaps` | Present on every tool response (duplicated top-level `gaps` and accumulated session history). | **Removed** from MCP tool responses (`CallBudgetSnapshot`). | Clients reading `res.budget.gaps` directly will see `undefined`. |
| `budget.limits` | Present on every tool response. | Emitted on the **first call of a session** and whenever `depth` or limits change; **omitted** on subsequent unchanged calls. | Clients reading `res.budget.limits.maxRequests` unconditionally on every call will throw on call #2+. |
| Top-level `gaps` | Cumulative session-wide gap list across all prior calls in the session. | **Current-call-only** gaps (scoped via `CallScope`). Prior unrelated gaps no longer bleed into clean calls; repeated identical gaps on a new call still appear in that call's `gaps`. | Clients expecting a single call's `gaps` array to contain the entire session history will miss earlier gaps. |

### What Is Retained / Additive for Auditability

| Field | Meaning in `v0.1.4` |
|---|---|
| `budget.sessionGapCount` | Total unique deduplicated gap count accumulated across the session so far. |
| `budget.priorGapCount` | Count of historical session gaps that did **not** occur on the current call. |
| `budget.sessionGaps` | Full deduplicated session gap history, included on error, `rate_limited`, `budget_capped`, or search failure/cap responses (when non-empty). |
| `callExceededReasons` | Optional per-call budget limit reasons on `ariq_read_file` full responses (used to isolate Read Receipt eligibility from prior session caps). |

### What Remains Unchanged / Backward-Compatible

- **All MCP tool input schemas:** Only additive optional arguments (`outputMode` on `ariq_read_file`, `validateOnly` on `ariq_build_handoff`).
- **`ariq_read_file` default mode:** Omitting `outputMode` (or setting `"full"`) still returns the full file slice envelope (minus the 3 metadata changes above).
- **`ariq_build_handoff` default output:** Omitting `validateOnly` (or setting `false`) preserves the exact `{ oneLineConclusion, markdown, warnings }` format. Passing `validateOnly: true` returns `{ valid, warningCount, warnings, depth }`.
- **Internal domain API:** `BudgetTracker.snapshot()` still returns the legacy `BudgetSnapshot` containing both `limits` and full cumulative `gaps`.

## 2. Client Migration Examples (TypeScript)

### A. Caching `budget.limits` per `sessionId`

```ts
// Before (v0.1.3) — assumed budget.limits existed on every response
const maxRequests = res.budget.limits.maxRequests;

// After (v0.1.4) — cache limits whenever emitted (first call or depth/limit change)
const limitsBySession = new Map<string, BudgetLimits>();

function recordLimits(sessionId: string, res: ToolResponse): BudgetLimits | undefined {
  if (res.budget?.limits) {
    limitsBySession.set(sessionId, res.budget.limits);
  }
  return limitsBySession.get(sessionId);
}
```

### B. Accumulating Session Gaps Across Calls

```ts
// Before (v0.1.3) — relied on res.budget.gaps or assumed top-level res.gaps was cumulative
const allGaps = res.budget.gaps;

// After (v0.1.4) — maintain a deduplicated set per session, seeded from both gaps and sessionGaps
const gapsBySession = new Map<string, Set<string>>();

function recordGaps(sessionId: string, res: ToolResponse): string[] {
  const seen = gapsBySession.get(sessionId) ?? new Set<string>();
  for (const g of res.gaps ?? []) seen.add(g);
  for (const g of res.budget?.sessionGaps ?? []) seen.add(g);
  gapsBySession.set(sessionId, seen);
  return Array.from(seen);
}
```

### C. Handling `ariq_read_file` `receipt-v1` vs `full`

```ts
if (res.format === 'receipt-v1') {
  // Clean, pinned, complete, safe slice — omits budget/gaps/totalLines/sizeBytes.
  // Exact content, line numbers, untrusted boundary, permalink, pinnedCommitSha, and note are intact.
  useSlice(res.content, res.permalink, res.pinnedCommitSha);
} else {
  // Default full response or automatic fallback due to clamping/truncation/redaction/call-gap.
  recordLimits(sessionId, res);
  recordGaps(sessionId, res);
  useSlice(res.content, res.permalink, res.pinnedCommitSha);
}
```

## 3. Three-Platform Skills Dependency Audit

Automated contract checks (`test/regressions/v0.1.4-mcp-contract.test.ts`) and manual grep across all three host surfaces confirm **zero dependency** on `budget.gaps`, `budget.limits`, or cumulative top-level `gaps`:

| Host / Surface | Paths Audited | Uses `budget.gaps`? | Uses `budget.limits`? | Requires cumulative top-level `gaps`? |
|---|---|---|---|---|
| **Antigravity** | `integrations/antigravity/ariq/skills/**`, `integrations/antigravity/ariq/rules/AGENTS.md` | No | No | No |
| **Claude Code** | `skills/**` (installed via `scripts/install.mjs --host claude`) | No | No | No |
| **Codex** | `skills/**` incl. `agents/openai.yaml` (installed via `scripts/install.mjs --host codex`) | No | No | No |

All skills inspect per-call `gaps` and `candidateStats` (and fall back cleanly when `outputMode: "receipt"` returns `full`).

## 4. Contract Test Coverage

- `test/regressions/v0.1.4-mcp-contract.test.ts` verifies the `v0.1.4` metadata contract across all 5 budget-bearing tool handlers (`searchRepos`, `inspectRepo`, `listTree`, `readFile`, `searchCode`), `depth` change limit re-emission, `budget_capped` `sessionGaps` history, `receipt-v1` exact shape, `ariq_build_handoff` default vs `validateOnly`, and 3-platform skills zero-dependency assertions.
- `test/infrastructure/mcp-stdio.e2e.test.ts` verifies the live compiled `dist/server.mjs` over stdio with a shared `sessionId`: call #1 emits `budget.limits`, call #2 omits `budget.limits`, `budget.gaps` is never present, top-level `gaps` stays call-scoped, and switching `depth` (`standard` → `deep`) re-emits `budget.limits`.
