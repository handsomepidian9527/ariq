import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { searchRepos } from '../../src/application/search-repos.ts';
import type { RepositorySource } from '../../src/application/ports/repository-source.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
// @ts-expect-error ESM helper script without generated .d.ts
import { SKILL_NAMES } from '../../scripts/install.mjs';

describe('ARIQ v0.2.0 Public Alpha release guarantees', () => {
  it('keeps package, server, plugin manifests, and single skill version-synced to 0.2.0-alpha.2', async () => {
    const root = resolve(process.cwd());
    const expected = '0.2.0-alpha.2';
    const jsonPaths = [
      'package.json',
      'plugin.json',
      '.claude-plugin/plugin.json',
      '.codex-plugin/plugin.json',
      'integrations/antigravity/ariq/plugin.json',
    ];
    for (const rel of jsonPaths) {
      const parsed = JSON.parse(await readFile(join(root, rel), 'utf8')) as { version: string; name: string };
      expect(parsed.version, rel).toBe(expected);
      expect(parsed.name, rel).toBe('ariq');
    }
    const mainTs = await readFile(join(root, 'src/main.ts'), 'utf8');
    expect(mainTs).toContain(`const VERSION = '${expected}'`);
    const skillMd = await readFile(join(root, 'skills/ariq/SKILL.md'), 'utf8');
    expect(skillMd).toContain('name: ariq');
    expect(skillMd).toContain(`version: "${expected}"`);
    expect(skillMd).toContain('disable-model-invocation: true');
  });

  it('consolidates into a single primary skill with all 8 modular references', async () => {
    const root = resolve(process.cwd());
    expect(SKILL_NAMES).toEqual(['ariq']);
    const refs = [
      'depth-and-budgets.md',
      'evidence-rules.md',
      'handoff-template.md',
      'mode-search.md',
      'mode-discover.md',
      'mode-trace.md',
      'mode-compare.md',
      'mode-compose.md',
    ];
    for (const ref of refs) {
      const text = await readFile(join(root, 'skills/ariq/references', ref), 'utf8');
      expect(text.length, ref).toBeGreaterThan(200);
    }
    const mainSkill = await readFile(join(root, 'skills/ariq/SKILL.md'), 'utf8');
    for (const mode of ['search', 'discover', 'trace', 'compare', 'compose', 'quick', 'standard', 'deep']) {
      expect(mainSkill).toContain(mode);
    }
  });

  it('enforces tighter quick-mode cost controls and reports perQuery clamping', async () => {
    expect(DEPTH_PRESETS.quick.maxCandidates).toBe(8);
    expect(DEPTH_PRESETS.quick.maxRequests).toBe(4);
    expect(DEPTH_PRESETS.quick.maxDeepInspects).toBe(0);
    expect(DEPTH_PRESETS.quick.maxFilesRead).toBe(0);

    const requested: number[] = [];
    const source: RepositorySource = {
      isAuthenticated: false,
      authMode: 'unauthenticated',
      search: async (_query, perQuery) => {
        requested.push(perQuery);
        return [];
      },
      repository: async () => { throw new Error('unused'); },
      resolveCommitSha: async () => { throw new Error('unused'); },
      activity: async () => { throw new Error('unused'); },
      readme: async () => null,
      tree: async () => ({ entries: [], truncated: false }),
      file: async () => { throw new Error('unused'); },
      ciRuns: async () => [],
      searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
    };

    const budget = new BudgetTracker('quick', DEPTH_PRESETS.quick);
    const defaultRes = await searchRepos({ source, budget }, { queries: ['csv stream'] });
    expect(requested[0]).toBe(5);
    expect(defaultRes.gaps.some((g) => /Clamped perQuery/.test(g))).toBe(false);

    const clampedRes = await searchRepos({ source, budget }, { queries: ['json parser'], perQuery: 20 });
    expect(requested[1]).toBe(8);
    expect(clampedRes.gaps.some((g) => /Clamped perQuery from 20 to 8/.test(g))).toBe(true);
  });

  it('allows opting out of ariq_explore via ARIQ_DISABLE_EXPLORE=1', async () => {
    const serverBundle = resolve(process.cwd(), 'dist/server.mjs');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverBundle],
      env: { ...process.env, ARIQ_ANONYMOUS: '1', ARIQ_DISABLE_EXPLORE: '1' },
    });
    const client = new Client({ name: 'ariq-disable-explore-test', version: '0.2.0-alpha.2' });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      expect(list.tools.map((t) => t.name).sort()).toEqual([
        'ariq_build_handoff',
        'ariq_inspect_repo',
        'ariq_list_tree',
        'ariq_read_file',
        'ariq_search_code',
        'ariq_search_repos',
      ]);
    } finally {
      await client.close();
    }
  });

  it('measures compact tools/list overhead with all 7 default ariq_* tools', async () => {
    const serverBundle = resolve(process.cwd(), 'dist/server.mjs');
    const tmp = await mkdtemp(join(tmpdir(), 'ariq-tools-size-'));
    try {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverBundle],
        env: { ...process.env, ARIQ_ANONYMOUS: '1' },
      });
      const client = new Client({ name: 'ariq-size-test', version: '0.2.0-alpha.2' });
      await client.connect(transport);
      try {
        const list = await client.listTools();
        const bytes = Buffer.byteLength(JSON.stringify(list), 'utf8');
        await writeFile(join(tmp, 'tools.json'), JSON.stringify(list));
        expect(list.tools).toHaveLength(7);
        expect(list.tools.every((t) => t.name.startsWith('ariq_'))).toBe(true);
        expect(bytes).toBeLessThan(9500);
      } finally {
        await client.close();
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
