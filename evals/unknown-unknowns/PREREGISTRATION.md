# Preregistration — unknown-unknown discovery (issue 1)

Written and hashed before any task was sampled, any query written, or any search run.
Deviations are listed in `RESULTS.md`, never edited in here.

## Question

With the same number of GitHub requests, does a lightweight query-planning protocol find a
documented solution that an uninstructed ("native") host misses?

## Tasks and ground truth

- Source: Software Recommendations Stack Exchange. A real asker described a need; the asker
  accepted an answer. The accepted answer is the documented alternative. No model labels anything.
- Eligible: accepted answer links to exactly one distinct GitHub repository root; that repository
  still resolves; the repository name appears in neither the question title nor body.
- Sampling: seeded random pages, then seeded shuffle. First 50 eligible = dev, next 50 = holdout.
- The query writer sees title and body excerpt only. Accepted answers stay in a separate file that
  is not opened until the queries are hashed.

## Arms (3 GitHub requests each, top 10 results per search)

| Arm | Queries |
|---|---|
| K keyword | Mechanical: content words of the title, words 1-3, words 2-4, words 1-2 |
| A native | Host writes 3 queries with no strategy instruction |
| B solution classes | Host first names 3 different *kinds* of thing that would resolve the need (established category name, mechanism, larger tool that contains it as a feature), then one 1-3 word query per class |
| P vocabulary pivot | A's first query, then two `topic:` queries: the most frequent topics in those results that are not already in the query |
| M mixed | A's queries 1 and 2, plus B's query 1 |
| C curated lists | One `awesome <category>` search, then the READMEs of the first two results |

All A queries are written before any B query, to limit leakage between arms.

## Measures

- Primary: hit = the accepted repository appears in what the arm retrieved (after renames).
- Reported beside it: paired wins and losses against A, exact two-sided McNemar p, distinct
  repositories shown (reading cost), empty searches, and links exposed by arm C.

## Decision rule

1. Dev: an arm advances only with net wins over A of at least +4 of 50. Best net wins; ties go to
   the arm showing fewer repositories. Wording may be revised at most once on dev.
2. Holdout: the advancing arm is run once against A. The skill's default protocol changes only if
   net wins are at least +3 of 50 **and** wins are at least twice losses.
3. Otherwise the result is reported as negative and the default protocol is left alone.

## Known confounds, accepted in advance

- One model writes A and B in one context, and may know popular repositories from training.
- Accepted answers are old, one asker's choice, and GitHub-only. A miss does not mean the results
  were useless; other good tools are not credited.
- Novelty is not measured: we only know the asker did not name the accepted tool.
