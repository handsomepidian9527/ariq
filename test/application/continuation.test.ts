import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import { listTree } from '../../src/application/list-tree.ts';
import { SourceNotPublicError, SourceRateLimitedError, type RepositorySource } from '../../src/application/ports/repository-source.ts';
import { projectReadReceipt, readFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';

const SHA = 'b'.repeat(40);
const REPO = 'acme/resume-demo';
const RESET_AT = new Date('2026-12-25T15:00:00.000Z');
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function makeSource(overrides: Partial<RepositorySource> = {}): RepositorySource {
  return {
    isAuthenticated: false,
    authMode: 'unauthenticated',
    search: async (q, _p, opts) => {
      opts?.onHttpRequest?.();
      return [{
        name: `acme/${q.replace(/\s+/g, '-')}`,
        url: `https://github.com/acme/${q.replace(/\s+/g, '-')}`,
        description: q,
        stars: 1,
        pushedAt: '2026-12-20T00:00:00Z',
        license: 'MIT',
        topics: [],
        archived: false,
        language: 'TypeScript',
        defaultBranch: 'main',
      }];
    },
    repository: async (repo, opts) => {
      opts?.onHttpRequest?.();
      return {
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
      };
    },
    resolveCommitSha: async (_repo, _ref, opts) => {
      opts?.onHttpRequest?.();
      return SHA;
    },
    activity: async (_r, _s, _o, opts) => {
      opts?.onHttpRequest?.();
      return { commitsLast90Days: 1, latestRelease: null, openIssuesAndPrs: 0 };
    },
    readme: async () => null,
    tree: async (_r, _ref, _rec, opts) => {
      opts?.onHttpRequest?.();
      return { entries: [{ path: 'src/index.ts', type: 'blob', size: 16 }], truncated: false };
    },
    file: async (_r, _p, _ref, _max, opts) => {
      opts?.onHttpRequest?.();
      return { kind: 'text', text: 'export const ok = true;\n', sizeBytes: 24, truncated: false };
    },
    ciRuns: async (_r, _sha, opts) => {
      opts?.onHttpRequest?.();
      return [];
    },
    searchCode: async (_r, _q, _ref, opts) => {
      opts?.onHttpRequest?.();
      return { mode: 'tree_path_fallback', matches: [], totalCount: 0 };
    },
    ...overrides,
  };
}

const FS_SYNC_AND_CB_WRITERS = [
  'writeFileSync',
  'writeFile',
  'appendFileSync',
  'appendFile',
  'openSync',
  'open',
  'mkdirSync',
  'mkdir',
  'createWriteStream',
  'renameSync',
  'rename',
  'rmSync',
  'rm',
  'unlinkSync',
  'unlink',
  'copyFileSync',
  'copyFile',
  'cpSync',
  'cp',
] as const;

const FS_PROMISE_WRITERS = [
  'writeFile',
  'appendFile',
  'open',
  'mkdir',
  'rename',
  'rm',
  'unlink',
  'copyFile',
  'cp',
] as const;

async function withFsWriteMonitor<T>(fn: () => Promise<T>): Promise<T> {
  const spies: Array<{ name: string; spy: ReturnType<typeof vi.spyOn> }> = [];
  for (const method of FS_SYNC_AND_CB_WRITERS) {
    if (typeof fs[method] === 'function') {
      spies.push({
        name: `fs.${method}`,
        spy: vi.spyOn(fs, method).mockImplementation(() => {
          throw new Error(`Unexpected filesystem write call: fs.${method}`);
        }),
      });
    }
  }
  for (const method of FS_PROMISE_WRITERS) {
    if (typeof fsPromises[method] === 'function') {
      spies.push({
        name: `fs/promises.${method}`,
        spy: vi.spyOn(fsPromises, method).mockImplementation(() => {
          throw new Error(`Unexpected filesystem write call: fs/promises.${method}`);
        }),
      });
    }
  }
  try {
    const result = await fn();
    for (const { name, spy } of spies) {
      expect(spy, `${name} must not be called`).not.toHaveBeenCalled();
    }
    return result;
  } finally {
    for (const { spy } of spies) {
      spy.mockRestore();
    }
  }
}

describe('zero-disk-write continuation checkpoints', () => {
  it('supports searchRepos partial interruption & resume without repeating completed queries or leaking privacy-rejected queries', async () => {
    await withFsWriteMonitor(async () => {
      const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 2 });
      const first = await searchRepos(
        { source: makeSource(), budget },
        { queries: ['alpha', 'beta', 'contact me at user@example.com', 'gamma'], sessionId: 's-1' },
      );

      expect(first.continuation).toMatchObject({
        version: 1,
        reason: 'ariq_session_budget',
        sessionId: 's-1',
        depth: 'standard',
        zeroDiskWrites: true,
        completed: { queries: ['alpha', 'beta'] },
        remaining: { tool: 'ariq_search_repos', queries: ['gamma'] },
      });
      expect(JSON.stringify(first.continuation)).not.toContain('user@example.com');
      expect(first.continuation!.nextStep).toContain('ARIQ session budget');

      // Resume using remaining queries on a higher budget without re-running alpha/beta
      const seen: string[] = [];
      const resumeSource = makeSource({
        search: async (q, _p, opts) => {
          opts?.onHttpRequest?.();
          seen.push(q);
          return [];
        },
      });
      const resumedBudget = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep });
      const resumed = await searchRepos(
        { source: resumeSource, budget: resumedBudget },
        { queries: first.continuation!.remaining.queries!, sessionId: first.continuation!.sessionId },
      );
      expect(seen).toEqual(['gamma']);
      expect(resumed.continuation).toBeUndefined();
    });
  });

  it('distinguishes github_rate_limit with retryAfter in searchRepos and repo tools', async () => {
    const rateLimited = makeSource({
      search: async (_q, _p, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      file: async (_r, _p, _ref, _max, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      tree: async (_r, _ref, _rec, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      searchCode: async (_r, _q, _ref, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
    });

    const sr = await searchRepos({ source: rateLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) }, { queries: ['csv'], sessionId: 'rl-1' });
    expect(sr.continuation).toMatchObject({
      reason: 'github_rate_limit',
      retryAfter: RESET_AT.toISOString(),
      remaining: { tool: 'ariq_search_repos', queries: ['csv'] },
    });

    const rf = await readFile({ source: rateLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) }, { repo: REPO, path: 'src/index.ts', ref: 'main', startLine: 1, endLine: 5, sessionId: 'rl-2' });
    expect(rf.continuation).toMatchObject({
      reason: 'github_rate_limit',
      retryAfter: RESET_AT.toISOString(),
      completed: { repo: REPO, pinnedCommitSha: SHA },
      remaining: { tool: 'ariq_read_file', repo: REPO, path: 'src/index.ts', ref: SHA, startLine: 1, endLine: 5 },
    });

    const lt = await listTree({ source: rateLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) }, { repo: REPO, ref: 'main', pathPrefix: 'src', sessionId: 'rl-3' });
    expect(lt.continuation).toMatchObject({
      reason: 'github_rate_limit',
      completed: { repo: REPO, pinnedCommitSha: SHA },
      remaining: { tool: 'ariq_list_tree', repo: REPO, ref: SHA, pathPrefix: 'src' },
    });

    const sc = await searchCode({ source: rateLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) }, { repo: REPO, query: 'export', ref: 'main', sessionId: 'rl-4' });
    expect(sc.continuation).toMatchObject({
      reason: 'github_rate_limit',
      completed: { repo: REPO, pinnedCommitSha: SHA },
      remaining: { tool: 'ariq_search_code', repo: REPO, query: 'export', ref: SHA },
    });

    const ins = await inspectRepo({ source: rateLimited, budget: new BudgetTracker('quick', { ...DEPTH_PRESETS.quick }) }, { repo: REPO, ref: 'main', sessionId: 'rl-5' });
    expect(ins.continuation).toMatchObject({
      reason: 'ariq_session_budget',
      remaining: { tool: 'ariq_inspect_repo', repo: REPO, ref: 'main' },
    });
  });

  it('never emits continuation on clean ok, receipt-v1, or SourceNotPublicError failures', async () => {
    const okSource = makeSource();
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
    const sr = await searchRepos({ source: okSource, budget }, { queries: ['csv'] });
    expect(sr.continuation).toBeUndefined();

    const rf = await readFile({ source: okSource, budget }, { repo: REPO, path: 'src/index.ts', ref: SHA, startLine: 1, endLine: 1 });
    expect(rf.continuation).toBeUndefined();
    const receipt = projectReadReceipt(rf);
    expect('continuation' in receipt).toBe(false);

    const hidden = makeSource({
      file: async (_r, _p, _ref, _max, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceNotPublicError();
      },
    });
    const denied = await readFile({ source: hidden, budget }, { repo: REPO, path: 'secret.txt', ref: SHA });
    expect(denied.status).toBe('failed');
    expect(denied.continuation).toBeUndefined();
  });

  it('guarantees zero filesystem write API imports in continuation domain, resumable modules, and MCP server', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modules = [
      'src/domain/continuation.ts',
      'src/application/search-repos.ts',
      'src/application/inspect-repo.ts',
      'src/application/list-tree.ts',
      'src/application/read-file.ts',
      'src/application/search-code.ts',
      'src/infrastructure/mcp/server.ts',
    ];
    for (const rel of modules) {
      const code = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(code, `${rel} must not import node:fs`).not.toMatch(/from\s+['"](?:node:)?fs(?:\/promises)?['"]/);
      expect(code, `${rel} must not call writeFile*`).not.toMatch(/\bwriteFile(?:Sync)?\s*\(/);
    }
  });

  it('intercepts any attempted absolute-path fs write and confirms all 5 interrupted tools perform zero writes', async () => {
    // Meta-check: monitor rejects an injected absolute-path write without touching disk.
    await expect(
      withFsWriteMonitor(async () => {
        fs.writeFileSync('/tmp/ariq-should-never-be-written.txt', 'canary');
      }),
    ).rejects.toThrow(/Unexpected filesystem write call: fs\.writeFileSync/);

    const rateLimited = makeSource({
      search: async (_q, _p, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      activity: async (_r, _s, _o, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      tree: async (_r, _ref, _rec, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      file: async (_r, _p, _ref, _max, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
      searchCode: async (_r, _q, _ref, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
    });
    await withFsWriteMonitor(async () => {
      const budget = () => new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
      await searchRepos({ source: rateLimited, budget: budget() }, { queries: ['csv'], sessionId: 'z-1' });
      await inspectRepo({ source: rateLimited, budget: budget() }, { repo: REPO, ref: SHA, sessionId: 'z-2' });
      await listTree({ source: rateLimited, budget: budget() }, { repo: REPO, ref: SHA, sessionId: 'z-3' });
      await readFile({ source: rateLimited, budget: budget() }, { repo: REPO, path: 'src/index.ts', ref: SHA, sessionId: 'z-4' });
      await searchCode({ source: rateLimited, budget: budget() }, { repo: REPO, query: 'export', ref: SHA, sessionId: 'z-5' });
    });
  });

  it('preserves tool options (perQuery, maxEntries, maxLines, readmeMode, includeCi) and valid deep nextStep', async () => {
    const budgetCapped = new BudgetTracker('deep', { ...DEPTH_PRESETS.deep, maxRequests: 0 });
    const sr = await searchRepos(
      { source: makeSource(), budget: budgetCapped },
      { queries: ['csv'], perQuery: 20, sessionId: 'opt-1' },
    );
    expect(sr.continuation?.remaining).toMatchObject({ tool: 'ariq_search_repos', queries: ['csv'], perQuery: 20 });
    expect(sr.continuation?.nextStep).not.toContain('depth=a fresh');
    expect(sr.continuation?.nextStep).toContain('fresh sessionId');

    const lt = await listTree(
      { source: makeSource(), budget: budgetCapped },
      { repo: REPO, ref: SHA, pathPrefix: 'src', maxEntries: 15, sessionId: 'opt-2' },
    );
    expect(lt.continuation?.remaining).toMatchObject({ tool: 'ariq_list_tree', maxEntries: 15, pathPrefix: 'src' });

    const rf = await readFile(
      { source: makeSource(), budget: budgetCapped },
      { repo: REPO, path: 'src/index.ts', ref: SHA, startLine: 10, endLine: 20, maxLines: 50, sessionId: 'opt-3' },
    );
    expect(rf.continuation?.remaining).toMatchObject({ tool: 'ariq_read_file', startLine: 10, endLine: 20, maxLines: 50 });

    const ins = await inspectRepo(
      { source: makeSource(), budget: budgetCapped },
      { repo: REPO, ref: SHA, readmeMode: 'full', includeCi: true, sessionId: 'opt-4' },
    );
    expect(ins.continuation?.remaining).toMatchObject({ tool: 'ariq_inspect_repo', readmeMode: 'full', includeCi: true });
  });

  it('emits github_secondary_rate_limit without PAT recommendation across tools and handles relaxed retry interruption', async () => {
    const secondary = makeSource({
      searchCode: async (_r, _q, _ref, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub secondary rate limit reached');
      },
    });
    const sc = await searchCode(
      { source: secondary, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, query: 'export', ref: SHA, sessionId: 'sec-1' },
    );
    expect(sc.continuation).toMatchObject({
      reason: 'github_secondary_rate_limit',
      retryAfter: RESET_AT.toISOString(),
    });
    expect(sc.continuation?.nextStep).toContain('never switches tokens');
    expect(sc.continuation?.nextStep).not.toContain('PAT');

    // Empty primary query -> relaxed retry rate-limited
    const relaxedLimited = makeSource({
      search: async (q, _p, opts) => {
        opts?.onHttpRequest?.();
        if (q.split(/\s+/).length <= 3) {
          throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
        }
        return [];
      },
    });
    const sr = await searchRepos(
      { source: relaxedLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { queries: ['alpha beta gamma delta epsilon'], relaxEmpty: true, perQuery: 15, sessionId: 'rel-1' },
    );
    expect(sr.continuation).toMatchObject({
      reason: 'github_rate_limit',
      retryAfter: RESET_AT.toISOString(),
      remaining: { tool: 'ariq_search_repos', queries: ['alpha beta gamma'], perQuery: 15 },
    });

    // Secondary rate limit on relaxed retry and on inspectRepo subrequest
    const relaxedSecondary = makeSource({
      search: async (q, _p, opts) => {
        opts?.onHttpRequest?.();
        if (q.split(/\s+/).length <= 3) {
          throw new SourceRateLimitedError(RESET_AT, 'GitHub secondary rate limit reached');
        }
        return [];
      },
    });
    const srSec = await searchRepos(
      { source: relaxedSecondary, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { queries: ['alpha beta gamma delta epsilon'], relaxEmpty: true, sessionId: 'rel-sec' },
    );
    expect(srSec.continuation?.reason).toBe('github_secondary_rate_limit');
    expect(srSec.continuation?.nextStep).not.toContain('PAT');

    const inspectSecondary = makeSource({
      activity: async (_r, _s, _o, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub secondary rate limit reached');
      },
    });
    const insSec = await inspectRepo(
      { source: inspectSecondary, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, ref: SHA, includeCi: false, sessionId: 'ins-sec' },
    );
    expect(insSec.continuation?.reason).toBe('github_secondary_rate_limit');
    expect(insSec.continuation?.nextStep).not.toContain('PAT');
  });

  it('tracks inspectRepo caught subrequest interruptions with retryAfter and targets leaf tool when only tree failed', async () => {
    const actLimited = makeSource({
      activity: async (_r, _s, _o, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
    });
    const insAct = await inspectRepo(
      { source: actLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, ref: SHA, includeCi: false, sessionId: 'ins-1' },
    );
    expect(insAct.continuation).toMatchObject({
      reason: 'github_rate_limit',
      retryAfter: RESET_AT.toISOString(),
      completed: { repo: REPO, pinnedCommitSha: SHA },
      remaining: { tool: 'ariq_inspect_repo', repo: REPO, ref: SHA, pendingSubtasks: ['activity'] },
    });

    const treeLimited = makeSource({
      tree: async (_r, _ref, _rec, opts) => {
        opts?.onHttpRequest?.();
        throw new SourceRateLimitedError(RESET_AT, 'GitHub rate limit reached');
      },
    });
    const insTree = await inspectRepo(
      { source: treeLimited, budget: new BudgetTracker('standard', { ...DEPTH_PRESETS.standard }) },
      { repo: REPO, ref: SHA, includeCi: false, sessionId: 'ins-2' },
    );
    expect(insTree.continuation).toMatchObject({
      reason: 'github_rate_limit',
      retryAfter: RESET_AT.toISOString(),
      completed: { repo: REPO, pinnedCommitSha: SHA },
      remaining: { tool: 'ariq_list_tree', repo: REPO, ref: SHA },
    });
  });
});
