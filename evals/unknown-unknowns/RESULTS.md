# Results — unknown-unknown discovery (issue 1)

Run on 2026-12-25 against the public GitHub API, without a token. 1,030 searches, none failed or partial.

## Outcome

**No strategy met the preregistered rule, so ARIQ's default search protocol is unchanged.**

- Asking the host to think of different *kinds* of solution found less than giving no instruction:
  3 of 50 instead of 10 of 50 (p = 0.092). Some of those queries broke the preregistered length limit,
  so this describes the queries as run, not the exact strategy. See "Which conclusions hold".
- Searching README text with the same queries was the only change that helped on dev (15 against 10).
  On the holdout it found more again (13 against 9), but lost 5 tasks to win 9. The rule asked for
  wins of at least twice losses, so it failed by one task. This is inconclusive, not proof of no effect.

## Numbers

50 tasks per set, three planned GitHub requests per arm and task. Wins, losses and exact McNemar p are paired against A.

| Dev | Found | Repositories shown per task | Empty searches | Wins | Losses | Net | p |
|---|---|---|---|---|---|---|---|
| K mechanical keywords | 3 | 22.7 | 15 | 0 | 7 | -7 | 0.016 |
| **A native, no instruction** | **10** | 22.1 | 18 | | | | |
| B solution classes | 3 | 28.3 | 2 | 3 | 10 | -7 | 0.092 |
| P topic pivot | 9 | 26.5 | 4 | 1 | 2 | -1 | 1.000 |
| M two native + one class | 9 | 25.1 | 11 | 2 | 3 | -1 | 1.000 |
| C curated `awesome` lists | 0 | 9.0 | 30 of 50 | 0 | 10 | -10 | 0.002 |
| R native + README text | 15 | 27.4 | 0 | 5 | 0 | +5 | 0.063 |

| Holdout | Found | Repositories shown per task | Empty searches | Wins | Losses | Net | p |
|---|---|---|---|---|---|---|---|
| **A native, no instruction** | **9** | 25.2 | 6 | | | | |
| R native + README text | 13 | 27.0 | 0 | 9 | 5 | +4 | 0.424 |

| Rule | Needed | R | |
|---|---|---|---|
| Dev net wins | at least +4 | +5 | met |
| Holdout net wins | at least +3 | +4 | met |
| Holdout wins against losses | at least 2 to 1 (10 for 5) | 9 to 5 | **not met** |

For arm C, README links count as shown. Three of its 33 lists had no readable README; one of them was used by two tasks, hence 4 unusable reads.

## Why answers were missed

For 33 of the 36 dev tasks that K, A, B, P, M and C all missed, no planned K, A or B query had all of its
words in the accepted repository's name, description and topics, checked as plain substrings. Only 3 were a
ranking problem. The limit was mostly what GitHub searches by default, not a shortage of angles.

## Tasks where keyword search misses a documented solution

Mechanical keywords missed 47 of 50 dev tasks. Another arm found 16 of those 47:

