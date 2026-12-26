# Broaden a GitHub shortlist

For a broad search, try `diversifyBy` on a manually invoked `ariq_search_repos` call.

```json
{
  "queries": ["csv streaming", "csv reader"],
  "depth": "quick",
  "diversifyBy": "owner"
}
```

Omit `diversifyBy` for the existing ranking. Use `"owner"` to favor different
GitHub owners or `"language"` to favor different primary languages. Neither
signal proves that two repositories use different architectures.

ARIQ first merges repeated repositories and orders results by the existing
metadata demotions, query consensus and round-robin rules. Before applying the
candidate cap, it takes the first result for each distinct value, then fills
the remaining slots with repeats in their original order. Comparisons ignore
case. Demoted results stay at the end. Repositories with unknown language
keep their original slots in language mode. This pass adds no requests,
star threshold or numerical score.

For example, with a cap of three, `org/core, org/cli, org/ui, solo/tiny` becomes
`org/core, solo/tiny, org/cli` in owner mode. The result includes
`candidateStats.diversification` only when requested.

| Field | Meaning in this example |
| --- | --- |
| `by` | `owner` |
| `duplicateHitsMerged` | 0 extra hits for the same repository across all batches |
| `deferred` | `["org/cli"]` moved later and stayed on the shortlist |
| `displaced` | `["org/ui"]` fell outside the cap |

Both lists compare against the default shortlist at the same cap. They
exclude repositories that already fell outside it. Inspect a displaced lead
by name, or omit the option for narrow searches. For instance, a framework's
official adapters may all share an owner, so prioritizing other owners can
push the exact adapter you need out of view. If interrupted, use the
`diversifyBy` value recorded in `continuation.remaining` when resuming.
Each call ranks only its own batch.

Run the offline comparison with
`npm test -- test/regressions/issue-4-diversification.test.ts`.
