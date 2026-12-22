/**
 * Search GitHub repositories concurrently with privacy validation, budget enforcement,
 * round-robin multi-query merging, per-query status distinction, and zero star-count cutoffs.
 */

import { mergeResultsWithStats, type MergeStats, type RankedCandidate } from '../domain/candidate.ts';
import type { BudgetTracker, CallBudgetSnapshot } from '../domain/budget.ts';
import type { SourceStatus } from '../domain/evidence.ts';
import { validateSearchQuery } from '../domain/privacy.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import {
  SourceNetworkError,
  SourceRateLimitedError,
  type RepositorySource,
} from './ports/repository-source.ts';

const MAX_QUERIES = 15;
const RESULTS_PER_QUERY = 10;

export interface QueryOutcome {
  query: string;
  status: SourceStatus;
  resultCount: number;
  message?: string;
  resetAt?: string;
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
  budget: CallBudgetSnapshot;
}

export async function searchRepos(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { queries: string[]; perQuery?: number },
): Promise<SearchReposResult> {
  return deps.budget.withActiveSpan(() => runSearchRepos(deps, input));
}

async function runSearchRepos(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { queries: string[]; perQuery?: number },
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
            message: 'No public GitHub repositories matched this query (does not prove none exist).',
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

  // Restore deterministic query order before round-robin merge.
  batches.sort((a, b) => a.index - b.index);
  const { candidates: merged, stats } = mergeResultsWithStats(
    batches.map(({ query, candidates }) => ({ query, candidates })),
    budget.limits.maxCandidates,
  );
  budget.recordCandidates(merged.length);

  if (stats.droppedCount > 0) {
    scope.addGap(
      `Candidate cap applied: returned ${stats.returnedCount}/${stats.totalUniqueFound} unique candidates (${stats.droppedCount} dropped; ${stats.queriesRepresented}/${stats.queriesWithResults} non-empty queries represented via round-robin${stats.emptyShellsDemoted > 0 ? `; ${stats.emptyShellsDemoted} empty-shell repos demoted` : ''}).`,
    );
  } else if (stats.emptyShellsDemoted > 0) {
    scope.addGap(
      `Demoted ${stats.emptyShellsDemoted} empty-shell repo(s) (0 stars, no description, no topics) below substantive candidates.`,
    );
  }

  const completedOutcomes = queryOutcomes.filter((o): o is QueryOutcome => Boolean(o));
  if (merged.length === 0 && completedOutcomes.every((q) => q.status === 'empty')) {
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
  const hasFailureOrCap = completedOutcomes.some(
    (q) =>
      q.status === 'partial' ||
      q.status === 'failed' ||
      q.status === 'rate_limited' ||
      q.status === 'budget_capped' ||
      q.status === 'privacy_rejected',
  );

  return {
    depth: budget.depth,
    authMode: source.authMode,
    verified: false,
    ...(depthNotice ? { depthNotice } : {}),
    candidates: merged,
    candidateStats: stats,
    queryOutcomes: completedOutcomes,
    gaps: scope.gaps,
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
