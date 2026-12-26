/**
 * Searches code within a single GitHub repository.
 * Honestly degrades to pinned tree-path matching when unauthenticated (GitHub Code Search requires auth).
 */

import type { BudgetTracker, CallBudgetSnapshot } from '../domain/budget.ts';
import { classifyRateLimitReason, createContinuationCheckpoint, type ContinuationCheckpoint } from '../domain/continuation.ts';
import type { SourceStatus } from '../domain/evidence.ts';
import { validateSearchQuery } from '../domain/privacy.ts';
import { parseRepoName, sanitizeGitRef } from '../domain/repo-name.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import { emitDeepQuotaPreflight } from './quota-preflight.ts';
import { SourceRateLimitedError, type CodeSearchMatch, type GitHubQuotaSnapshot, type RepositorySource } from './ports/repository-source.ts';

export interface SearchCodeResult {
  status: SourceStatus;
  repo: string;
  pinnedCommitSha: string | null;
  /** Target for a subsequent pinned read, not proof for a default-branch index result. */
  verificationRef?: string;
  evidenceScope?: 'default_branch_index' | 'pinned_paths';
  mode: 'github_code_search' | 'tree_path_fallback' | 'none';
  matches: CodeSearchMatch[];
  totalCount: number;
  note?: string;
  githubQuota?: GitHubQuotaSnapshot;
  continuation?: ContinuationCheckpoint;
  gaps: string[];
  budget: CallBudgetSnapshot;
}

export async function searchCode(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; query: string; ref?: string; sessionId?: string },
): Promise<SearchCodeResult> {
  return deps.budget.withActiveSpan(() => runSearchCode(deps, input));
}

