/**
 * Lists repository tree entries at a pinned commit SHA (optional pathPrefix filter).
 */

import type { BudgetTracker, CallBudgetSnapshot } from '../domain/budget.ts';
import { classifyRateLimitReason, createContinuationCheckpoint, type ContinuationCheckpoint } from '../domain/continuation.ts';
import type { SourceStatus } from '../domain/evidence.ts';
import { parseRepoName, sanitizeGitRef, sanitizeRepoPath } from '../domain/repo-name.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import { emitDeepQuotaPreflight } from './quota-preflight.ts';
import { SourceRateLimitedError, type GitHubQuotaSnapshot, type RepositorySource, type TreeEntry } from './ports/repository-source.ts';

const DEFAULT_MAX_ENTRIES = 200;

export interface ListTreeResult {
  status: SourceStatus;
  repo: string;
  pinnedCommitSha: string | null;
  pathPrefix: string;
  entries: TreeEntry[];
  truncated: boolean;
  githubQuota?: GitHubQuotaSnapshot;
  continuation?: ContinuationCheckpoint;
  gaps: string[];
  budget: CallBudgetSnapshot;
}

export async function listTree(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; ref?: string; pathPrefix?: string; maxEntries?: number; sessionId?: string },
): Promise<ListTreeResult> {
  return deps.budget.withActiveSpan(() => runListTree(deps, input));
}

async function runListTree(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; ref?: string; pathPrefix?: string; maxEntries?: number; sessionId?: string },
): Promise<ListTreeResult> {
  const { source, budget } = deps;
  const scope = budget.beginCall();
  budget.consumeToolCall();
  const repo = parseRepoName(input.repo);
  const requestedRef = input.ref ? sanitizeGitRef(input.ref) : 'HEAD';
  const pathPrefix = input.pathPrefix ? sanitizeRepoPath(input.pathPrefix) : '';
  const maxEntries = Math.max(1, Math.min(500, input.maxEntries ?? DEFAULT_MAX_ENTRIES));
  const limitArgs = input.maxEntries !== undefined ? { maxEntries } : {};

  if (!budget.canMakeRequest(1, scope)) {
    const continuation = createContinuationCheckpoint({
      reason: 'ariq_session_budget',
      sessionId: input.sessionId,
      depth: budget.depth,
      remaining: { tool: 'ariq_list_tree', repo, ref: requestedRef, ...(pathPrefix ? { pathPrefix } : {}), ...limitArgs },
    });
    return { status: 'budget_capped', repo, pinnedCommitSha: null, pathPrefix, entries: [], truncated: false, continuation, gaps: scope.gaps, budget: budget.snapshotForCall(scope, { includeSessionGaps: true }) };
  }

  const preflight = emitDeepQuotaPreflight(source, budget, scope, 'repo');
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
        remaining: { tool: 'ariq_list_tree', repo, ref, ...(pathPrefix ? { pathPrefix } : {}), ...limitArgs },
      });
      return { status: 'budget_capped', repo, pinnedCommitSha: ref, pathPrefix, entries: [], truncated: false, ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}), continuation, gaps: scope.gaps, budget: budget.snapshotForCall(scope, { includeSessionGaps: true }) };
    }

    const treeRes = await runMetered(budget, scope, controller.signal, (opts) =>
      source.tree(repo, ref, true, opts),
    );
    const filtered = pathPrefix
      ? treeRes.entries.filter((entry) => entry.path === pathPrefix || entry.path.startsWith(`${pathPrefix}/`))
      : treeRes.entries;
    const entries = filtered.slice(0, maxEntries);
    const truncated = treeRes.truncated || filtered.length > maxEntries;
    if (truncated) {
      scope.addGap(`Tree listing for ${repo}@${ref} truncated at ${entries.length} entries (total matched: ${filtered.length}).`);
    }

    const quotaSnapshot = quotaFor();
    return {
      status: entries.length === 0 ? (treeRes.truncated ? 'failed' : 'empty') : 'ok',
      repo,
      pinnedCommitSha: ref,
      pathPrefix,
      entries,
      truncated,
      ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope),
    };
  } catch (error) {
    const status: SourceStatus = error instanceof RequestBudgetError ? 'budget_capped' : error instanceof SourceRateLimitedError ? 'rate_limited' : 'failed';
    scope.addGap(`Tree listing failed for ${repo}: ${error instanceof Error ? error.message : 'error'}`);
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
          remaining: { tool: 'ariq_list_tree', repo, ref: resolvedSha ?? requestedRef, ...(pathPrefix ? { pathPrefix } : {}), ...limitArgs },
        })
      : undefined;
    return { status, repo, pinnedCommitSha: null, pathPrefix, entries: [], truncated: false, ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}), ...(continuation ? { continuation } : {}), gaps: scope.gaps, budget: budget.snapshotForCall(scope, { includeSessionGaps: true }) };
  } finally {
    clearTimeout(timer);
  }
}
