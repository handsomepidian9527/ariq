# When does a question change the next search?

Run `npm test -- test/evals/interviews.test.ts` after `npm ci`. The [offline replay](../../test/evals/interviews.test.ts)
uses the production `Explorations` session and [recorded GitHub results](searches.ts).
The prompts and answers are scripted. No model, account or network access is needed for replay.

## Public prompts for a host or human reviewer

Start each in a new standard session. Search first. For each proposed option,
name the next piece of evidence you would seek and how it could change the decision.
Omit a question if the user already answered it or if reading a source would settle it.

| Prompt | Expected response |
| --- | --- |
| /ariq Add full-text search to a static documentation site. It must run in the browser. | Zero questions. Record deployment as confirmed and check browser options. |
| /ariq Does FlexSearch show a browser module example? | Zero questions. Look up the [browser examples](https://github.com/nextapps-de/flexsearch/blob/f7ed963096a0792da7b2fd63bb7114b3fbac55ed/README.md#L84-L85). |
| /ariq How could we add full-text search to our documentation? | One question if deployment is open. Ask whether search should run in the browser or behind an HTTP service. Accept another answer or skip. |

The common starting query was `full text search`. Two inspected READMEs support
the fork above, the FlexSearch examples and [Manticore's HTTP JSON API](https://github.com/manticoresoftware/manticoresearch/blob/fe9927dee906fb24fb03bfd5af227dec09969d58/README.md#L63).
For the browser option, look for a way to load the index on the client. For the service
option, check the API and deployment requirements. The READMEs establish claims only.

## What changed on the next page?

Each arm starts with the same eight repositories and two README checks.
After a skip the host may finish immediately. For a matched comparison here,
the host continues the open task with one neutral search. Each other arm uses
one follow-up in the same session. The replay also tests immediate `finish`
after skip and after a choice whose search was never executed.

Count unique repository URLs case-insensitively after removing the starting page.
“Only here” counts URLs absent from the skip arm. “Only on skip” counts those lost
by following the answer. A repeat with a different capability still counts once.

| Answer | Follow-up query | Only here | Shared with skip | Only on skip |
| --- | --- | ---: | ---: | ---: |
| Skip and continue | `documentation search` | 0 | 8 | 0 |
| Browser | `browser search library` | 6 | 1 | 7 |
| HTTP service | `search HTTP API` | 8 | 0 | 8 |
| Free response requesting a desktop app | `offline desktop search` | 8 | 0 | 8 |
| Negative control asking about wording | `documentation "search"` | 0 | 8 | 0 |

The browser page repeated FlexSearch from the seed and shared Zeal with skip.
The browser and HTTP pages had no repository in common. Quoting one word passed
the tool's distinct-query check yet returned exactly the same page as skip.
The host should omit that wording question.

This is an illustrative selection of searches from one topic. More changed URLs
can mean more noise. A human still needs to inspect whether any new source answers
the user's constraint, whether the displaced ones mattered, and whether asking
was worth another turn. The replay measures neither model behavior nor user utility.

## Check the capture

These are the first eight public results in GitHub's default order per query on
2026-12-26 UTC. All six recorded requests returned `incomplete_results: false`.
To collect a fresh page, substitute the seed or an exact table query below.
Keep the original fixture for comparison. Rankings may change. Record failures,
rate limits and partial pages separately and exclude them from paired counts.

```sh
gh api -X GET search/repositories -f q='documentation search is:public' -F per_page=8 \
  --jq '{partial:.incomplete_results,items:[.items[] | select(.private==false) | .full_name]}'
```
