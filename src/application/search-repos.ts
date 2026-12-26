/**
 * Search GitHub repositories concurrently with privacy validation, budget enforcement,
 * round-robin multi-query merging, per-query status distinction, and zero star-count cutoffs.
 */

import { MAX_DEMOTED_LISTED, mergeResultsWithStats, type Candidate, type DiversifyBy, type MergeStats, type RankedCandidate } from '../domain/candidate.ts';
import type { BudgetTracker, CallBudgetSnapshot } from '../domain/budget.ts';
import {
  classifyRateLimitReason,
  createContinuationCheckpoint,
  mergeRateLimitInterruptions,
  type ContinuationCheckpoint,
  type PendingRelaxedRetry,
  type RateLimitEvent,
} from '../domain/continuation.ts';
import type { SourceStatus } from '../domain/evidence.ts';
import { validateSearchQuery } from '../domain/privacy.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import { emitDeepQuotaPreflight } from './quota-preflight.ts';
import {
  SourceNetworkError,
  SourceRateLimitedError,
  type GitHubQuotaSnapshot,
  type RepositorySource,
} from './ports/repository-source.ts';

const MAX_QUERIES = 15;
const RESULTS_PER_QUERY = 10;
const RELAXED_WORDS = 3;
const MAX_RELAXED_QUERIES = 3;
/** One page of this size costs the same single request as a page of five. */
const RELAXED_FETCH = 20;
const FILLER_WORDS = new Set(['a', 'an', 'and', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

/** Non-filler words of a query, repeated words collapsed case-insensitively, in first-seen order. */
function contentWords(query: string): string[] {
  return dedupeTerms(query.trim().split(/\s+/).filter((w) => !FILLER_WORDS.has(w.toLowerCase())));
}

/**
 * GitHub repository search requires every word to match, so a natural 5-word query is
 * usually empty. Returns a shorter variant, or null when shortening would not be a
 * faithful broadening (already short, quoted, qualified, boolean, or under two distinct non-filler words).
 */
export function relaxQuery(query: string): string | null {
  if (/[":()]/.test(query)) return null;
  const words = query.trim().split(/\s+/);
  if (words.length <= RELAXED_WORDS || words.some((w) => /^(AND|OR|NOT)$/.test(w) || w.startsWith('-'))) return null;
  const kept = contentWords(query).slice(0, RELAXED_WORDS);
  return kept.length < 2 ? null : kept.join(' ');
}

function dedupeTerms(terms: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const term of terms) {
    const key = term.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(term);
  }
  return result;
}

/**
 * Extracts unique non-filler words dropped when `relaxQuery()` keeps only the first `RELAXED_WORDS` non-filler words.
 * Words already kept in the relaxed prefix are excluded; duplicates are collapsed case-insensitively
 * while preserving first-seen casing and order.
 */
export function extractDroppedTerms(query: string): string[] {
  return contentWords(query).slice(RELAXED_WORDS);
}

function isFailureOrCapStatus(status: SourceStatus | undefined): boolean {
  return (
    status === 'partial' ||
    status === 'failed' ||
    status === 'rate_limited' ||
    status === 'budget_capped' ||
    status === 'privacy_rejected'
  );
}

const mentions = (c: Candidate, term: string): boolean =>
  `${c.name} ${c.description ?? ''} ${c.topics.join(' ')}`.toLowerCase().includes(term.toLowerCase());

/** Puts candidates whose metadata mentions more unique dropped words first; ties keep GitHub's order. */
export function rankByDroppedTerms(candidates: Candidate[], droppedTerms: string[]): Candidate[] {
  const uniqueTerms = dedupeTerms(droppedTerms);
  const score = new Map(candidates.map((c) => [c, uniqueTerms.filter((t) => mentions(c, t)).length]));
  return [...candidates].sort((a, b) => score.get(b)! - score.get(a)!);
}

export interface QueryOutcome {
  query: string;
  status: SourceStatus;
  resultCount: number;
  message?: string;
  resetAt?: string;
  /** One automatic broader retry after `empty`; `status`/`resultCount` above still describe the original query. */
  relaxed?: {
    query: string;
    /** Unique non-filler words of the original query that the retry did not require. */
    droppedTerms: string[];
    /**
     * Dropped words not found as case-insensitive substrings in any candidate from this
     * retry's per-query result set (name, description, or topics), evaluated before the
     * final cross-query candidate cap. Absence does NOT prove a repo lacks the capability,
     * and presence does NOT prove it supports it.
     */
    unmatchedTerms: string[];
    /**
     * Present when metadata substring checking ran (`resultCount > 0` and `droppedTerms.length > 0`)
     * over this retry's per-query results before the final cross-query candidate cap.
     */
    unmatchedTermsBasis?: 'metadata_substring_only';
    status: SourceStatus;
    resultCount: number;
  };
}

export interface SearchReposResult {
  depth: string;
  authMode: 'authenticated' | 'unauthenticated';
  verified: false;
  depthNotice?: string;
  candidates: RankedCandidate[];
  candidateStats: MergeStats;
  queryOutcomes: QueryOutcome[];
  gaps: string[];
  hostSearchSuggestions?: string[];
  githubQuota?: GitHubQuotaSnapshot;
  continuation?: ContinuationCheckpoint;
  budget: CallBudgetSnapshot;
}

interface SearchReposInput {
  queries: string[];
  perQuery?: number;
  relaxEmpty?: boolean;
  sessionId?: string;
  diversifyBy?: DiversifyBy;
}

export async function searchRepos(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: SearchReposInput,
): Promise<SearchReposResult> {
  return deps.budget.withActiveSpan(() => runSearchRepos(deps, input));
}

async function runSearchRepos(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: SearchReposInput,
): Promise<SearchReposResult> {
  const { source, budget } = deps;
  const scope = budget.beginCall();
  budget.consumeToolCall();
  const trimmedQueries = input.queries.slice(0, MAX_QUERIES);
  const isQuick = budget.depth === 'quick';
  const defaultPerQuery = isQuick ? 5 : RESULTS_PER_QUERY;
  const maxPerQuery = isQuick ? 8 : 20;
  const requestedPerQuery = input.perQuery ?? defaultPerQuery;
  const perQuery = Math.max(1, Math.min(maxPerQuery, requestedPerQuery));
  if (isQuick && input.perQuery !== undefined && input.perQuery > maxPerQuery) {
    scope.addGap(`Clamped perQuery from ${input.perQuery} to ${maxPerQuery} in quick mode.`);
  }
  const queryOutcomes: QueryOutcome[] = new Array(trimmedQueries.length);
  const pending: Array<{ index: number; query: string }> = [];

  if (input.queries.length > MAX_QUERIES) {
    scope.addGap(`Truncated query list from ${input.queries.length} to ${MAX_QUERIES}.`);
  }
  const preflight = emitDeepQuotaPreflight(source, budget, scope, 'search');

  for (let i = 0; i < trimmedQueries.length; i += 1) {
    const rawQuery = trimmedQueries[i]!;
    const check = validateSearchQuery(rawQuery);
    if (!check.allowed) {
      queryOutcomes[i] = {
        query: '[redacted query rejected by privacy filter]',
        status: 'privacy_rejected',
        resultCount: 0,
        message: check.reasons.join('; '),
      };
      scope.addGap(`Rejected 1 query for privacy/length safety: ${check.reasons.join('; ')}.`);
      continue;
    }
    pending.push({ index: i, query: check.sanitizedQuery });
  }

  // Reserve request slots upfront so concurrent dispatch respects the session request cap.
  const dispatchable: Array<{ index: number; query: string }> = [];
  const availableSlots = budget.remainingRequests();
  for (const item of pending) {
    if (budget.isTimeExceeded(scope) || dispatchable.length >= availableSlots) {
      if (dispatchable.length >= availableSlots && !budget.isTimeExceeded(scope)) {
        budget.canMakeRequest(availableSlots + 1, scope);
      }
      queryOutcomes[item.index] = {
        query: item.query,
        status: 'budget_capped',
        resultCount: 0,
        message: 'Skipped because session request/time budget was exhausted.',
      };
    } else {
      dispatchable.push(item);
    }
  }

  const batches: Array<{ index: number; query: string; candidates: Awaited<ReturnType<RepositorySource['search']>> }> = [];
  const primaryRateLimits: RateLimitEvent[] = [];

  await Promise.all(
    dispatchable.map(async ({ index, query }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(100, budget.remainingDurationMs()));
      try {
        let partial = false;
        const candidates = await runMetered(budget, scope, controller.signal, (opts) =>
          source.search(query, perQuery, { ...opts, onPartialSearch: () => { partial = true; } }),
        );
        if (partial) {
          const message = 'GitHub reported an incomplete search; returned leads are usable, but absence and completeness are unknown.';
          queryOutcomes[index] = {query, status:'partial', resultCount:candidates.length, message};
          scope.addGap(message);
          if (candidates.length) batches.push({index, query, candidates});
        } else if (candidates.length === 0) {
          queryOutcomes[index] = {
            query,
            status: 'empty',
            resultCount: 0,
            message: relaxQuery(query)
              ? 'No public GitHub repository matched every word of this query (does not prove none exist). Retry with 2-3 words.'
              : 'No public GitHub repositories matched this query (does not prove none exist).',
          };
        } else {
          queryOutcomes[index] = {
            query,
            status: 'ok',
            resultCount: candidates.length,
          };
          batches.push({ index, query, candidates });
        }
      } catch (error) {
        if (error instanceof RequestBudgetError) {
          queryOutcomes[index] = {query, status: 'budget_capped', resultCount: 0, message: error.message};
        } else if (error instanceof SourceRateLimitedError) {
          const resetAtIso = error.resetAt?.toISOString();
          primaryRateLimits.push({
            reason: classifyRateLimitReason(error.message, error.kind),
            ...(resetAtIso ? { resetAt: resetAtIso } : {}),
          });
          queryOutcomes[index] = {
            query,
            status: 'rate_limited',
            resultCount: 0,
            message: error.message,
            ...(resetAtIso ? { resetAt: resetAtIso } : {}),
          };
          scope.addGap(`GitHub search rate limited${resetAtIso ? ` until ${resetAtIso}` : ''}.`);
        } else if (error instanceof SourceNetworkError) {
          queryOutcomes[index] = {
            query,
            status: 'failed',
            resultCount: 0,
            message: error.message,
          };
          scope.addGap(`Network/connectivity error while searching GitHub: ${error.message}`);
        } else {
          const message = error instanceof Error ? error.message : 'GitHub search failed';
          queryOutcomes[index] = {
            query,
            status: 'failed',
            resultCount: 0,
            message,
          };
          scope.addGap(`Search error for "${query}": ${message}`);
        }
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  let hasSkippedRelaxedLimit = false;
  const skippedBudgetRelaxedRetries: PendingRelaxedRetry[] = [];
  const relaxedRateLimits: RateLimitEvent[] = [];
  if (input.relaxEmpty) {
    const tried = new Set(pending.map((p) => p.query.toLowerCase()));
    const retries: Array<{ index: number; query: string; droppedTerms: string[] }> = [];
    let skippedByTime = 0;
    let skippedByBudget = 0;
    let skippedByCap = 0;
    for (const { index, query } of dispatchable) {
      // Only a completed search with zero hits qualifies; failed, limited, or partial searches never do.
      const shorter = queryOutcomes[index]?.status === 'empty' ? relaxQuery(query) : null;
      if (!shorter || !validateSearchQuery(shorter).allowed || tried.has(shorter.toLowerCase())) continue;
      if (budget.isTimeExceeded(scope)) {
        skippedByTime += 1;
        skippedBudgetRelaxedRetries.push({
          originalQuery: query,
          query: shorter,
          droppedTerms: extractDroppedTerms(query),
        });
        tried.add(shorter.toLowerCase());
        continue;
      }
      if (retries.length >= budget.remainingRequests()) {
        if (retries.length >= MAX_RELAXED_QUERIES) {
          skippedByCap += 1;
        } else {
          skippedByBudget += 1;
          skippedBudgetRelaxedRetries.push({
            originalQuery: query,
            query: shorter,
            droppedTerms: extractDroppedTerms(query),
          });
          budget.canMakeRequest(retries.length + 1, scope);
        }
        tried.add(shorter.toLowerCase());
        continue;
      }
      if (retries.length >= MAX_RELAXED_QUERIES) {
        skippedByCap += 1;
        tried.add(shorter.toLowerCase());
        continue;
      }
      tried.add(shorter.toLowerCase());
      retries.push({ index, query: shorter, droppedTerms: extractDroppedTerms(query) });
    }
    const skippedTotal = skippedByTime + skippedByBudget + skippedByCap;
    if (skippedTotal > 0) {
      const reasons: string[] = [];
      if (skippedByBudget > 0) reasons.push('request budget exhausted');
      if (skippedByTime > 0) reasons.push('active time budget reached');
      if (skippedByCap > 0) reasons.push(`per-call retry cap of ${MAX_RELAXED_QUERIES} reached`);
      scope.addGap(
        `Skipped ${skippedTotal} eligible zero-hit broader retry(ies) without attempting them (${reasons.join('; ')}); unattempted retries are not evidence of zero results.`,
      );
    }
    if (skippedByBudget > 0 || skippedByTime > 0) {
      hasSkippedRelaxedLimit = true;
    }
    await Promise.all(
      retries.map(async ({ index, query, droppedTerms }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(100, budget.remainingDurationMs()));
        let status: SourceStatus = 'failed';
        let found: Awaited<ReturnType<RepositorySource['search']>> = [];
        try {
          let partial = false;
          found = await runMetered(budget, scope, controller.signal, (opts) =>
            source.search(query, RELAXED_FETCH, { ...opts, onPartialSearch: () => { partial = true; } }),
          );
          found = rankByDroppedTerms(found, droppedTerms).slice(0, perQuery);
          status = partial ? 'partial' : found.length ? 'ok' : 'empty';
        } catch (error) {
          if (error instanceof RequestBudgetError) status = 'budget_capped';
          else if (error instanceof SourceRateLimitedError) {
            status = 'rate_limited';
            const resetAtIso = error.resetAt?.toISOString();
            relaxedRateLimits.push({
              reason: classifyRateLimitReason(error.message, error.kind),
              ...(resetAtIso ? { resetAt: resetAtIso } : {}),
            });
          }
        } finally {
          clearTimeout(timer);
        }
        // Without candidates or dropped terms there is nothing to compare, so do not imply metadata checks ran.
        const checkedMetadata = found.length > 0 && droppedTerms.length > 0;
        const unmatchedTerms = checkedMetadata ? droppedTerms.filter((t) => !found.some((c) => mentions(c, t))) : [];
        queryOutcomes[index]!.relaxed = {
          query,
          droppedTerms,
          unmatchedTerms,
          ...(checkedMetadata ? { unmatchedTermsBasis: 'metadata_substring_only' as const } : {}),
          status,
          resultCount: found.length,
        };
        // Relaxed leads rank after every original query in the round-robin merge.
        if (found.length) batches.push({ index: trimmedQueries.length + index, query, candidates: found });
      }),
    );
    if (retries.length) {
      scope.addGap(
        `Retried ${retries.length} zero-hit query(ies) once with only the first ${RELAXED_WORDS} non-filler words. Those candidates were only sorted by, NOT required to match, queryOutcomes[].relaxed.droppedTerms; unmatchedTerms only checks case-insensitive substring mentions in name, description, and topics across each retry's per-query results before the final candidate cap (a missing mention does not prove a repo lacks the capability, and a present mention does not prove it supports it). Better: search again yourself with 2-3 words naming the core function plus the most distinguishing requirement, and inspect repo docs/code for every dropped requirement before recommending a candidate.`,
      );
      const unfinished = retries.filter(({ index }) => !['ok', 'empty'].includes(queryOutcomes[index]!.relaxed!.status)).length;
      if (unfinished) scope.addGap(`${unfinished} broader retry(ies) did not complete; that is a failed lookup, not evidence of zero results.`);
    }
  }

  // Restore deterministic query order before round-robin merge.
  batches.sort((a, b) => a.index - b.index);
  const { candidates: merged, stats } = mergeResultsWithStats(
    batches.map(({ query, candidates }) => ({ query, candidates })),
    budget.limits.maxCandidates,
    input.diversifyBy,
  );
  budget.recordCandidates(merged.length);

  if (stats.droppedCount > 0) {
    const ranking = input.diversifyBy ? `round-robin diversified by ${input.diversifyBy}` : 'round-robin';
    scope.addGap(
      `Candidate cap applied: returned ${stats.returnedCount}/${stats.totalUniqueFound} unique candidates (${stats.droppedCount} dropped; ${stats.queriesRepresented}/${stats.queriesWithResults} non-empty queries represented via ${ranking}${stats.demotedCount > 0 ? `; ${stats.demotedCount} demoted, see demotedFor and candidateStats.demotedNotReturned (lists at most ${MAX_DEMOTED_LISTED})` : ''}).`,
    );
    if (stats.diversification?.displaced.length) {
      scope.addGap('See candidateStats.diversification.displaced for leads the default shortlist would include. Inspect by name or omit diversifyBy.');
    }
  } else if (stats.demotedCount > 0) {
    scope.addGap(
      `Sorted ${stats.demotedCount} candidate(s) last because of metadata clues listed in demotedFor (never star count alone). Inspect one anyway if it fits.`,
    );
  }

  const completedOutcomes = queryOutcomes.filter((o): o is QueryOutcome => Boolean(o));
  const allSearchesCompletedEmpty =
    completedOutcomes.length > 0 &&
    completedOutcomes.every((q) => q.status === 'empty' && (!q.relaxed || q.relaxed.status === 'empty'));
  if (merged.length === 0 && allSearchesCompletedEmpty) {
    scope.addGap(
      `No GitHub matches across ${pending.length} query(ies). Do not claim no solution exists; broaden terms or use host search for non-GitHub sources.`,
    );
  }

  if (!source.isAuthenticated) {
    scope.addGap(
      'Running unauthenticated against GitHub Public API (lower rate limit: 10 search req/min, 60 core req/hr). Set ARIQ_GITHUB_TOKEN or sign in with `gh auth login` only if higher quota is needed.',
    );
  }

  const emitDepthNotice = budget.depth === 'quick' || budget.shouldEmitHint(`depthNotice:${budget.depth}`);
  const depthNotice = emitDepthNotice
    ? budget.depth === 'quick'
      ? 'Quick mode: candidate shortlist only. Verification (code, license file, tests, maintenance) is NOT complete.'
      : 'Search results are metadata summaries only (`search_summary`). Inspect top candidates with ariq_inspect_repo (summary/tree/license first) then ariq_read_file.'
    : undefined;
  const emitHostSuggestions = budget.shouldEmitHint('hostSearchSuggestions');
  const hasFailureOrCap =
    hasSkippedRelaxedLimit ||
    completedOutcomes.some((q) => isFailureOrCapStatus(q.status) || isFailureOrCapStatus(q.relaxed?.status));
  const pendingOriginalQueries = dedupeTerms(
    completedOutcomes
      .filter((q) => q.status === 'rate_limited' || q.status === 'budget_capped')
      .map((q) => q.query),
  );
  const pendingOriginalKeys = new Set(pendingOriginalQueries.map((q) => q.toLowerCase()));
  const interruptedAttemptedRelaxedRetries: PendingRelaxedRetry[] = completedOutcomes.flatMap((q) =>
    q.relaxed?.status === 'rate_limited' || q.relaxed?.status === 'budget_capped'
      ? [{ originalQuery: q.query, query: q.relaxed.query, droppedTerms: q.relaxed.droppedTerms }]
      : [],
  );
  const seenRelaxedKeys = new Set<string>();
  const pendingRelaxedRetries: PendingRelaxedRetry[] = [];
  for (const r of [...interruptedAttemptedRelaxedRetries, ...skippedBudgetRelaxedRetries]) {
    const key = r.query.toLowerCase();
    if (pendingOriginalKeys.has(key) || seenRelaxedKeys.has(key)) continue;
    seenRelaxedKeys.add(key);
    pendingRelaxedRetries.push(r);
  }
  const remainingQueries = dedupeTerms([
    ...pendingOriginalQueries,
    ...pendingRelaxedRetries.map((r) => r.query),
  ]);
  const completedQueries = completedOutcomes
    .filter((q) => q.status === 'ok' || q.status === 'empty' || q.status === 'partial')
    .map((q) => q.query);
  const allRateLimits = [...primaryRateLimits, ...relaxedRateLimits];
  const anyRateLimited = allRateLimits.length > 0;
  const mergedRateLimit = anyRateLimited ? mergeRateLimitInterruptions(allRateLimits) : null;
  const effectiveRelaxEmpty =
    pendingOriginalQueries.length > 0
      ? input.relaxEmpty
      : pendingRelaxedRetries.length > 0
        ? false
        : input.relaxEmpty;
  const quotaSnapshot = preflight.warned || anyRateLimited ? source.getQuotaSnapshot?.() : undefined;
  const continuation = remainingQueries.length > 0
    ? createContinuationCheckpoint({
        reason: mergedRateLimit ? mergedRateLimit.reason : 'ariq_session_budget',
        ...(mergedRateLimit?.retryAfter ? { retryAfter: mergedRateLimit.retryAfter } : {}),
        sessionId: input.sessionId,
        depth: budget.depth,
        ...(completedQueries.length > 0 ? { completed: { queries: completedQueries } } : {}),
        remaining: {
          tool: 'ariq_search_repos',
          queries: remainingQueries,
          ...(pendingOriginalQueries.length > 0 ? { pendingOriginalQueries } : {}),
          ...(pendingRelaxedRetries.length > 0 ? { pendingRelaxedRetries } : {}),
          ...(effectiveRelaxEmpty !== undefined ? { relaxEmpty: effectiveRelaxEmpty } : {}),
          ...(input.perQuery !== undefined ? { perQuery } : {}),
          ...(input.diversifyBy ? { diversifyBy: input.diversifyBy } : {}),
        },
      })
    : undefined;

  return {
    depth: budget.depth,
    authMode: source.authMode,
    verified: false,
    ...(depthNotice ? { depthNotice } : {}),
    candidates: merged,
    candidateStats: stats,
    queryOutcomes: completedOutcomes,
    gaps: scope.gaps,
    ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
    ...(continuation ? { continuation } : {}),
    ...(emitHostSuggestions
      ? {
          hostSearchSuggestions: [
            'Use host web search for official docs, commercial products, papers, Hacker News/Reddit discussions, and tool directories.',
            'For videos where only a title is returned, do NOT claim to have watched the video content.',
          ],
        }
      : {}),
    budget: budget.snapshotForCall(scope, { includeSessionGaps: hasFailureOrCap }),
  };
}