| Task | Question | Accepted repository | Found by |
|---|---|---|---|
| D03 | [23430](https://softwarerecs.stackexchange.com/q/23430) | `storytold/photocraft` | A, P, R |
| D04 | [21486](https://softwarerecs.stackexchange.com/q/21486) | `djaodjin/djaodjin-annotate` | R |
| D07 | [87251](https://softwarerecs.stackexchange.com/q/87251) | `lwcorp/lwtapi` | A, P, M, R |
| D09 | [27240](https://softwarerecs.stackexchange.com/q/27240) | `vega/altair` | B, M |
| D10 | [67551](https://softwarerecs.stackexchange.com/q/67551) | `zxing-cpp/zxing-cpp` | B |
| D15 | [190](https://softwarerecs.stackexchange.com/q/190) | `hoyois/html5outliner` | A, P, M, R |
| D16 | [81674](https://softwarerecs.stackexchange.com/q/81674) | `syoyo/tinygltf` | R |
| D18 | [61463](https://softwarerecs.stackexchange.com/q/61463) | `nvidia/cuda-samples` | R |
| D20 | [80511](https://softwarerecs.stackexchange.com/q/80511) | `panzi/verify-ehc` | B, M |
| D21 | [5623](https://softwarerecs.stackexchange.com/q/5623) | `martomo/sublimetextxdebug` | A, R |
| D24 | [80498](https://softwarerecs.stackexchange.com/q/80498) | `dani-garcia/vaultwarden` | P |
| D34 | [76066](https://softwarerecs.stackexchange.com/q/76066) | `spatie/phpunit-snapshot-assertions` | A, P, M, R |
| D35 | [75](https://softwarerecs.stackexchange.com/q/75) | `fody/costura` | R |
| D38 | [74488](https://softwarerecs.stackexchange.com/q/74488) | `burntsushi/ripgrep` | R |
| D46 | [31096](https://softwarerecs.stackexchange.com/q/31096) | `benweet/stackedit` | A, P, M, R |
| D49 | [45186](https://softwarerecs.stackexchange.com/q/45186) | `nanopb/nanopb` | A, P, M, R |

## Ideas this suggests, not findings

These mixes were computed after all answers were known, from searches already run. Six were looked at, so
the best one is flattered by selection. They need fresh tasks before anyone relies on them.

| Three requests | Dev | Holdout |
|---|---|---|
| Native query 1, then queries 2 and 3 with README text | 15 (+5, -0) | 15 (+9, -3) |
| Native queries 1 and 2, then query 3 with README text | 13 (+3, -0) | 9 (+2, -2) |
| Native query 1 with and without README text, then query 2 | 10 (+3, -3) | 9 (+2, -2) |

All six requests, native and README, found 15 and 18. That is twice the budget, so it is not a fair comparison.

A user can already try README text in ARIQ: add `in:name,description,topics,readme` to a query. The
automatic shorter retry does not apply to queries with qualifiers.

## Which conclusions hold

CodeRabbit's review of the pull request and a second check of the data found that some searches differed from the
preregistered plan. No recorded search, answer, rule or score was changed. The last column asks what would happen
to the dev rule (net at least +4) if every affected task had counted as found for that arm.

| Arm | What differed | Net as run | Best case |
|---|---|---|---|
| B solution classes | 11 of 150 dev queries, in 9 tasks, had 4-5 words instead of 1-3. So did 5 holdout B queries, which were never run | -7 | +1, still fails |
| M mixed | Uses B's first query, too long in 4 tasks | -1 | +3, still fails |
| C curated lists | The same 4 tasks, and more than three requests in some (below) | -10 | -6, still fails |
| P topic pivot | In 6 tasks there was no topic to use, so the script ran A's other two queries instead, which the plan does not mention. The first search was empty in 4 of them. In D05 and D23 it returned 2 and 4 repositories, but no topic the script accepted | -1 | The 4 empty tasks find nothing either way. If D05 and D23 had both counted: +1, still fails. Topics skipped in other tasks (below) cannot be bounded |

- **Stands:** no arm met the rule as run, and the default protocol stays unchanged. A against R uses none of the
  affected searches.
- **Needs a new experiment on fresh tasks:** how well B, M, C or P work when they follow the plan exactly. On the 41
  dev tasks where B did follow it, B found 2 and A found 7 (2 wins, 7 losses, p = 0.180). That subset was chosen
  afterwards and settles nothing.
- **Cannot be generalised:** the rates, to all questions on the site. See the sampling limit below.

## Deviations and clarifications

- Arm B's length limit was broken as shown above. `plan.mjs` now rejects such queries.
- Arm C tried up to five README file names, so a list could cost more than one request. Checked again after the
  run, 3 of the 33 lists needed five attempts and 1 needed two. The extra attempts could only help C, which found
  nothing. `run.mjs` now makes one request per README and accepts any file name.
- Arm P skipped very common topics such as `python` or `library` (the `GENERIC` list in `run.mjs`). The plan
  mentions only topics already in the query. This could have changed the chosen topics in any task. The
  published results omit topics, so the effect cannot be checked from them.
- Sampling read only the first 100 questions of each date window. 3 of the 40 windows had more, so 226 of their
  1,887 questions were never considered, all from 2014. `sample.mjs` now reads every page.
- Failed or partial searches were retried up to three times. How many retries happened was not recorded, so the
  request counts are planned searches, not network calls. `run.mjs` now records attempts.
- Sampling was raised from 25 to 40 date windows, before any task was read, because 25 gave only 93 tasks.
- Clarified while writing queries and before sealing: neither A nor B may name a product that the question
  does not name.
- Holdout queries for A and B were written and sealed before any dev score was seen.
- `ADDENDUM.md` records the one permitted dev revision (arm R) and was sealed before R was run.
- `score.mjs` had two unused variables removed before scoring, and arm R added. `run.mjs` had arm R added.
- `sample.mjs`, `plan.mjs` and `run.mjs` were corrected after the experiment. The versions that produced the
  recorded data are in `sealed/`, unchanged, and match `SEALS.sha256`. `score.mjs` is still the sealed version.
- `SEALS.sha256` keeps the paths used at the time (`../../../work/`). The answer and query files here are
  byte-identical to the sealed ones. The question files are reduced to links, and the result files omit
  topics, so those two differ from their seals.

## Limits

- One AI model wrote every A and B query in one context, and may know popular repositories from training.
- "Found" means one asker's accepted repository was among the results. Other good tools are not credited, and
  nobody judged usefulness. Whether the asker already knew the tool was not measured.
- Some accepted answers are old or only loosely fit the question. This affects all arms alike.
- Only GitHub repository search was tested. No live host conversation, web search or full `/ariq` run was.
- GitHub's index changes, so a new run will not return identical results. The recorded ones are in `data/`.
- 50 tasks per set can only show large differences.
- The sample leaves out later questions from three busy 2014 windows, and any question whose answer links to no or
  several repositories. Comparisons between arms use the same tasks, but the rates may not match the whole site.

## Reproduce

Run these from the repository root. Rescore the recorded searches, offline:

```bash
cd evals/unknown-unknowns
node score.mjs data/dev-queries.json data/dev-results.json data/dev-answers.json
node score.mjs data/holdout-queries.json data/holdout-results.json data/holdout-answers.json
```

Search again from the same folder, about 6 seconds per search on the anonymous limit:

```bash
node run.mjs data/holdout-queries.json new-results.json A,R
```

Arm C also reads up to two READMEs per task, at most 60 an hour without a token. If GitHub refuses one, the script
stops and says when to run it again.

Both sets here are used up, so a new strategy needs new tasks, from another seed and more date windows:

```bash
node sample.mjs new-tasks 20270101 80
```

This creates the folder, skips every question already in `data/`, and writes nothing unless it finds 50 dev and 50
holdout tasks. If it stops short, raise the window count (at most 120). Stack Exchange allows 300 anonymous requests a day,
and each window uses at least two. Write and hash the queries before opening the answer files.

These corrected scripts will not recreate the recorded sample. Use `sealed/` to see how it was drawn.

Questions and accepted answers come from
[Software Recommendations Stack Exchange](https://softwarerecs.stackexchange.com) (CC BY-SA). Only links,
answer IDs and repository names are kept; no question text or user names. The mechanical K queries contain a few title words.
