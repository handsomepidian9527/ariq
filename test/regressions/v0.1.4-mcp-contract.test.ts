import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHandoff } from '../../src/application/build-handoff.ts';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import { listTree } from '../../src/application/list-tree.ts';
import type { RepositorySource } from '../../src/application/ports/repository-source.ts';
import { projectReadReceipt, readFile as readRepoFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';

const SHA = '1111111111111111111111111111111111111111';

function makeSource(): RepositorySource {
  return {
    isAuthenticated: false,
    authMode: 'unauthenticated',
    search: async () => [
      {
        name: 'acme/contract-demo',
        url: 'https://github.com/acme/contract-demo',
        description: 'Contract test repo',
        stars: 10,
        pushedAt: '2026-12-10T00:00:00Z',
        license: 'MIT',
        topics: ['mcp'],
        archived: false,
        language: 'TypeScript',
        defaultBranch: 'main',
      },
    ],
    repository: async (repo) => ({
      name: repo,
      url: `https://github.com/${repo}`,
      description: 'Repo',
      stars: 10,
      pushedAt: '2026-12-10T00:00:00Z',
      license: 'NOASSERTION',
      topics: ['mcp'],
      archived: false,
      language: 'TypeScript',
      defaultBranch: 'main',
      openIssuesAndPrs: 0,
    }),
    resolveCommitSha: async () => SHA,
    activity: async () => ({ commitsLast90Days: 2, latestRelease: null, openIssuesAndPrs: 0 }),
    readme: async () => null,
    tree: async () => ({
      entries: [
        { path: 'LICENSE', type: 'blob', size: 32 },
        { path: 'src/index.ts', type: 'blob', size: 48 },
      ],
      truncated: false,
    }),
    file: async (_repo, path) => {
      if (path === 'LICENSE') {
        const text = 'MIT License\nCopyright 2026 Acme\n';
        return { kind: 'text', text, sizeBytes: text.length, truncated: false };
      }
      const text = 'export const x = 1;\nexport const y = 2;\n';
      return { kind: 'text', text, sizeBytes: text.length, truncated: false };
    },
    ciRuns: async () => [],
    searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
  };
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listFilesRecursive(full)));
    } else if (e.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('v0.1.4 MCP metadata schema contract tests', () => {
  it('enforces call-scoped metadata contract across all 5 budget-bearing MCP tool handlers', async () => {
    const source = makeSource();
    const budget = new BudgetTracker('standard', DEPTH_PRESETS.standard);

    // 1. First call (searchRepos): emits budget.limits, never emits budget.gaps, records unauth gap
    const s = await searchRepos({ source, budget }, { queries: ['contract'] });
    expect('gaps' in s.budget).toBe(false);
    expect(s.budget.limits).toEqual(DEPTH_PRESETS.standard);
    expect(s.budget.sessionGapCount).toBe(s.gaps.length);
    expect(s.budget.priorGapCount).toBe(0);
    expect(s.gaps.some((g) => /unauthenticated/i.test(g))).toBe(true);

    // 2. inspectRepo: omits unchanged budget.limits, top-level gaps contains ONLY this call's gaps (NOASSERTION, not search unauth)
    const ins = await inspectRepo({ source, budget }, { repo: 'acme/contract-demo' });
    expect('gaps' in ins.budget).toBe(false);
    expect(ins.budget.limits).toBeUndefined();
    expect(ins.gaps.some((g) => /NOASSERTION/i.test(g))).toBe(true);
    expect(ins.gaps.some((g) => /unauthenticated/i.test(g))).toBe(false);
    expect(ins.budget.priorGapCount).toBe(s.gaps.length);
    expect(ins.budget.sessionGapCount).toBe(budget.getSessionGaps().length);

    // 3. listTree (clean): omits limits, empty current-call gaps, non-zero priorGapCount
    const tree = await listTree({ source, budget }, { repo: 'acme/contract-demo', ref: SHA });
    expect('gaps' in tree.budget).toBe(false);
    expect(tree.budget.limits).toBeUndefined();
    expect(tree.gaps).toEqual([]);
    expect(tree.budget.priorGapCount).toBe(budget.getSessionGaps().length);

    // 4. readFile (clean): omits limits, empty current-call gaps, projects cleanly to receipt-v1
    const rf = await readRepoFile({ source, budget }, { repo: 'acme/contract-demo', path: 'src/index.ts', ref: SHA, startLine: 1, endLine: 2 });
    expect('gaps' in rf.budget).toBe(false);
    expect(rf.budget.limits).toBeUndefined();
    expect(rf.gaps).toEqual([]);
    expect(rf.budget.priorGapCount).toBe(budget.getSessionGaps().length);
    const rcpt = projectReadReceipt(rf) as Record<string, unknown>;
    expect(Object.keys(rcpt).sort()).toEqual([
      'content',
      'evidenceType',
      'format',
      'permalink',
      'pinnedCommitSha',
      'status',
    ]);
    expect('budget' in rcpt).toBe(false);
    expect('gaps' in rcpt).toBe(false);

    // 5. searchCode (unauth fallback): omits limits, never emits budget.gaps, emits current-call fallback gap only
    const sc = await searchCode({ source, budget }, { repo: 'acme/contract-demo', query: 'export', ref: SHA });
    expect('gaps' in sc.budget).toBe(false);
    expect(sc.budget.limits).toBeUndefined();
    expect(sc.gaps.some((g) => /NOASSERTION/i.test(g))).toBe(false);

    // 6. Depth change (standard -> deep) MUST re-emit budget.limits
    budget.updateLimits('deep', DEPTH_PRESETS.deep);
    const rfDeep = await readRepoFile({ source, budget }, { repo: 'acme/contract-demo', path: 'src/index.ts', ref: SHA, startLine: 1, endLine: 2 });
    expect(rfDeep.budget.limits).toEqual(DEPTH_PRESETS.deep);
    expect('gaps' in rfDeep.budget).toBe(false);

    // 7. Budget-capped response MUST include full deduplicated budget.sessionGaps
    budget.updateLimits('quick', DEPTH_PRESETS.quick);
    const capped = await readRepoFile({ source, budget }, { repo: 'acme/contract-demo', path: 'src/index.ts', ref: SHA, startLine: 1, endLine: 2 });
    expect(capped.status).toBe('budget_capped');
    expect('gaps' in capped.budget).toBe(false);
    expect(capped.budget.limits).toEqual(DEPTH_PRESETS.quick);
    expect(Array.isArray(capped.budget.sessionGaps) && capped.budget.sessionGaps.length > 0).toBe(true);
    expect(capped.budget.sessionGaps).toEqual(budget.getSessionGaps());

    // 8. Legacy internal domain API BudgetTracker.snapshot() remains intact
    const legacy = budget.snapshot();
    expect(legacy.limits).toEqual(DEPTH_PRESETS.quick);
    expect(legacy.gaps).toEqual(budget.getSessionGaps());
  });

  it('enforces ariq_build_handoff default vs validateOnly schema contract', () => {
    const base = {
      oneLineConclusion: 'Contract check.',
      depth: 'standard' as const,
      goalAndConstraints: 'Verify output keys.',
      sourcesCheckedAndMissing: ['Mocked source'],
      candidatesAndReusableParts: [],
      overlookedToolsOrMethods: [],
      excludedOptionsAndReasons: [],
      unverifiedRisksAndMinimalExperiments: [],
      recommendedOrderAcceptanceAndDecisions: [],
    };
    const full = buildHandoff(base);
    expect(Object.keys(full).sort()).toEqual(['markdown', 'oneLineConclusion', 'warnings']);

    const val = buildHandoff({ ...base, validateOnly: true });
    expect(Object.keys(val).sort()).toEqual(['depth', 'valid', 'warningCount', 'warnings']);
  });

  it('confirms all 3-platform skills and rules have zero dependency on budget.gaps or budget.limits', async () => {
    const root = resolve(process.cwd());
    const dirs = [
      join(root, 'skills'),
      join(root, 'integrations/antigravity/ariq/skills'),
      join(root, 'integrations/antigravity/ariq/rules'),
    ];
    let scanned = 0;
    for (const dir of dirs) {
      for (const file of await listFilesRecursive(dir)) {
        const text = await readFile(file, 'utf8');
        scanned += 1;
        expect(text, `Legacy budget.gaps ref in ${file}`).not.toMatch(/budget\.gaps\b/);
        expect(text, `Legacy budget.limits ref in ${file}`).not.toMatch(/budget\.limits\b/);
        expect(text, `Cumulative gaps requirement in ${file}`).not.toMatch(/cumulative.{0,20}gaps/i);
      }
    }
    expect(scanned).toBeGreaterThanOrEqual(20);
  });
});
