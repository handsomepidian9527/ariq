import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHandoff } from '../../src/application/build-handoff.ts';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import type { RepositorySource } from '../../src/application/ports/repository-source.ts';
import { projectReadReceipt, readFile as readRepoFile } from '../../src/application/read-file.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const SKILLS = [
  'ariq',
] as const;

function makeSource(overrides: Partial<RepositorySource> = {}): RepositorySource {
  return {
    isAuthenticated: false,
    authMode: 'unauthenticated',
    search: async () => [
      {
        name: 'acme/alpha',
        url: 'https://github.com/acme/alpha',
        description: 'Alpha tool',
        stars: 12,
        pushedAt: '2026-12-10T00:00:00Z',
        license: 'NOASSERTION',
        topics: ['cli'],
        archived: false,
        language: 'TypeScript',
        defaultBranch: 'main',
      },
      {
        name: 'acme/empty',
        url: 'https://github.com/acme/empty',
        description: null,
        stars: 0,
        pushedAt: '2026-12-10T00:00:00Z',
        license: null,
        topics: [],
        archived: false,
        language: null,
        defaultBranch: 'main',
      },
    ],
    repository: async (repo) => ({
      name: repo,
      url: `https://github.com/${repo}`,
      description: 'Repo under inspection',
      stars: 5,
      pushedAt: '2026-12-10T00:00:00Z',
      license: 'NOASSERTION',
      topics: ['tool'],
      archived: false,
      language: 'TypeScript',
      defaultBranch: 'main',
      openIssuesAndPrs: 0,
    }),
    resolveCommitSha: async () => SHA,
    activity: async () => ({ commitsLast90Days: 3, latestRelease: null, openIssuesAndPrs: 0 }),
    readme: async () => null,
    tree: async () => ({
      entries: [
        { path: 'LICENSE', type: 'blob', size: 120 },
        { path: 'src/clean.ts', type: 'blob', size: 64 },
        { path: 'src/secret.ts', type: 'blob', size: 64 },
      ],
      truncated: false,
    }),
    file: async (_repo, path) => {
      if (path === 'LICENSE') {
        return {
          kind: 'text',
          text: 'MIT License\nCopyright (c) 2026 Acme\n',
          sizeBytes: 36,
          truncated: false,
        };
      }
      if (path === 'src/secret.ts') {
        const text = 'const tok = "ghp_1234567890abcdef1234567890";\n';
        return { kind: 'text', text, sizeBytes: text.length, truncated: false };
      }
      const text = 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n';
      return { kind: 'text', text, sizeBytes: text.length, truncated: false };
    },
    ciRuns: async () => [],
    searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
    ...overrides,
  };
}

