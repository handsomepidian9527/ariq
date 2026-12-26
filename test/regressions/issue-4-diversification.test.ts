import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import type { SearchReposResult } from '../../src/application/search-repos.ts';
import { mergeResultsWithStats, type Candidate } from '../../src/domain/candidate.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { createAriqMcpServer } from '../../src/infrastructure/mcp/server.ts';

function repo(name: string, language: string | null = 'Go', stars = 20): Candidate {
  return {
    name, language, stars, url: `https://github.com/${name}`, description: 'CSV reader',
    topics: [], archived: false, pushedAt: '2025-02-01', license: null,
  };
}

describe('opt-in search diversification', () => {
  it('starts from consensus and round-robin, keeps the first per owner and reports the exact cap tradeoff', () => {
    const batches = [
      { query: 'csv', candidates: [repo('org/core'), repo('ORG/cli'), repo('team/alt')] },
      { query: 'reader', candidates: [repo('Org/Core'), repo('org/ui'), repo('solo/tiny', 'Go', 2)] },
    ];
    const baseline = mergeResultsWithStats(batches, 4);
    expect(baseline.candidates.map(c => c.name)).toEqual(['org/core', 'ORG/cli', 'org/ui', 'team/alt']);
    expect(baseline.stats).not.toHaveProperty('diversification');

    const result = mergeResultsWithStats(batches, 4, 'owner');
    expect(result.candidates.map(c => c.name)).toEqual(['org/core', 'team/alt', 'solo/tiny', 'ORG/cli']);
    expect(result.candidates[0]?.matchedQueries).toEqual(['csv', 'reader']);
    expect(result.stats).toEqual({
      ...baseline.stats,
      diversification: { by: 'owner', duplicateHitsMerged: 1, deferred: ['ORG/cli'], displaced: ['org/ui'] },
    });
    expect(mergeResultsWithStats(batches, 4, 'owner')).toEqual(result);
    expect(mergeResultsWithStats(batches, 4)).toEqual(baseline);
  });

  it('holds unknown language slots fixed, backfills repeats in order and never promotes shells', () => {
    const candidates = [
      repo('a/one'), repo('b/two', 'GO'), repo('c/three', null), repo('d/four', ' '),
      { ...repo('e/shell', 'Python', 0), description: null },
      repo('f/five', 'Rust', 0), repo('g/six'),
    ];
    const batches = [{ query: 'reader', candidates }];
    const result = mergeResultsWithStats(batches, 6, 'language');
    expect(result.candidates.map(c => c.name)).toEqual(['a/one', 'f/five', 'c/three', 'd/four', 'b/two', 'g/six']);
    expect(result.stats.diversification).toEqual({
      by: 'language', duplicateHitsMerged: 0, deferred: ['b/two'], displaced: [],
    });
    expect(result.stats.demotedNotReturned).toEqual([{ name: 'e/shell', reasons: ['empty_shell'] }]);
    const uncapped = mergeResultsWithStats(batches, 7, 'language');
    expect(uncapped.candidates.at(-1)?.demotedFor).toEqual(['empty_shell']);
  });

  it('does not label unmoved repeats as deferred on a narrow search', () => {
    const batches = [{ query: 'reader', candidates: [repo('a/one'), repo('a/two'), repo('a/three')] }];
    const result = mergeResultsWithStats(batches, 2, 'owner');
    expect(result.candidates).toEqual(mergeResultsWithStats(batches, 2).candidates);
    expect(result.stats.diversification).toMatchObject({ deferred: [], displaced: [] });
  });

  it('respects public visibility, the quick request cap and continuation arguments through MCP', async () => {
    const item = (full_name: string) => ({
      full_name, html_url: `https://github.com/${full_name}`, private: false, description: 'CSV reader',
      stargazers_count: 0, topics: [], archived: false, created_at: '2025-02-01',
    });
    const pages: Record<string, unknown[]> = {
      csv: ['org/a', 'org/b', 'org/c', 'org/d', 'org/e'].map(item),
      reader: ['org/f', 'org/g', 'org/h', 'org/i', 'solo/tiny'].map(item),
      parser: [{ ...item('secret/canary'), private: true }],
    };
    let requests = 0;
    const source = new GitHubRestSource({
      version: 'test', token: 'synthetic',
      fetch: async url => {
        requests++;
        const q = new URL(String(url)).searchParams.get('q')!.split(' ')[0]!;
        return Response.json({ items: pages[q] ?? [] });
      },
    });
    const server = createAriqMcpServer({ version: 'test', source, env: {} });
    const client = new Client({ name: 'fixture', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const unsupported = await client.callTool({
        name: 'ariq_search_repos', arguments: { queries: ['csv'], diversifyBy: 'stars' },
      });
      expect(unsupported.isError).toBe(true);
      expect(requests).toBe(0);
      const response = await client.callTool({
        name: 'ariq_search_repos',
        arguments: { queries: ['csv', 'reader', 'parser', 'table', 'stream'], depth: 'quick', diversifyBy: 'owner' },
      });
      expect(response.isError).toBeFalsy();
      const [{ text }] = response.content as [{ text: string }];
      expect(text).not.toContain('canary');
      const result = JSON.parse(text) as SearchReposResult;
      expect(requests).toBe(4);
      expect(result.budget.used.requestsMade).toBe(4);
      expect(result.candidates[1]?.name).toBe('solo/tiny');
      expect(result.candidateStats.diversification?.displaced).toEqual(['org/i']);
      expect(result.gaps.join(' ')).toContain('candidateStats.diversification.displaced');
      expect(result.continuation?.remaining).toMatchObject({ queries: ['stream'], diversifyBy: 'owner' });
    } finally {
      await client.close();
    }
  });
});
