import { describe, expect, it } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import {
  SourceNotPublicError,
  SourceRateLimitedError,
  type RepositorySource,
} from '../../src/application/ports/repository-source.ts';
import { readFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';

const SHA = 'a'.repeat(40);
const REPO = 'acme/alpha5-demo';

function makeInspectStub(readmeImpl: RepositorySource['readme']): RepositorySource {
  return {
    isAuthenticated: false,
    authMode: 'unauthenticated',
    search: async () => [],
    repository: async (repo) => ({
      name: repo,
      url: `https://github.com/${repo}`,
      description: 'Demo',
      stars: 1,
      pushedAt: '2026-12-20T00:00:00Z',
      license: 'MIT',
      topics: [],
      archived: false,
      language: 'TypeScript',
      defaultBranch: 'main',
      openIssuesAndPrs: 0,
    }),
    resolveCommitSha: async () => SHA,
    activity: async () => ({ commitsLast90Days: 1, latestRelease: null, openIssuesAndPrs: 0 }),
    readme: readmeImpl,
    tree: async () => ({ entries: [{ path: 'src/index.ts', type: 'blob', size: 10 }], truncated: false }),
    file: async () => ({ kind: 'missing' }),
    ciRuns: async () => [],
    searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
  };
}

describe('alpha.5 follow-up fixes', () => {
  describe('inspectRepo README status & accurate progressiveDisclosureHint', () => {
    it('reports readmeStatus="omitted" by default (readmeMode="none")', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await inspectRepo({ source: makeInspectStub(async () => null), budget }, { repo: REPO });
      expect(res.readmeStatus).toBe('omitted');
      expect(res.progressiveDisclosureHint).toContain('readmeMode="none"');
    });

    it('reports readmeStatus="missing" instead of blaming readmeMode="none"', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await inspectRepo(
        { source: makeInspectStub(async () => null), budget },
        { repo: REPO, readmeMode: 'excerpt' },
      );
      expect(res.readmeStatus).toBe('missing');
      expect(res.progressiveDisclosureHint).not.toContain('readmeMode="none"');
      expect(res.progressiveDisclosureHint).toContain('No readable public text README');
      expect(res.gaps.join(' ')).toContain('No readable public text README');
    });

    it('reports readmeStatus="rate_limited" when README lookup is rate limited', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await inspectRepo(
        {
          source: makeInspectStub(async () => {
            throw new SourceRateLimitedError(null, 'GitHub rate limit reached');
          }),
          budget,
        },
        { repo: REPO, readmeMode: 'full' },
      );
      expect(res.readmeStatus).toBe('rate_limited');
      expect(res.progressiveDisclosureHint).not.toContain('readmeMode="none"');
      expect(res.progressiveDisclosureHint).toMatch(/rate limits/i);
    });

    it('reports readmeStatus="failed" when README lookup throws an error', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await inspectRepo(
        {
          source: makeInspectStub(async () => {
            throw new SourceNotPublicError();
          }),
          budget,
        },
        { repo: REPO, readmeMode: 'excerpt' },
      );
      expect(res.readmeStatus).toBe('failed');
      expect(res.progressiveDisclosureHint).not.toContain('readmeMode="none"');
      expect(res.progressiveDisclosureHint).toContain('README could not be fetched');
    });

    it('reports readmeStatus="budget_capped" when byte/file budget blocks README', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxFilesRead: 0 });
      const res = await inspectRepo(
        { source: makeInspectStub(async () => ({ text: '# Hi', path: 'README.md', truncated: false })), budget },
        { repo: REPO, readmeMode: 'excerpt' },
      );
      expect(res.readmeStatus).toBe('budget_capped');
      expect(res.progressiveDisclosureHint).not.toContain('readmeMode="none"');
      expect(res.progressiveDisclosureHint).toMatch(/budget/i);
    });

    it('reports readmeStatus="budget_capped" when duration timer aborts README fetch', async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxDurationMs: 200 });
      const source = makeInspectStub(async (_repo, _ref, _maxBytes, opts) => {
        return await new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => {
            reject(new Error('GitHub request timed out or was cancelled'));
          });
        });
      });
      const res = await inspectRepo({ source, budget }, { repo: REPO, readmeMode: 'excerpt' });
      expect(res.readmeStatus).toBe('budget_capped');
      expect(res.progressiveDisclosureHint).not.toContain('readmeMode="none"');
      expect(res.progressiveDisclosureHint).toMatch(/budget/i);
    });
  });

  describe('readFile 404 visibility-race retry', () => {
    it('retries once and returns file content when repo becomes public between 404 and visibility check', async () => {
      let isPublic = false;
      const seen: string[] = [];
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input, init) => {
          const { pathname } = new URL(String(input));
          const auth = new Headers(init?.headers).has('Authorization');
          seen.push(`${auth ? 'auth' : 'anon'}:${pathname}`);
          if (pathname === `/repos/${REPO}` && !auth) {
            isPublic = true;
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          if (!isPublic) {
            return Response.json({ message: 'Not Found' }, { status: 404 });
          }
          const text = 'hello public world';
          return Response.json({
            type: 'file',
            path: 'README.md',
            size: text.length,
            encoding: 'base64',
            content: Buffer.from(text).toString('base64'),
          });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await readFile({ source, budget }, { repo: REPO, path: 'README.md', ref: SHA });
      expect(res.status).toBe('ok');
      expect(res.content).toContain('hello public world');
      expect(seen).toEqual([
        `anon:/repos/${REPO}/contents/README.md`,
        `anon:/repos/${REPO}`,
        `anon:/repos/${REPO}/contents/README.md`,
      ]);
      expect(budget.snapshot().used.requestsMade).toBe(3);
    });

    it('fails closed as unavailable (never empty) if repo flips private -> public -> private before retry', async () => {
      let step = 0;
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input) => {
          step += 1;
          const { pathname } = new URL(String(input));
          if (step === 1) return Response.json({ message: 'Not Found' }, { status: 404 });
          if (step === 2 && pathname === `/repos/${REPO}`) {
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          // Step 3: retry /contents -> 404; Step 4: post-retry /repos -> 404 (repo became unavailable again)
          return Response.json({ message: 'Not Found' }, { status: 404 });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await readFile({ source, budget }, { repo: REPO, path: 'secret.txt', ref: SHA });
      expect(res.status).toBe('failed');
      expect(res.content).toBeNull();
      expect(res).not.toHaveProperty('note');
      expect(res.gaps.join(' ')).toContain('Repository not available');
      expect(budget.snapshot().used.requestsMade).toBe(4);
    });

    it('reports empty only after confirming visibility following a still-anonymous retry 404', async () => {
      const seen: string[] = [];
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input, init) => {
          const { pathname } = new URL(String(input));
          const auth = new Headers(init?.headers).has('Authorization');
          seen.push(`${auth ? 'auth' : 'anon'}:${pathname}`);
          if (pathname === `/repos/${REPO}`) {
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          return Response.json({ message: 'Not Found' }, { status: 404 });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await readFile({ source, budget }, { repo: REPO, path: 'absent.ts', ref: SHA });
      expect(res.status).toBe('empty');
      expect(res.note).toBe('File not found at this commit.');
      expect(seen).toEqual([
        `anon:/repos/${REPO}/contents/absent.ts`,
        `anon:/repos/${REPO}`,
        `anon:/repos/${REPO}/contents/absent.ts`,
        `anon:/repos/${REPO}`,
      ]);
      expect(budget.snapshot().used.requestsMade).toBe(4);
    });

    it('respects tight maxRequests=2 and maxRequests=3 budgets without falsely reporting missing file', async () => {
      for (const maxRequests of [2, 3]) {
        let calls = 0;
        const source = new GitHubRestSource({
          token: 'synthetic-token',
          version: 'fixture',
          fetch: async (input) => {
            calls += 1;
            const { pathname } = new URL(String(input));
            if (pathname === `/repos/${REPO}`) {
              return Response.json({ full_name: REPO, private: false, visibility: 'public' });
            }
            return Response.json({ message: 'Not Found' }, { status: 404 });
          },
        });
        const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests });
        const res = await readFile({ source, budget }, { repo: REPO, path: 'absent.ts', ref: SHA });
        expect(calls).toBe(maxRequests);
        expect(res.status).toBe('budget_capped');
        expect(res).not.toHaveProperty('note');
      }
    });

    it('reports rate_limited (never empty, no token switch) when post-retry visibility check hits a secondary limit', async () => {
      let step = 0;
      const authFlags: boolean[] = [];
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input, init) => {
          step += 1;
          authFlags.push(new Headers(init?.headers).has('Authorization'));
          const { pathname } = new URL(String(input));
          if (step === 2 && pathname === `/repos/${REPO}`) {
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          if (step === 4 && pathname === `/repos/${REPO}`) {
            return Response.json(
              { message: 'You have exceeded a secondary rate limit.' },
              { status: 403, headers: { 'retry-after': '30' } },
            );
          }
          return Response.json({ message: 'Not Found' }, { status: 404 });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await readFile({ source, budget }, { repo: REPO, path: 'absent.ts', ref: SHA });
      expect(res.status).toBe('rate_limited');
      expect(res).not.toHaveProperty('note');
      expect(authFlags).toEqual([false, false, false, false]);
    });
  });

  describe('searchCode repository consistency (including renames)', () => {
    it('accepts case-insensitive canonical renamed repository full_name and discards stale old-name match', async () => {
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input) => {
          const { pathname } = new URL(String(input));
          if (pathname === '/repos/old-org/old-name') {
            return Response.json({ full_name: 'new-org/new-name', private: false, visibility: 'public' });
          }
          return Response.json({
            total_count: 2,
            items: [
              { path: 'a.ts', html_url: 'https://github.com/new-org/new-name/blob/main/a.ts', repository: { full_name: 'NEW-ORG/New-Name', private: false } },
              { path: 'b.ts', html_url: 'https://github.com/old-org/old-name/blob/main/b.ts', repository: { full_name: 'OLD-ORG/old-name', private: false } },
            ],
          });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await searchCode({ source, budget }, { repo: 'old-org/old-name', query: 'foo', ref: SHA });
      expect(res.status).toBe('partial');
      expect(res.matches.map((m) => m.path)).toEqual(['a.ts']);
      expect(res.totalCount).toBe(1);
      expect(res.gaps.join(' ')).toContain('Discarded 1 code-search match(es)');
      expect(res.gaps.join(' ')).not.toContain('GitHub timed out');
    });

    it('drops public matches from unrelated repositories and marks result partial without echoing foreign name', async () => {
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input) => {
          const { pathname } = new URL(String(input));
          if (pathname === `/repos/${REPO}`) {
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          return Response.json({
            total_count: 99,
            items: [
              { path: 'good.ts', html_url: 'https://github.com/acme/alpha5-demo/blob/main/good.ts', repository: { full_name: REPO, private: false } },
              { path: 'bad.ts', html_url: 'https://github.com/other/foreign/blob/main/bad.ts', repository: { full_name: 'other/foreign', private: false } },
              { path: 'missing-name.ts', html_url: 'https://github.com/x/y/blob/main/z.ts', repository: { private: false } },
            ],
          });
        },
      });
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      const res = await searchCode({ source, budget }, { repo: REPO, query: 'foo', ref: SHA });
      expect(res.status).toBe('partial');
      expect(res.matches.map((m) => m.path)).toEqual(['good.ts']);
      expect(res.totalCount).toBe(1);
      expect(res.gaps.join(' ')).toContain('Discarded 2 code-search match(es)');
      expect(res.gaps.join(' ')).not.toContain('GitHub timed out');
      expect(JSON.stringify(res)).not.toContain('other/foreign');
    });

    it('still throws SourceNotPublicError if any foreign match is non-public', async () => {
      const source = new GitHubRestSource({
        token: 'synthetic-token',
        version: 'fixture',
        fetch: async (input) => {
          const { pathname } = new URL(String(input));
          if (pathname === `/repos/${REPO}`) {
            return Response.json({ full_name: REPO, private: false, visibility: 'public' });
          }
          return Response.json({
            total_count: 1,
            items: [{ path: 'x.ts', repository: { full_name: 'other/secret', private: true } }],
          });
        },
      });
      await expect(source.searchCode(REPO, 'foo', SHA)).rejects.toThrow(SourceNotPublicError);
    });
  });
});
