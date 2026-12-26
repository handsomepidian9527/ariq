import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import { listTree } from '../../src/application/list-tree.ts';
import { SourceRateLimitedError, type RepositorySource } from '../../src/application/ports/repository-source.ts';
import { projectReadReceipt, readFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
// @ts-expect-error JS CLI
import { manage, parseAgyMcpListMatch } from '../../scripts/scoped-manager.mjs';

const SHA = 'c'.repeat(40);
const REPO = 'acme/integration-demo';
const NOW = Math.floor(Date.now() / 1000) * 1000;
const RESET_EPOCH = Math.floor(NOW / 1000) + 3600;
const RESET_AT = new Date(RESET_EPOCH * 1000);
const tmpDirs: string[] = [];

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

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

function makeTypedSecondarySource(): RepositorySource {
  const err = () => new SourceRateLimitedError(RESET_AT, 'Slow down.', { kind: 'secondary', bucket: 'authenticated_core' });
  return {
    isAuthenticated: true,
    authMode: 'authenticated',
    getQuotaSnapshot: () => ({
      authMode: 'authenticated',
      buckets: {
        authenticated_core: {
          limit: 5000,
          remaining: 4,
          used: 4996,
          resetAt: RESET_AT.toISOString(),
          observedAt: new Date(NOW).toISOString(),
          secondaryLimitedUntil: RESET_AT.toISOString(),
        },
        authenticated_search: {
          limit: 30,
          remaining: 1,
          used: 29,
          resetAt: RESET_AT.toISOString(),
          observedAt: new Date(NOW).toISOString(),
        },
        authenticated_code_search: {
          limit: 10,
          remaining: 0,
          used: 10,
          resetAt: RESET_AT.toISOString(),
          observedAt: new Date(NOW).toISOString(),
        },
      },
    }),
    search: async (_q, _p, opts) => {
      opts?.onHttpRequest?.();
      throw err();
    },
    repository: async (repo, opts) => {
      opts?.onHttpRequest?.();
      return {
        name: repo,
        url: `https://github.com/${repo}`,
        description: 'Demo',
        stars: 2,
        pushedAt: '2026-12-20T00:00:00Z',
        license: 'MIT',
        topics: [],
        archived: false,
        language: 'TypeScript',
        defaultBranch: 'main',
        openIssuesAndPrs: 0,
      };
    },
    resolveCommitSha: async (_r, _ref, opts) => {
      opts?.onHttpRequest?.();
      return SHA;
    },
    activity: async (_r, _s, _o, opts) => {
      opts?.onHttpRequest?.();
      throw err();
    },
    readme: async () => null,
    tree: async (_r, _ref, _rec, opts) => {
      opts?.onHttpRequest?.();
      throw err();
    },
    file: async (_r, _p, _ref, _max, opts) => {
      opts?.onHttpRequest?.();
      throw err();
    },
    ciRuns: async (_r, _sha, opts) => {
      opts?.onHttpRequest?.();
      return [];
    },
    searchCode: async (_r, _q, _ref, opts) => {
      opts?.onHttpRequest?.();
      throw err();
    },
  };
}

describe('Cross-PR integration reliability (#29 + #30 + #31 + #32 + #33)', () => {
  it('#29 + #32: tracks anonymous vs authenticated core quota cleanly across 404 retry and fail-closed race', async () => {
    let anonRemaining = 2;
    let step = 0;
    const source = new GitHubRestSource({
      token: 'synthetic-token',
      version: 'fixture',
      clock: { now: () => NOW, sleep: async () => {} },
      fetch: async (input, init) => {
        step += 1;
        const { pathname } = new URL(String(input));
        const auth = new Headers(init?.headers).has('Authorization');
        if (!auth && anonRemaining === 0) {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
            status: 403,
            headers: hdrs(60, 0, 60, 'core'),
          });
        }
        if (!auth) anonRemaining -= 1;
        // First call: anonymous 404 -> step 2: anonymous /repos public -> step 3: anonymous 404 (exhausts anon) -> step 4: anon 403 then auth /repos 404
        if (step === 2 && pathname === `/repos/${REPO}`) {
          return new Response(JSON.stringify({ full_name: REPO, private: false, visibility: 'public' }), {
            status: 200,
            headers: hdrs(60, anonRemaining, 60 - anonRemaining, 'core'),
          });
        }
        if (auth && pathname === `/repos/${REPO}`) {
          return new Response(JSON.stringify({ message: 'Not Found' }), {
            status: 404,
            headers: hdrs(5000, 4999, 1, 'core'),
          });
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: hdrs(60, anonRemaining, 60 - anonRemaining, 'core'),
        });
      },
    });

    const res = await readFile(
      { source, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, path: 'secret.txt', ref: SHA },
    );
    expect(res.status).toBe('failed');
    expect(res).not.toHaveProperty('note');
    expect(res.gaps.join(' ')).toContain('Repository not available');
    const snap = source.getQuotaSnapshot();
    expect(snap.buckets.anonymous_core?.remaining).toBe(0);
    expect(snap.buckets.authenticated_core?.remaining).toBe(4999);
  });

  it('#30 + #33: budget-skipped relaxed retry discloses gap/sessionGaps AND returns actionable continuation', async () => {
    const source: RepositorySource = {
      isAuthenticated: false,
      authMode: 'unauthenticated',
      search: async (_q, _p, opts) => {
        opts?.onHttpRequest?.();
        return [];
      },
      repository: async () => { throw new Error('unused'); },
      resolveCommitSha: async () => SHA,
      activity: async () => ({ commitsLast90Days: 0, latestRelease: null, openIssuesAndPrs: 0 }),
      readme: async () => null,
      tree: async () => ({ entries: [], truncated: false }),
      file: async () => ({ kind: 'missing' }),
      ciRuns: async () => [],
      searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
    };

    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 });
    const res = await searchRepos(
      { source, budget },
      { queries: ['alpha beta gamma delta epsilon'], relaxEmpty: true, perQuery: 15, sessionId: 'int-30-33' },
    );

    expect(res.gaps.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(res.budget.sessionGaps?.join(' ')).toContain('request budget exhausted');
    expect(res.continuation).toMatchObject({
      reason: 'ariq_session_budget',
      sessionId: 'int-30-33',
      completed: { queries: ['alpha beta gamma delta epsilon'] },
      remaining: {
        tool: 'ariq_search_repos',
        queries: ['alpha beta gamma'],
        pendingRelaxedRetries: [
          {
            originalQuery: 'alpha beta gamma delta epsilon',
            query: 'alpha beta gamma',
            droppedTerms: ['delta', 'epsilon'],
          },
        ],
        relaxEmpty: false,
        perQuery: 15,
      },
    });
  });

  it('preserves relaxEmpty semantics and distinguishes unexecuted originals from relaxed retries (Finding 1)', async () => {
    const emptySource: RepositorySource = {
      isAuthenticated: false,
      authMode: 'unauthenticated',
      search: async (_q, _p, opts) => {
        opts?.onHttpRequest?.();
        return [];
      },
      repository: async () => { throw new Error('unused'); },
      resolveCommitSha: async () => SHA,
      activity: async () => ({ commitsLast90Days: 0, latestRelease: null, openIssuesAndPrs: 0 }),
      readme: async () => null,
      tree: async () => ({ entries: [], truncated: false }),
      file: async () => ({ kind: 'missing' }),
      ciRuns: async () => [],
      searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
    };

    // Mixed: first 5-word query ran and returned empty (relaxed retry skipped due to budget);
    // second 5-word query was never executed due to budget.
    const mixed = await searchRepos(
      { source: emptySource, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 }) },
      { queries: ['alpha beta gamma delta epsilon', 'one two three four five'], relaxEmpty: true, sessionId: 'f1-mixed' },
    );
    expect(mixed.continuation?.completed?.queries).toEqual(['alpha beta gamma delta epsilon']);
    expect(mixed.continuation?.remaining).toMatchObject({
      tool: 'ariq_search_repos',
      relaxEmpty: true,
      pendingOriginalQueries: ['one two three four five'],
      pendingRelaxedRetries: [
        {
          originalQuery: 'alpha beta gamma delta epsilon',
          query: 'alpha beta gamma',
          droppedTerms: ['delta', 'epsilon'],
        },
      ],
      queries: ['one two three four five', 'alpha beta gamma'],
    });

    // When only original unexecuted queries remain with relaxEmpty: false, preserve false.
    const noRelax = await searchRepos(
      { source: emptySource, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 }) },
      { queries: ['alpha beta gamma delta epsilon', 'one two three four five'], relaxEmpty: false, sessionId: 'f1-false' },
    );
    expect(noRelax.continuation?.remaining).toMatchObject({
      relaxEmpty: false,
      pendingOriginalQueries: ['one two three four five'],
    });
    expect(noRelax.continuation?.remaining.pendingRelaxedRetries).toBeUndefined();

    // Resuming a relaxed-only checkpoint with remaining.queries & relaxEmpty: false never re-shortens or re-runs original.
    const seen: string[] = [];
    const resumeSource: RepositorySource = {
      ...emptySource,
      search: async (q, _p, opts) => {
        opts?.onHttpRequest?.();
        seen.push(q);
        return [];
      },
    };
    const relaxedOnly = await searchRepos(
      { source: emptySource, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 }) },
      { queries: ['alpha beta gamma delta epsilon'], relaxEmpty: true, sessionId: 'f1-only' },
    );
    expect(relaxedOnly.continuation?.remaining.relaxEmpty).toBe(false);
    await searchRepos(
      { source: resumeSource, budget: new BudgetTracker('deep', { ...DEPTH_PRESETS.deep }) },
      {
        queries: relaxedOnly.continuation!.remaining.queries!,
        relaxEmpty: relaxedOnly.continuation!.remaining.relaxEmpty,
      },
    );
    expect(seen).toEqual(['alpha beta gamma']);
  });

  it('merges simultaneous primary and secondary rate limits using secondary reason and LATEST retryAfter (Finding 2)', async () => {
    const T30 = new Date(NOW + 30_000);
    const T120 = new Date(NOW + 120_000);
    const T3600 = new Date(NOW + 3_600_000);

    const makeBase = (overrides: Partial<RepositorySource>): RepositorySource => ({
      isAuthenticated: true,
      authMode: 'authenticated',
      search: async (_q, _p, opts) => { opts?.onHttpRequest?.(); return []; },
      repository: async (repo, opts) => {
        opts?.onHttpRequest?.();
        return {
          name: repo, url: `https://github.com/${repo}`, description: 'd', stars: 1,
          pushedAt: '2026-12-20T00:00:00Z', license: 'MIT', topics: [], archived: false,
          language: 'TS', defaultBranch: 'main', openIssuesAndPrs: 0,
        };
      },
      resolveCommitSha: async () => SHA,
      activity: async () => ({ commitsLast90Days: 0, latestRelease: null, openIssuesAndPrs: 0 }),
      readme: async () => null,
      tree: async () => ({ entries: [], truncated: false }),
      file: async () => ({ kind: 'missing' }),
      ciRuns: async () => [],
      searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
      ...overrides,
    });

    // searchRepos: primary T+30s vs secondary T+120s -> secondary, T+120s
    const s1 = makeBase({
      search: async (q, _p, opts) => {
        opts?.onHttpRequest?.();
        throw q === 'p'
          ? new SourceRateLimitedError(T30, 'primary', { kind: 'primary' })
          : new SourceRateLimitedError(T120, 'secondary', { kind: 'secondary' });
      },
    });
    const r1 = await searchRepos(
      { source: s1, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { queries: ['p', 's'] },
    );
    expect(r1.continuation?.reason).toBe('github_secondary_rate_limit');
    expect(r1.continuation?.retryAfter).toBe(T120.toISOString());
    expect(r1.continuation?.nextStep).not.toContain('PAT');

    // searchRepos: primary T+3600s vs secondary T+30s -> secondary, T+3600s (never suggest earlier retry!)
    const s2 = makeBase({
      search: async (q, _p, opts) => {
        opts?.onHttpRequest?.();
        throw q === 'p'
          ? new SourceRateLimitedError(T3600, 'primary', { kind: 'primary' })
          : new SourceRateLimitedError(T30, 'secondary', { kind: 'secondary' });
      },
    });
    const r2 = await searchRepos(
      { source: s2, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { queries: ['p', 's'] },
    );
    expect(r2.continuation?.reason).toBe('github_secondary_rate_limit');
    expect(r2.continuation?.retryAfter).toBe(T3600.toISOString());

    // inspectRepo: concurrent secondary T+30s then primary T+3600s -> secondary, T+3600s
    const s3 = makeBase({
      activity: async (_r, _s, _o, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(T30, 'sec', { kind: 'secondary' });
      },
      tree: async (_r, _ref, _rec, opts) => {
        opts?.onHttpRequest?.();
        await new Promise((res) => setTimeout(res, 15));
        throw new SourceRateLimitedError(T3600, 'pri', { kind: 'primary' });
      },
    });
    const r3 = await inspectRepo(
      { source: s3, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, ref: SHA, includeCi: false },
    );
    expect(r3.continuation?.reason).toBe('github_secondary_rate_limit');
    expect(r3.continuation?.retryAfter).toBe(T3600.toISOString());
    expect(r3.continuation?.nextStep).not.toContain('PAT');
  });

  it('#30 + #31 + #32: editMcpJsonConfig install + legacy Windows receipt + doctor githubAuth & CLI drift safety', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ariq-int-30-32-'));
    tmpDirs.push(root);
    const canary = 'ghp_INTCANARYSECRET00000000000000';
    const prevTok = process.env.ARIQ_GITHUB_TOKEN;
    process.env.ARIQ_GITHUB_TOKEN = canary;
    try {
      await manage({ action: 'install', host: 'codex', scope: 'project', root });
      const receiptPath = path.join(root, '.ariq-local', 'codex', 'receipt.json');
      const original = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
      const legacyFiles: Record<string, string> = {};
      for (const [k, v] of Object.entries(original.files as Record<string, string>)) {
        legacyFiles[k.replace(/\//g, '\\')] = v;
      }
      fs.writeFileSync(receiptPath, JSON.stringify({ ...original, files: legacyFiles }) + '\n');

      const doc = await manage({ action: 'doctor', host: 'codex', scope: 'project', root });
      expect(doc.skillInstalled).toBe('verified');
      expect(doc.githubAuth).toMatchObject({
        mode: 'anonymous',
        forcedAnonymousBy: 'mcp_config',
        shadowedCredentialSources: ['env:ARIQ_GITHUB_TOKEN'],
      });
      expect(JSON.stringify(doc)).not.toContain(canary);
      expect(parseAgyMcpListMatch('ariq stdio enabled "/bin"/node server.mjs\n', { command: '/bin/node', args: ['server.mjs'] })).toBe(false);
    } finally {
      if (prevTok === undefined) delete process.env.ARIQ_GITHUB_TOKEN;
      else process.env.ARIQ_GITHUB_TOKEN = prevTok;
    }
  });

  it('#32 + #33: emits githubQuota AND typed github_secondary_rate_limit continuation together with zero fs writes', async () => {
    const source = makeTypedSecondarySource();
    const writeSyncSpy = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw new Error('Unexpected fs.writeFileSync');
    });
    const writeAsyncSpy = vi.spyOn(fsPromises, 'writeFile').mockImplementation(() => {
      throw new Error('Unexpected fs/promises.writeFile');
    });
    try {
      const mkBudget = () => new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });

      const sr = await searchRepos({ source, budget: mkBudget() }, { queries: ['csv'], sessionId: 'c1' });
      expect(sr.githubQuota?.buckets.authenticated_search?.remaining).toBe(1);
      expect(sr.continuation?.reason).toBe('github_secondary_rate_limit');
      expect(sr.continuation?.nextStep).not.toContain('PAT');

      const ins = await inspectRepo({ source, budget: mkBudget() }, { repo: REPO, ref: SHA, includeCi: false, sessionId: 'c2' });
      expect(ins.githubQuota?.buckets.authenticated_core?.remaining).toBe(4);
      expect(ins.continuation?.reason).toBe('github_secondary_rate_limit');
      expect(ins.continuation?.remaining.pendingSubtasks).toEqual(['activity', 'topLevelTree']);

      const lt = await listTree({ source, budget: mkBudget() }, { repo: REPO, ref: SHA, maxEntries: 10, sessionId: 'c3' });
      expect(lt.githubQuota?.buckets.authenticated_core?.remaining).toBe(4);
      expect(lt.continuation?.reason).toBe('github_secondary_rate_limit');
      expect(lt.continuation?.remaining.maxEntries).toBe(10);

      const rf = await readFile({ source, budget: mkBudget() }, { repo: REPO, path: 'src/index.ts', ref: SHA, maxLines: 20, sessionId: 'c4' });
      expect(rf.githubQuota?.buckets.authenticated_core?.remaining).toBe(4);
      expect(rf.continuation?.reason).toBe('github_secondary_rate_limit');
      expect(rf.continuation?.remaining.maxLines).toBe(20);
      expect('format' in projectReadReceipt(rf)).toBe(false);

      const sc = await searchCode({ source, budget: mkBudget() }, { repo: REPO, query: 'csv', ref: SHA, sessionId: 'c5' });
      expect(sc.githubQuota?.buckets.authenticated_code_search?.remaining).toBe(0);
      expect(sc.continuation?.reason).toBe('github_secondary_rate_limit');

      expect(writeSyncSpy).not.toHaveBeenCalled();
      expect(writeAsyncSpy).not.toHaveBeenCalled();
    } finally {
      writeSyncSpy.mockRestore();
      writeAsyncSpy.mockRestore();
    }
  });
});