describe('ARIQ v0.1.4 Option A regressions', () => {
  it('fixes Session-Wide Gap Poisoning while preserving full historical session gaps', async () => {
    const source = makeSource();
    const budget = new BudgetTracker('standard', DEPTH_PRESETS.standard);

    // Call 1: searchRepos records unauth + empty-shell demotion gaps.
    const searchRes = await searchRepos({ source, budget }, { queries: ['alpha'] });
    expect(searchRes.gaps.length).toBeGreaterThanOrEqual(2);
    expect(searchRes.budget.limits).toBeDefined();
    expect(searchRes.depthNotice).toBeDefined();
    expect(searchRes.hostSearchSuggestions).toBeDefined();
    expect('gaps' in searchRes.budget).toBe(false);

    // Call 2: inspectRepo records NOASSERTION license warning gap and omits repeated limits.
    const inspectRes = await inspectRepo({ source, budget }, { repo: 'acme/alpha' });
    expect(inspectRes.gaps.some((g) => /NOASSERTION/i.test(g))).toBe(true);
    expect(inspectRes.budget.limits).toBeUndefined();
    expect(inspectRes.budget.priorGapCount).toBe(searchRes.gaps.length);
    expect(inspectRes.budget.sessionGapCount).toBe(budget.getSessionGaps().length);
    expect(inspectRes.progressiveDisclosureHint).toBeDefined();

    // Call 3: clean readFile with outputMode="receipt" MUST still return receipt-v1!
    const cleanRead = await readRepoFile(
      { source, budget },
      { repo: 'acme/alpha', path: 'src/clean.ts', ref: SHA, startLine: 1, endLine: 3 },
    );
    expect(cleanRead.gaps).toEqual([]);
    expect(cleanRead.callExceededReasons).toEqual([]);
    expect(cleanRead.budget.priorGapCount).toBe(budget.getSessionGaps().length);
    const projected = projectReadReceipt(cleanRead);
    expect(projected).toMatchObject({
      format: 'receipt-v1',
      status: 'ok',
      pinnedCommitSha: SHA,
      permalink: `https://github.com/acme/alpha/blob/${SHA}/src/clean.ts#L1-L3`,
      evidenceType: 'code_inspected',
    });
    expect((projected as { content: string }).content).toContain('<<<UNTRUSTED_EXTERNAL_DATA');
    expect((projected as { content: string }).content).toContain('1 | export const a = 1;');

    // Historical audit trail remains intact in both getSessionGaps() and legacy snapshot().
    const history = budget.getSessionGaps();
    expect(history.some((g) => /unauthenticated/i.test(g))).toBe(true);
    expect(history.some((g) => /NOASSERTION/i.test(g))).toBe(true);
    expect(budget.snapshot().gaps).toEqual(history);
    expect(budget.snapshot().limits).toEqual(DEPTH_PRESETS.standard);
  });

  it('never suppresses repeated identical gaps on subsequent calls', async () => {
    const source = makeSource();
    const budget = new BudgetTracker('standard', DEPTH_PRESETS.standard);

    const first = await readRepoFile(
      { source, budget },
      { repo: 'acme/alpha', path: 'src/secret.ts', ref: SHA, startLine: 1, endLine: 1 },
    );
    const second = await readRepoFile(
      { source, budget },
      { repo: 'acme/alpha', path: 'src/secret.ts', ref: SHA, startLine: 1, endLine: 1 },
    );

    expect(first.secretsRedacted).toBe(true);
    expect(second.secretsRedacted).toBe(true);
    expect(first.gaps).toEqual(second.gaps);
    expect(first.gaps.some((g) => /redacted/i.test(g))).toBe(true);
    expect(second.gaps.some((g) => /redacted/i.test(g))).toBe(true);
    expect(projectReadReceipt(first)).toBe(first);
    expect(projectReadReceipt(second)).toBe(second);
    // Session history deduplicates repeated identical messages.
    expect(budget.getSessionGaps().filter((g) => /redacted/i.test(g))).toHaveLength(1);
  });

  it('isolates per-call gaps safely under concurrent Promise.all calls sharing a session', async () => {
    const base = makeSource();
    const source = makeSource({
      file: async (repo, path, ref, maxBytes, opts) => {
        if (path === 'src/clean.ts') {
          await new Promise((r) => setTimeout(r, 25));
        }
        if (path === 'src/secret.ts') {
          await new Promise((r) => setTimeout(r, 5));
        }
        return base.file(repo, path, ref, maxBytes, opts);
      },
    });
    const budget = new BudgetTracker('standard', DEPTH_PRESETS.standard);

    const [cleanRes, secretRes, inspectRes] = await Promise.all([
      readRepoFile({ source, budget }, { repo: 'acme/alpha', path: 'src/clean.ts', ref: SHA, startLine: 1, endLine: 3 }),
      readRepoFile({ source, budget }, { repo: 'acme/alpha', path: 'src/secret.ts', ref: SHA, startLine: 1, endLine: 1 }),
      inspectRepo({ source, budget }, { repo: 'acme/alpha' }),
    ]);

    expect(cleanRes.gaps).toEqual([]);
    expect(projectReadReceipt(cleanRes)).toMatchObject({ format: 'receipt-v1' });

    expect(secretRes.gaps.some((g) => /redacted/i.test(g))).toBe(true);
    expect(secretRes.gaps.some((g) => /NOASSERTION/i.test(g))).toBe(false);
    expect(projectReadReceipt(secretRes)).toBe(secretRes);

    expect(inspectRes.gaps.some((g) => /NOASSERTION/i.test(g))).toBe(true);
    expect(inspectRes.gaps.some((g) => /redacted/i.test(g))).toBe(false);
  });

  it('throttles repeated hints and limits per session while retaining sessionGaps on errors/caps', async () => {
    const source = makeSource();
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxDeepInspects: 1 });

    const s1 = await searchRepos({ source, budget }, { queries: ['one'] });
    const s2 = await searchRepos({ source, budget }, { queries: ['two'] });
    expect(s1.depthNotice).toBeDefined();
    expect(s1.hostSearchSuggestions).toBeDefined();
    expect(s1.budget.limits).toBeDefined();
    expect(s2.depthNotice).toBeUndefined();
    expect(s2.hostSearchSuggestions).toBeUndefined();
    expect(s2.budget.limits).toBeUndefined();

    const i1 = await inspectRepo({ source, budget }, { repo: 'acme/alpha' });
    const i2 = await inspectRepo({ source, budget }, { repo: 'acme/alpha' }); // capped
    expect(i1.status).toBe('ok');
    expect(i1.progressiveDisclosureHint).toBeDefined();
    expect(i2.status).toBe('budget_capped');
    expect(i2.budget.sessionGaps?.length).toBeGreaterThan(0);
    expect(i2.budget.exceededReasons).toContain('maxDeepInspects');
  });

  it('supports validateOnly on ariq_build_handoff while keeping default output backward compatible', () => {
    const input = {
      oneLineConclusion: 'Quick shortlist only.',
      depth: 'quick' as const,
      goalAndConstraints: 'Test validateOnly.',
      sourcesCheckedAndMissing: ['GitHub API'],
      candidatesAndReusableParts: [
        {
          claim: 'Unit tests present',
          evidenceType: 'test_inspected' as const,
          sourceUrl: '',
          version: '',
          location: 'test/a.test.ts#L1-L10',
        },
      ],
      overlookedToolsOrMethods: [],
      excludedOptionsAndReasons: [],
      unverifiedRisksAndMinimalExperiments: [],
      recommendedOrderAcceptanceAndDecisions: [],
      claimsVerificationComplete: true,
    };

    const validated = buildHandoff({ ...input, validateOnly: true });
    expect('markdown' in validated).toBe(false);
    expect('oneLineConclusion' in validated).toBe(false);
    expect(validated).toMatchObject({ valid: false, depth: 'quick' });
    expect(validated.warnings.length).toBe(4);
    expect('warningCount' in validated && validated.warningCount).toBe(4);

    const full = buildHandoff(input);
    expect('markdown' in full && full.markdown).toContain('# ARIQ Research Handoff');
    expect('oneLineConclusion' in full && full.oneLineConclusion).toBe('Quick shortlist only.');
    expect(full.warnings).toEqual(validated.warnings);
  });

  it('keeps skills synced, enforces Option A output rules, receipt guidance, and requirement boundaries', async () => {
    const root = resolve(process.cwd());
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.2.0-alpha.2');

    for (const skill of SKILLS) {
      const src = await readFile(join(root, 'skills', skill, 'SKILL.md'), 'utf8');
      const agy = await readFile(join(root, 'integrations/antigravity/ariq/skills', skill, 'SKILL.md'), 'utf8');
      expect(agy).toBe(src);
      expect(src).toContain(`version: "${pkg.version}"`);
      expect(src).toMatch(/User-confirmed/i);
      expect(src).toMatch(/Research findings/i);
      expect(src).toMatch(/AI recommendations/i);
      expect(src).toMatch(/Unverified assumptions/i);

      if (skill === 'ariq') {
        const composeRef = await readFile(join(root, 'skills/ariq/references/mode-compose.md'), 'utf8');
        expect(composeRef).toContain('# ARIQ Research Handoff');
        expect(composeRef).toContain('validateOnly: true');
        expect(src).toMatch(/No automatic Handoff/i);
      }
    }

    const ariqMd = await readFile(join(root, 'skills/ariq/SKILL.md'), 'utf8');
    const traceMd = await readFile(join(root, 'skills/ariq/references/mode-trace.md'), 'utf8');
    expect(ariqMd).toContain('outputMode: "receipt"');
    expect(traceMd).toContain('outputMode: "receipt"');
  });
});