async function runSearchCode(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; query: string; ref?: string; sessionId?: string },
): Promise<SearchCodeResult> {
  const { source, budget } = deps;
  const scope = budget.beginCall();
  budget.consumeToolCall();
  const repo = parseRepoName(input.repo);
  const requestedRef = input.ref ? sanitizeGitRef(input.ref) : 'HEAD';

  const check = validateSearchQuery(input.query);
  if (!check.allowed) {
    scope.addGap(`Code search query rejected for privacy/length safety: ${check.reasons.join('; ')}.`);
    return {
      status: 'privacy_rejected',
      repo,
      pinnedCommitSha: null,
      mode: 'none',
      matches: [],
      totalCount: 0,
      note: check.reasons.join('; '),
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  }

  // GitHub combines several repo:/org:/user: scopes, so one in the query would search outside this repository,
  // including non-public ones. Rejected before any request; quoted text is a literal and stays allowed.
  if (/(?:^|\W)(?:repo|org|user|enterprise):/i.test(check.sanitizedQuery.replace(/"[^"]*"/g, '""'))) {
    const note = 'Code search covers only the given repository. Remove repo:, org:, user: or enterprise: from the query, or put it in quotes to search for that text.';
    scope.addGap(note);
    return {
      status: 'privacy_rejected',
      repo,
      pinnedCommitSha: null,
      mode: 'none',
      matches: [],
      totalCount: 0,
      note,
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  }

  if (!budget.canMakeRequest(1, scope)) {
    const continuation = createContinuationCheckpoint({
      reason: 'ariq_session_budget',
      sessionId: input.sessionId,
      depth: budget.depth,
      remaining: { tool: 'ariq_search_code', repo, query: check.sanitizedQuery, ref: requestedRef },
    });
    return {
      status: 'budget_capped',
      repo,
      pinnedCommitSha: null,
      mode: 'none',
      matches: [],
      totalCount: 0,
      continuation,
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  }

  const preflight = emitDeepQuotaPreflight(source, budget, scope, 'code_search');
  const quotaFor = (force = false) => (preflight.warned || force) ? source.getQuotaSnapshot?.() : undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, budget.remainingDurationMs()));
  let resolvedSha: string | null = /^[0-9a-f]{40}$/i.test(requestedRef) ? requestedRef : null;
  try {
    let ref = requestedRef;
    if (!resolvedSha) {
      ref = await runMetered(budget, scope, controller.signal, (opts) =>
        source.resolveCommitSha(repo, requestedRef, opts),
      );
      resolvedSha = ref;
    }

    if (!budget.canMakeRequest(1, scope)) {
      const quotaSnapshot = quotaFor();
      const continuation = createContinuationCheckpoint({
        reason: 'ariq_session_budget',
        sessionId: input.sessionId,
        depth: budget.depth,
        completed: { repo, pinnedCommitSha: ref },
        remaining: { tool: 'ariq_search_code', repo, query: check.sanitizedQuery, ref },
      });
      return { status: 'budget_capped', repo, pinnedCommitSha: null, verificationRef: ref, mode: 'none', matches: [], totalCount: 0, ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}), continuation, gaps: scope.gaps, budget: budget.snapshotForCall(scope, { includeSessionGaps: true }) };
    }

    const res = await runMetered(budget, scope, controller.signal, (opts) =>
      source.searchCode(repo, check.sanitizedQuery, ref, opts),
    );
    if (res.mode === 'tree_path_fallback') {
      scope.addGap(
        `GitHub Code Search requires authentication; degraded to pinned tree-path matching on ${repo}@${ref}. Read candidate files directly with ariq_read_file.`,
      );
    }

    const hasRepoMismatch = Boolean(res.repoMismatchCount && res.repoMismatchCount > 0);
    if (hasRepoMismatch) {
      scope.addGap(
        `Discarded ${res.repoMismatchCount} code-search match(es) whose repository did not match ${repo} (or its canonical redirect); results are partial.`,
      );
    }
    if (res.incomplete) scope.addGap('GitHub timed out: returned code search leads may be incomplete; a missing match is not absence.');
    const status: SourceStatus =
      res.incomplete || hasRepoMismatch ? 'partial' : res.mode === 'tree_path_fallback'
        ? 'degraded_unauthenticated'
        : res.matches.length === 0
          ? 'empty'
          : 'ok';
    const quotaSnapshot = quotaFor();
    return {
      status,
      repo,
      pinnedCommitSha: res.mode === 'tree_path_fallback' ? ref : null,
      verificationRef: ref,
      evidenceScope: res.mode === 'tree_path_fallback' ? 'pinned_paths' : 'default_branch_index',
      mode: res.mode,
      matches: res.matches,
      totalCount: res.totalCount,
      note: res.mode === 'github_code_search'
        ? 'Default-branch index only, not a search at verificationRef. Read the candidate path with ariq_read_file at verificationRef before citing it. An empty index result does not establish absence at that commit.'
        : res.note ?? 'Pinned paths only; no file contents were searched.',
      ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: status !== 'ok' && status !== 'empty' }),
    };
  } catch (error) {
    const status: SourceStatus = error instanceof RequestBudgetError ? 'budget_capped' : error instanceof SourceRateLimitedError ? 'rate_limited' : 'failed';
    scope.addGap(`Code search failed for ${repo}: ${error instanceof Error ? error.message : 'error'}`);
    const quotaSnapshot = quotaFor(status === 'rate_limited');
    const continuation = status === 'rate_limited' || status === 'budget_capped'
      ? createContinuationCheckpoint({
          reason:
            status === 'rate_limited'
              ? classifyRateLimitReason(
                  error instanceof Error ? error.message : undefined,
                  error instanceof SourceRateLimitedError ? error.kind : undefined,
                )
              : 'ariq_session_budget',
          ...(error instanceof SourceRateLimitedError && error.resetAt ? { retryAfter: error.resetAt.toISOString() } : {}),
          sessionId: input.sessionId,
          depth: budget.depth,
          ...(resolvedSha ? { completed: { repo, pinnedCommitSha: resolvedSha } } : {}),
          remaining: { tool: 'ariq_search_code', repo, query: check.sanitizedQuery, ref: resolvedSha ?? requestedRef },
        })
      : undefined;
    return { status, repo, pinnedCommitSha: null, mode: 'none', matches: [], totalCount: 0, ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}), ...(continuation ? { continuation } : {}), gaps: scope.gaps, budget: budget.snapshotForCall(scope, { includeSessionGaps: true }) };
  } finally {
    clearTimeout(timer);
  }
}
