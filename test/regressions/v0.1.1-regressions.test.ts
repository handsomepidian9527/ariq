import { describe, expect, it } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { SessionStore } from '../../src/application/session-store.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { mergeResultsWithStats, type Candidate } from '../../src/domain/candidate.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { assessHealth } from '../../src/domain/health.ts';
import { truncateSourceLabel, wrapUntrustedContent } from '../../src/domain/untrusted.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resolve } from 'node:path';

function makeCandidate(overrides: Partial<Candidate> & { name: string }): Candidate {
  return {
    name: overrides.name,
    url: `https://github.com/${overrides.name}`,
    description: overrides.description === undefined ? `Desc for ${overrides.name}` : overrides.description,
    stars: overrides.stars ?? 5,
    pushedAt: overrides.pushedAt ?? '2026-12-10T00:00:00Z',
    license: overrides.license === undefined ? 'MIT' : overrides.license,
    topics: overrides.topics ?? [],
    archived: overrides.archived ?? false,
    language: overrides.language ?? 'TypeScript',
    defaultBranch: overrides.defaultBranch ?? 'main',
    openIssuesAndPrs: overrides.openIssuesAndPrs,
  };
}

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('ARIQ v0.1.1 regressions', () => {
  it('1. SessionStore preserves usage counters when depth is passed repeatedly and enforces caps', () => {
    const store = new SessionStore();
    const b1 = store.getOrCreate({ sessionId: 's1', depth: 'standard' });
    b1.consumeToolCall();
    b1.consumeDeepInspect();
    b1.consumeRequest(6);
    b1.consumeFileRead(1024);

    // Passing depth="standard" again must NOT reset counters.
    const b2 = store.getOrCreate({ sessionId: 's1', depth: 'standard' });
    expect(b2).toBe(b1);
    expect(b2.snapshot().used.deepInspects).toBe(1);
    expect(b2.snapshot().used.requestsMade).toBe(6);
    expect(b2.snapshot().used.filesRead).toBe(1);

    // Even changing depth preserves accumulated usage.
    const b3 = store.getOrCreate({ sessionId: 's1', depth: 'deep' });
    expect(b3.depth).toBe('deep');
    expect(b3.snapshot().used.deepInspects).toBe(1);
    expect(b3.snapshot().used.requestsMade).toBe(6);
    expect(b3.snapshot().used.toolCalls).toBe(1);

    // Exhausting maxDeepInspects enforces cap honestly.
    const capStore = new SessionStore();
    for (let i = 0; i < DEPTH_PRESETS.standard.maxDeepInspects; i += 1) {
      const b = capStore.getOrCreate({ sessionId: 'cap', depth: 'standard' });
      expect(b.canDeepInspect()).toBe(true);
      b.consumeDeepInspect();
    }
    const capped = capStore.getOrCreate({ sessionId: 'cap', depth: 'standard' });
    expect(capped.canDeepInspect()).toBe(false);
    expect(capped.snapshot().exceededReasons).toContain('maxDeepInspects');
  });

  it('2. mergeResultsWithStats uses round-robin, demotes empty shells, and preserves 0-star descriptive repos', () => {
    const batch1 = {
      query: 'q1-noisy',
      candidates: [
        makeCandidate({ name: 'a/real-1', stars: 100 }),
        makeCandidate({ name: 'a/empty-1', stars: 0, description: null, topics: [] }),
        makeCandidate({ name: 'a/empty-2', stars: 0, description: '   ', topics: [] }),
        makeCandidate({ name: 'a/real-2', stars: 50 }),
        makeCandidate({ name: 'a/real-3', stars: 20 }),
      ],
    };
    const batch2 = {
      query: 'q2-scout',
      candidates: [
        makeCandidate({ name: 'b/zero-star-real', stars: 0, description: 'High-quality 0-star repo', topics: [] }),
        makeCandidate({ name: 'b/real-2', stars: 5 }),
      ],
    };
    const batch3 = {
      query: 'q3-due-diligence',
      candidates: [
        makeCandidate({ name: 'c/top', stars: 1 }),
        makeCandidate({ name: 'c/second', stars: 2 }),
      ],
    };

    const { candidates, stats } = mergeResultsWithStats([batch1, batch2, batch3], 4);
    expect(stats.queriesWithResults).toBe(3);
    expect(stats.queriesRepresented).toBe(3);
    expect(stats.emptyShellsDemoted).toBe(2);
    expect(stats.droppedCount).toBe(5);

    const names = candidates.map((c) => c.name);
    expect(names).toContain('a/real-1');
    expect(names).toContain('b/zero-star-real');
    expect(names).toContain('c/top');
    expect(names.some((n) => n.includes('empty'))).toBe(false);
  });

  it('3. exact 1:1 HTTP metering and zero duplicate /repos or README calls in inspectRepo', async () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    const seenPaths: string[] = [];
    const source = new GitHubRestSource({
      token: 'fake-token',
      version: '0.1.1',
      fetch: async (url) => {
        const u = new URL(String(url));
        seenPaths.push(u.pathname);
        if (u.pathname === '/repos/acme/demo') {
          return jsonRes({
            full_name: 'acme/demo',
            html_url: 'https://github.com/acme/demo',
            description: 'Demo',
            stargazers_count: 10,
            private: false,
            visibility: 'public',
            pushed_at: '2026-12-15T00:00:00Z',
            created_at: '2025-01-01T00:00:00Z',
            license: { spdx_id: 'NOASSERTION' },
            topics: ['demo'],
            archived: false,
            language: 'TypeScript',
            default_branch: 'main',
            open_issues_count: 7,
          });
        }
        if (u.pathname === '/repos/acme/demo/commits/main') {
          return jsonRes({ sha });
        }
        if (u.pathname === '/repos/acme/demo/commits') {
          return jsonRes([{ sha }], 200, { link: '<https://api.github.com/repos/acme/demo/commits?page=2>; rel="last"' });
        }
        if (u.pathname === '/repos/acme/demo/releases/latest') {
          return jsonRes({ tag_name: 'v1.0.0', published_at: '2026-12-10T00:00:00Z' });
        }
        if (u.pathname === `/repos/acme/demo/git/trees/${sha}`) {
          return jsonRes({
            truncated: false,
            tree: [
              { path: 'README.md', type: 'blob', size: 120 },
              { path: 'LICENSE', type: 'blob', size: 150 },
            ],
          });
        }
        if (u.pathname === '/repos/acme/demo/actions/runs') {
          return jsonRes({ workflow_runs: [] });
        }
        if (u.pathname === '/repos/acme/demo/contents/LICENSE') {
          return jsonRes({
            type: 'file',
            size: 60,
            encoding: 'base64',
            content: Buffer.from('Elastic License 2.0 (ELv2)\nCopyright 2026 Example').toString('base64'),
          });
        }
        if (u.pathname === '/repos/acme/demo/readme') {
          return jsonRes({
            type: 'file',
            path: 'README.md',
            size: 32,
            encoding: 'base64',
            content: Buffer.from('# Hello\nInline README content').toString('base64'),
          });
        }
        return jsonRes({}, 404);
      },
    });

    // Default progressive disclosure (readmeMode="none") + auto-read LICENSE for NOASSERTION
    const budget = new BudgetTracker('deep', DEPTH_PRESETS.deep);
    const res = await inspectRepo(
      { source, budget, now: () => new Date('2026-12-21T00:00:00Z') },
      { repo: 'acme/demo' },
    );

    expect(res.status).toBe('ok');
    expect(res.readme).toBeNull();
    expect(res.readmePath).toBe('README.md');
    expect(res.licensePath).toBe('LICENSE');
    expect(res.licenseExcerpt?.evidenceType).toBe('license_file');
    expect(res.licenseExcerpt?.content).toContain('Elastic License 2.0');
    expect(res.activity?.openIssuesAndPrs).toBe(7);
    expect(res.health?.maintenance).toBe('active');
    expect(res.health?.maintenanceBasis).toMatch(/squash merges/i);

    // Exact 1:1 HTTP request accounting!
    expect(res.budget.used.toolCalls).toBe(1);
    expect(res.budget.used.requestsMade).toBe(seenPaths.length);
    // Zero duplicate /repos/acme/demo calls!
    expect(seenPaths.filter((p) => p === '/repos/acme/demo')).toHaveLength(1);
    expect(seenPaths).toHaveLength(7); // repo, sha, commits, release, tree, ci, auto-LICENSE

    // Also verify readme() with inline base64 uses exactly 1 HTTP request (no second /contents/README.md call)
    const beforeReadme = seenPaths.length;
    const rm = await source.readme('acme/demo', sha, 2048);
    expect(rm?.text).toContain('Inline README content');
    expect(seenPaths.slice(beforeReadme)).toEqual(['/repos/acme/demo/readme']);
  });

  it('4. searchRepos runs queries concurrently (not serially)', async () => {
    const budget = new BudgetTracker('deep', DEPTH_PRESETS.deep);
    const source = new GitHubRestSource({
      token: 't',
      version: '0.1.1',
      fetch: async () => {
        await new Promise((r) => setTimeout(r, 50));
        return jsonRes({ items: [] });
      },
    });
    const t0 = Date.now();
    const res = await searchRepos(
      { source, budget },
      { queries: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] },
    );
    const elapsed = Date.now() - t0;
    // Serial would be >= 300ms; Concurrency(4) runs 6x50ms in ~100-150ms.
    expect(elapsed).toBeLessThan(260);
    expect(res.budget.used.requestsMade).toBe(6);
    expect(res.budget.used.toolCalls).toBe(1);
  });

  it('5. assessHealth avoids penalizing active squashed-release repos', () => {
    const now = new Date('2026-12-21T00:00:00Z');
    const health = assessHealth(
      makeCandidate({ name: 'bgauryy/octocode', stars: 987, pushedAt: '2026-12-16T00:00:00Z' }),
      { commitsLast90Days: 2, latestRelease: { tag: '9.1.1', publishedAt: '2025-12-15T00:00:00Z' }, openIssuesAndPrs: 5 },
      now,
    );
    expect(health.maintenance).toBe('active');
    expect(health.maintenanceBasis).toContain('2 commit(s) in 90d');

    const staleHealth = assessHealth(
      makeCandidate({ name: 'old/repo', stars: 10, pushedAt: '2025-01-01T00:00:00Z' }),
      { commitsLast90Days: 0, latestRelease: null, openIssuesAndPrs: 0 },
      now,
    );
    expect(staleHealth.maintenance).toBe('inactive');
  });

  it('6. wrapUntrustedContent preserves #Lstart-Lend anchor and redacts secrets without shifting lines', () => {
    const longLabel =
      'very-long-owner-name/very-long-repository-name@0123456789abcdef0123456789abcdef01234567:packages/module/sub/directory/evidence-schema-reference.md#L1-L85';
    const shortened = truncateSourceLabel(longLabel);
    expect(shortened.length).toBeLessThanOrEqual(140);
    expect(shortened.endsWith('#L1-L85')).toBe(true);

    const input = '1 | const a = 1;\n2 | const tok = "ghp_1234567890abcdef1234567890";\n3 | const b = 2;';
    const wrapped = wrapUntrustedContent(input, longLabel);
    expect(wrapped.secretsRedacted).toBe(true);
    expect(wrapped.text).toContain('[REDACTED_SECRET]');
    expect(wrapped.text).not.toContain('ghp_1234567890abcdef1234567890');
    expect(wrapped.text).toContain('3 | const b = 2;');
    expect(wrapped.text).toContain('#L1-L85');
  });

  it('7. MCP stdio server returns compact JSON (no pretty-print indentation overhead)', async () => {
    const serverBundle = resolve(process.cwd(), 'dist/server.mjs');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverBundle],
      env: { ...process.env, ARIQ_NO_GH_TOKEN: '1' },
    });
    const client = new Client({ name: 'ariq-compact-test', version: '0.1.1' });
    await client.connect(transport);
    try {
      const res = await client.callTool({
        name: 'ariq_build_handoff',
        arguments: {
          oneLineConclusion: 'Compact check.',
          depth: 'quick',
          goalAndConstraints: 'Test compact JSON.',
          sourcesCheckedAndMissing: ['local'],
          candidatesAndReusableParts: [],
          overlookedToolsOrMethods: [],
          excludedOptionsAndReasons: [],
          unverifiedRisksAndMinimalExperiments: [],
          recommendedOrderAcceptanceAndDecisions: ['done'],
        },
      });
      const raw = (res.content as Array<{ text: string }>)[0]!.text;
      expect(raw.includes('\n  "')).toBe(false);
    } finally {
      await client.close();
    }
  });
});
