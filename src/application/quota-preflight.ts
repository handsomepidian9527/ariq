/**
 * Zero-HTTP-request Deep-mode quota preflight warnings.
 * Reads only passively observed `X-RateLimit-*` response headers from the active source.
 * Never blocks anonymous use, never performs extra network requests, and never fabricates unobserved counts.
 */

import type { BudgetTracker, CallScope } from '../domain/budget.ts';
import type { GitHubQuotaSnapshot, QuotaBucketKey, QuotaBucketState, RepositorySource } from './ports/repository-source.ts';

export type PreflightKind = 'search' | 'repo' | 'code_search';

function isBucketActive(state: QuotaBucketState | undefined, nowMs: number): state is QuotaBucketState {
  if (!state) return false;
  if (!state.resetAt) return true;
  const resetMs = Date.parse(state.resetAt);
  return !Number.isFinite(resetMs) || resetMs > nowMs;
}

export function emitDeepQuotaPreflight(
  source: RepositorySource,
  budget: BudgetTracker,
  scope: CallScope,
  kind: PreflightKind,
  nowMs: number = Date.now(),
): { warned: boolean; snapshot?: GitHubQuotaSnapshot } {
  if (budget.depth !== 'deep') {
    return { warned: false };
  }
  const snapshot = source.getQuotaSnapshot?.();
  let warned = false;

  if (!source.isAuthenticated) {
    const anonCore = isBucketActive(snapshot?.buckets.anonymous_core, nowMs)
      ? snapshot?.buckets.anonymous_core
      : undefined;
    const lowOrUnauth = anonCore?.remaining !== null && anonCore?.remaining !== undefined
      ? ` Observed anonymous_core remaining: ${anonCore.remaining}${anonCore.resetAt ? ` (resets at ${anonCore.resetAt})` : ''}.`
      : '';
    if (budget.shouldEmitHint('deepQuotaPreflight:unauth')) {
      scope.addGap(
        `Deep mode preflight: depth="deep" allows up to ${budget.limits.maxRequests} requests/session, while anonymous GitHub Core quota is 60 req/hr per IP (Search: 10 req/min).${lowOrUnauth} Consider a public-only read-only Fine-grained PAT (remove ARIQ_ANONYMOUS=1 and restart) to reduce mid-research interruptions.`,
      );
      warned = true;
    }
  } else if (snapshot) {
    const core = snapshot.buckets.authenticated_core;
    if (
      isBucketActive(core, nowMs) &&
      core.remaining !== null &&
      core.remaining < budget.remainingRequests() &&
      budget.shouldEmitHint('deepQuotaPreflight:authenticated_core_low')
    ) {
      scope.addGap(
        `Deep mode preflight: observed authenticated_core remaining (${core.remaining}) is below remaining ARIQ session request budget (${budget.remainingRequests()})${core.resetAt ? `; resets at ${core.resetAt}` : ''}.`,
      );
      warned = true;
    }

    if (kind === 'search') {
      const search = snapshot.buckets.authenticated_search;
      if (
        isBucketActive(search, nowMs) &&
        search.remaining !== null &&
        search.remaining <= 2 &&
        budget.shouldEmitHint('deepQuotaPreflight:authenticated_search_low')
      ) {
        scope.addGap(
          `Deep mode preflight: observed authenticated_search remaining is low (${search.remaining})${search.resetAt ? `; resets at ${search.resetAt}` : ''}.`,
        );
        warned = true;
      }
    }

    if (kind === 'code_search') {
      const codeSearch = snapshot.buckets.authenticated_code_search;
      if (
        isBucketActive(codeSearch, nowMs) &&
        codeSearch.remaining === 0 &&
        budget.shouldEmitHint('deepQuotaPreflight:authenticated_code_search_zero')
      ) {
        scope.addGap(
          `Deep mode preflight: observed authenticated_code_search remaining is 0${codeSearch.resetAt ? `; resets at ${codeSearch.resetAt}` : ''}.`,
        );
        warned = true;
      }
    }
  }

  if (snapshot) {
    const relevantBuckets: QuotaBucketKey[] = !source.isAuthenticated
      ? kind === 'search'
        ? ['anonymous_search', 'anonymous_core']
        : ['anonymous_core']
      : kind === 'search'
        ? ['authenticated_search', 'authenticated_core']
        : kind === 'code_search'
          ? ['authenticated_code_search', 'authenticated_core']
          : ['anonymous_core', 'authenticated_core'];

    for (const key of relevantBuckets) {
      const state = snapshot.buckets[key];
      if (!state?.secondaryLimitedUntil) continue;
      const untilMs = Date.parse(state.secondaryLimitedUntil);
      if (Number.isFinite(untilMs) && untilMs > nowMs && budget.shouldEmitHint(`deepQuotaPreflight:secondary:${key}`)) {
        scope.addGap(
          `Deep mode preflight: GitHub secondary rate-limit pause is active for ${key} until ${state.secondaryLimitedUntil}. ARIQ will not switch tokens to bypass secondary limits.`,
        );
        warned = true;
      }
    }
  }

  return { warned, ...(warned && snapshot ? { snapshot } : {}) };
}
