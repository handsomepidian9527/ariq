import { describe, expect, it } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import { readFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { SourceRateLimitedError } from '../../src/application/ports/repository-source.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';

const NOW = Math.floor(Date.now() / 1000) * 1000;
const RESET_EPOCH = Math.floor(NOW / 1000) + 3600;
const SHA = 'a'.repeat(40);
const REPO = 'acme/quota-demo';

function hdrs(limit: number, remaining: number, used: number, resource: string, reset = RESET_EPOCH): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-ratelimit-limit': String(limit),
    'x-ratelimit-remaining': String(remaining),
    'x-ratelimit-used': String(used),
    'x-ratelimit-resource': resource,
    'x-ratelimit-reset': String(reset),
  };
}

describe('GitHub quota header tracking and deep-mode preflight', () => {
  it('tracks anonymous/authenticated core, search, and code_search buckets separately with zero extra requests', async () => {
    let calls = 0;
    let anonExhausted = false;
    const source = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (input, init) => {
        calls += 1;
        const { pathname } = new URL(String(input));
        const auth = new Headers(init?.headers).has('Authorization');
        if (pathname === '/search/repositories') {
          return new Response(JSON.stringify({ items: [] }), { status: 200, headers: hdrs(30, 27, 3, 'search') });
        }
        if (pathname === '/search/code') {
          return new Response(JSON.stringify({ total_count: 0, items: [] }), { status: 200, headers: hdrs(10, 8, 2, 'code_search') });
        }
        if (pathname === `/repos/${REPO}` && !auth && anonExhausted) {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: hdrs(60, 0, 60, 'core') });
        }
        if (pathname === `/repos/${REPO}` && auth) {
          return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public' }), { status: 200, headers: hdrs(5000, 4990, 10, 'core') });
        }
        return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public' }), { status: 200, headers: hdrs(60, 42, 18, 'core') });
      },
    });

    await source.search('csv', 5);
    await source.repository(REPO);
    await source.searchCode(REPO, 'csv', SHA);
    anonExhausted = true;
    await source.repository(REPO);

    const snap = source.getQuotaSnapshot();
    expect(snap.authMode).toBe('authenticated');
    expect(snap.buckets.authenticated_search).toMatchObject({ limit: 30, remaining: 27, used: 3 });
    expect(snap.buckets.anonymous_core).toMatchObject({ limit: 60, remaining: 0, used: 60 });
    expect(snap.buckets.authenticated_code_search).toMatchObject({ limit: 10, remaining: 8, used: 2 });
    expect(snap.buckets.authenticated_core).toMatchObject({ limit: 5000, remaining: 4990, used: 10 });
    // Exact request count: 1 search + 1 anon repo + 3 code search + 1 anon 403 + 1 auth fallback repo
    expect(calls).toBe(7);

    // Anonymous source tracks anonymous_search separately
    const anon = new GitHubRestSource({
      token: null,
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: hdrs(10, 6, 4, 'search') }),
    });
    await anon.search('csv', 5);
    expect(anon.getQuotaSnapshot().buckets.anonymous_search).toMatchObject({ limit: 10, remaining: 6, used: 4 });
  });

  it('distinguishes secondary rate limits from primary quota and ARIQ session budgets without switching tokens', async () => {
    const authFlags: boolean[] = [];
    const source = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (_url, init) => {
        authFlags.push(new Headers(init?.headers).has('Authorization'));
        return new Response(
          JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }),
          { status: 403, headers: { 'retry-after': '45', 'x-ratelimit-remaining': '50', 'x-ratelimit-resource': 'core' } },
        );
      },
    });

    const err = await source.repository(REPO).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(SourceRateLimitedError);
    const rle = err as SourceRateLimitedError;
    expect(rle.kind).toBe('secondary');
    expect(rle.bucket).toBe('anonymous_core');
    expect(rle.message).toContain('secondary rate limit');
    expect(rle.message).toContain('will not switch tokens');
    expect(authFlags).toEqual([false]);
    expect(source.getQuotaSnapshot().buckets.anonymous_core?.secondaryLimitedUntil).toBe(new Date(NOW + 45_000).toISOString());

    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 0 });
    expect(budget.canMakeRequest(1)).toBe(false);
    expect(budget.snapshot().gaps.join(' ')).toContain('ARIQ session budget cap, not a GitHub API rate limit');
  });

  it('emits deep-mode preflight warning once for anonymous deep without blocking or sending extra HTTP calls', async () => {
    let calls = 0;
    const source = new GitHubRestSource({
      token: null,
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async () => {
        calls += 1;
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: hdrs(10, 9, 1, 'search') });
      },
    });

    const quickBudget = new BudgetTracker('quick', { ...DEPTH_PRESETS.quick });
    const q = await searchRepos({ source, budget: quickBudget }, { queries: ['csv'] });
    expect(q.gaps.join(' ')).not.toContain('Deep mode preflight');
    expect(q.githubQuota).toBeUndefined();

    const deepBudget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
    const d1 = await searchRepos({ source, budget: deepBudget }, { queries: ['csv'] });
    expect(d1.gaps.join(' ')).toContain('Deep mode preflight');
    expect(d1.gaps.join(' ')).toContain('ARIQ_ANONYMOUS=1');
    expect(d1.githubQuota?.authMode).toBe('unauthenticated');
    expect(calls).toBe(2); // zero extra requests for preflight

    // Should not repeat warning in the same session
    const d2 = await searchRepos({ source, budget: deepBudget }, { queries: ['json'] });
    expect(d2.gaps.join(' ')).not.toContain('Deep mode preflight');
    expect(d2.githubQuota).toBeUndefined();
  });

  it('warns in authenticated deep mode when observed core, search, or code_search quota is low', async () => {
    const source = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (input, init) => {
        const { pathname } = new URL(String(input));
        const auth = new Headers(init?.headers).has('Authorization');
        if (pathname === '/search/repositories') {
          return new Response(JSON.stringify({ items: [] }), { status: 200, headers: hdrs(30, 1, 29, 'search') });
        }
        if (pathname === '/search/code') {
          return new Response(JSON.stringify({ total_count: 0, items: [] }), { status: 200, headers: hdrs(10, 0, 10, 'code_search') });
        }
        if (pathname === `/repos/${REPO}` && !auth) {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: hdrs(60, 0, 60, 'core') });
        }
        if (pathname === `/repos/${REPO}` && auth) {
          return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public', default_branch: 'main' }), { status: 200, headers: hdrs(5000, 10, 4990, 'core') });
        }
        return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public', default_branch: 'main' }), { status: 200, headers: hdrs(5000, 10, 4990, 'core') });
      },
    });

    // Seed passive quota observations via normal calls
    await source.search('seed', 5);
    await source.searchCode(REPO, 'seed', SHA);

    const budget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
    const s = await searchRepos({ source, budget }, { queries: ['csv'] });
    expect(s.gaps.join(' ')).toContain('authenticated_core remaining (10)');
    expect(s.gaps.join(' ')).toContain('authenticated_search remaining is low (1)');
    expect(s.githubQuota?.buckets.authenticated_search?.remaining).toBe(1);

    const c = await searchCode({ source, budget }, { repo: REPO, query: 'csv', ref: SHA });
    expect(c.gaps.join(' ')).toContain('authenticated_code_search remaining is 0');
    expect(c.githubQuota?.buckets.authenticated_code_search?.remaining).toBe(0);

    // Dedicated fresh-budget checks for inspectRepo and readFile (including missing early return and rate-limited subrequest)
    const freshInspectBudget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
    const ins = await inspectRepo({ source, budget: freshInspectBudget }, { repo: REPO, ref: SHA });
    expect(ins.repo).toBe(REPO);
    expect(ins.gaps.join(' ')).toContain('authenticated_core remaining (10)');
    expect(ins.githubQuota?.buckets.authenticated_core?.remaining).toBe(10);

    const freshReadBudget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
    const rf = await readFile({ source, budget: freshReadBudget }, { repo: REPO, path: 'README.md', ref: SHA });
    expect(rf.repo).toBe(REPO);
    expect(rf.gaps.join(' ')).toContain('authenticated_core remaining (10)');
    expect(rf.githubQuota?.buckets.authenticated_core?.remaining).toBe(10);

    // Non-rate-limited missing file early return still carries githubQuota when preflight warned
    const missingSource = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (input, init) => {
        const { pathname } = new URL(String(input));
        const auth = new Headers(init?.headers).has('Authorization');
        if (pathname === `/repos/${REPO}` && !auth) {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: hdrs(60, 0, 60, 'core') });
        }
        if (pathname === `/repos/${REPO}` && auth) {
          return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public' }), { status: 200, headers: hdrs(5000, 5, 4995, 'core') });
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: hdrs(5000, 4, 4996, 'core') });
      },
    });
    await missingSource.repository(REPO);
    const missingRes = await readFile({ source: missingSource, budget: new BudgetTracker('deep', { ...DEPTH_PRESETS.deep }) }, { repo: REPO, path: 'nope.txt', ref: SHA });
    expect(missingRes.status).toBe('empty');
    expect(missingRes.gaps.join(' ')).toContain('authenticated_core remaining (5)');
    // Post-read visibility confirmation in releaseIfPublic runs after the 404, so the latest header reports 5
    expect(missingRes.githubQuota?.buckets.authenticated_core?.remaining).toBe(5);

    // Caught rate-limited activity subrequest still attaches githubQuota even when preflight did not warn
    const activityLimitedSource = new GitHubRestSource({
      token: null,
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (input) => {
        const { pathname } = new URL(String(input));
        if (pathname.endsWith('/commits')) {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: hdrs(60, 0, 60, 'core') });
        }
        if (pathname === `/repos/${REPO}`) {
          return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public', default_branch: 'main' }), { status: 200, headers: hdrs(60, 55, 5, 'core') });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: hdrs(60, 54, 6, 'core') });
      },
    });
    const actRes = await inspectRepo(
      { source: activityLimitedSource, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, ref: SHA, includeCi: false },
    );
    expect(actRes.gaps.join(' ')).toContain('Activity lookup rate limited');
    expect(actRes.githubQuota?.buckets.anonymous_core?.remaining).toBeDefined();
  });

  it('ignores out-of-range X-RateLimit-Reset values without failing successful responses', async () => {
    const source = new GitHubRestSource({
      token: null,
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async () => new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-limit': '10',
          'x-ratelimit-remaining': '9',
          'x-ratelimit-used': '1',
          'x-ratelimit-resource': 'search',
          'x-ratelimit-reset': '999999999999999',
        },
      }),
    });

    const out = await source.search('csv', 5);
    expect(out).toEqual([]);
    expect(source.getQuotaSnapshot().buckets.anonymous_search).toMatchObject({ limit: 10, remaining: 9, resetAt: null });
  });

  it('ignores expired quota resetAt observations and surfaces active anonymous secondary pauses in deep preflight', async () => {
    const expiredReset = Math.floor((Date.now() - 60_000) / 1000);
    const expiredSource = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => Date.now(), sleep: async () => {} },
      fetch: async () => new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: hdrs(30, 0, 30, 'search', expiredReset),
      }),
    });
    await expiredSource.search('seed', 5);
    const expiredRes = await searchRepos(
      { source: expiredSource, budget: new BudgetTracker('deep', { ...DEPTH_PRESETS.deep }) },
      { queries: ['csv'] },
    );
    expect(expiredRes.gaps.join(' ')).not.toContain('authenticated_search remaining is low');

    const nowMs = NOW;
    const anonSecondary = new GitHubRestSource({
      token: null,
      version: 'fixture',
      clock: { now: () => nowMs, sleep: async () => {} },
      fetch: async () => new Response(
        JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }),
        { status: 403, headers: { 'retry-after': '60', 'x-ratelimit-resource': 'search' } },
      ),
    });
    await anonSecondary.search('seed', 5).catch(() => {});
    const budget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
    const scope = budget.beginCall();
    const { emitDeepQuotaPreflight } = await import('../../src/application/quota-preflight.ts');
    const pre = emitDeepQuotaPreflight(anonSecondary, budget, scope, 'search', nowMs);
    expect(pre.warned).toBe(true);
    expect(scope.gaps.join(' ')).toContain('secondary rate-limit pause is active for anonymous_search');
  });
});
