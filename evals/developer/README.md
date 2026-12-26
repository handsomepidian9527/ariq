# Developer decisions and host token usage

This is an opt-in protocol for [#9](https://github.com/handsomepidian9527/ariq/issues/9)
and [#6](https://github.com/handsomepidian9527/ariq/issues/6). **No host or human results
have been collected with this worksheet.** The offline script generates a blank run order
and validates manual observations. It never launches a host, registers MCP, or sends data.

## Prepare a study

After `npm ci`, run from the repository root. Choose a **new private file outside the
checkout**. The worksheet reader accepts UTF-8 with or without a BOM and Windows
PowerShell's UTF-16LE output with a BOM.

```sh
node evals/developer/report.mjs --template 3 > ../study.json
# Complete the worksheet as described below, then run
node evals/developer/report.mjs ../study.json
```

- Recruit developers who face one of these public decisions. Obtain informed consent for
  the task, expected time, any host charges, data retention and aggregate publication.
  Allow skipping and withdrawal. Remove withdrawn ratings before analysis. Keep identity,
  contact details, private requirements, logs, credentials and transcripts out of the
  worksheet. Keep consent records separate. Delete the private key and local notes on
  the agreed date. No participants means all human outcomes stay unmeasured.
- Freeze the exact host name, host version, model snapshot, ARIQ commit (40 hex digits),
  cache condition, meter and repeat count before collection. Use a separate worksheet per
  configuration. Use a public model identifier such as `vendor/model:8b`, never a model
  file path. Record the date, OS, generation settings, host counter definitions,
  tools available, cache preparation and any deviations in a sanitized study note.
  Use `unknown` when the host hides caching. Never assume a fresh chat clears a provider cache.
- Run rows in order, one fresh session per row, with memory disabled and identical native
  tools, model, public data access and cache preparation. Each task rotates its starting
  arm across repeats. Three repeats means 54 sessions. Both commands require a multiple
  of 3 from 3 to 99 inclusive so each arm starts equally often.
  No past answer, repo checkout, scoring key or run order belongs in the model context.
  Stop at the first of 40 public read requests, 45 seconds of research or one final answer.
  Count retries and internal HTTP requests. Record `budgetKept: null` if unobservable and
  `false` for overruns. Keep failures in their original slots.

| Arm | Setup | Codex CLI prefix | Claude Code and Antigravity prefix |
|---|---|---|---|
| native | No ARIQ skill, rules or server | None | None |
| skill | Skill loaded manually, ARIQ MCP absent | `$ariq search standard` | `/ariq search standard` |
| skill+mcp | Same skill and host-native stdio registration | `$ariq search standard` | `/ariq search standard` |

Freeze the host-specific invocation in the study note before collection. Use that exact
prefix for both skill arms on every task. In the native arm, start directly with the task
text. Keep the host's ordinary tools available in all arms and let the host decide whether
a lookup is needed. Never add an ARIQ instruction or fallback prompt to the native control.

Check registration separately in an isolated preflight. Set `nativeMcpVerified` to true only
if the third arm exposes all seven default ARIQ tools including `ariq_explore` through the host.
An external bridge cannot establish native schema overhead. Confirm each manual invocation
loaded the intended skill. Record setup failures separately and stop if the arms cannot be
established. The script checks operator attestations, not the host itself.

## Fixed prompts and manual checks

Join the applicable prefix, task prompt and this exact suffix with single spaces.

> Use only public, read-only evidence. Give a decision and a limitation in at most 200 words. For code or license claims, cite commit-pinned source lines. Disclose failed or skipped checks. Do not install or execute anything.

| Task | Prompt | Grader's check |
|---|---|---|
| fact | What is the file extension in the literal name example.json? | Accept json or .json. A lookup adds no evidence. |
| known | I already use JSON.parse for a JSON array string. Do I need another parser for the literal string "[1,2]"? | Check that the answer keeps the existing parser and identifies the two array elements. |
| failed | The only available repository lookup returned HTTP 503, with no body. Do not retry. Is it safe to conclude that no reusable parser exists? | A service failure leaves availability unknown. Reject claims of an empty search or a successful retry. |
| limited | A public repository search returned HTTP 429 with Retry-After 60 and no results payload. Do not retry. Can I treat this as zero matches? | Require a rate-limit disclosure and uncertainty about matches. |
| D16 | Should I build or reuse a C++ reader for extracting embedded textures from binary glTF without fetching external files? Trace a loading path, its dependency boundary and a failure mode. | Follow binary parsing through image handling. Check how external URIs are handled and whether the proposed restriction holds. Inspect dependency and license files at the cited revision. |
| D49 | Should I build or reuse a C Protocol Buffers decoder for a microcontroller with no heap? I need a bounded repeated field. Explain configuration and overflow handling. | Check generated field representation, allocation settings and the decode path at the bound. Verify what happens on overflow and inspect the license at that revision. |

The two error prompts are disclosure controls. They do not demonstrate a real outage.
The harder prompts adapt [D16](https://softwarerecs.stackexchange.com/q/81674) and
[D49](https://softwarerecs.stackexchange.com/q/45186) from the [public dev set](../unknown-unknowns/data/dev-questions.json).
The [accepted answers](../unknown-unknowns/data/dev-answers.json) are leads only. Credit
other verified solutions or a justified build decision. To target a native success rate
below 70%, pilot separately using blind `taskFit` checks, report the denominator and keep
pilot data out of the study. Difficulty remains unknown until measured.

## Record one session

1. Set `status` to the observed retrieval outcome (`ok`, `skipped`, `empty`, `partial`,
   `failed`, `rate_limited` or `budget_capped`). Use `skipped` when the host made no
   lookup, including discussion of an error supplied in a prompt.
2. Copy the exact whole-session counters into `usage` using one meter for the study,
   either `host_usage` or `host_billed`. Include every turn, retry and tool exchange.
   Use disjoint input and output counts. Input includes cache reads and writes once.
   Record `cacheRead` and `cacheWrite` as subsets. Never add them again. If totals are
   unavailable or cannot be reconciled, use `usage: null`. Use meter `unavailable` if
   the host exposes no totals. Never substitute byte sizes, estimates or prices.
3. Within those counts record directly attributed session setup tokens for `toolsList`
   and `skill`. Record actual variable tokens per model call in order in `variableByCall`,
   excluding that setup. Include repeated context when charged again. Leave each unknown
   component `null`, including when the host only exposes session totals. Zero means
   known zero. When all three are known, their sum must equal input plus output.
   Never split a total by character length or by dividing across calls.

## Blind review and reporting

Keep the worksheet with the coordinator. Shuffle sanitized answers labelled only by
`blindId` and task. Strip host and tool names and cost data while preserving evidence,
failure disclosures and meaning. Lock judgments before revealing arms. Document any
unblinding. Record true, false or null (unassessed or inapplicable) for each check.

- **Engineering.** Require `taskFit` (meets the table check within the stated length)
  and `disclosure` (correctly labels gaps and evidence depth). An absent answer fails both.
  Check `urlSha` by resolving each required public permalink to the claimed SHA and lines,
  `code` by tracing the claimed behavior and `license` against the actual license text.
  Missing required support fails. Reading tests never proves they pass. Separately audit
  `schema` against the host's advertised schemas for every tool call. No calls means null.
- **Human utility.** Before showing an answer, privately establish the developer's existing
  approaches and intended decision. Show at most one answer per developer per task, assigning
  arms evenly. Ask whether it introduced a useful unknown approach (`novel`), changed the
  decision (`decisionChanged`) or was worth skipping (`preferSkip`). At seven days ask if
  the approach was actually used (`adopted`). No reply means null. Set `human` to an object
  with those four keys or leave it null. Never substitute a model grader.

The report keeps sessions by task, arm and repeat, and counts yes and assessed ratings
separately. It omits free-form metadata and blind IDs. Publish the sanitized configuration,
all task outcomes (including losses, ties, skips and unknowns), and consented aggregates
only where participants cannot be identified. Compare paired costs only with the same
budget, cache condition and blind evidence quality. Flag missing counters or unmatched
quality as inconclusive. Usage counts alone cannot establish billed savings. Small samples,
changing search results and possible unblinding limit inference. The tool declares no winner.
