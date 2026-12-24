import { describe, it, expect } from 'vitest';
import { rankByDroppedTerms, relaxQuery, searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';

/** Fixture with GitHub's real AND semantics: every query word must appear in the description. */
function arrange(limitFrom = Infinity) {
  const requests: string[] = [];
  const repos = [
    { full_name: 'sample/recipes', description: 'self-hosted recipe manager' },
    { full_name: 'sample/exact', description: 'csv stream parser for node servers' },
  ];
  const source = new GitHubRestSource({
    version: 'fixture',
    fetch: async (url) => {
      const q = new URL(String(url)).searchParams.get('q')!;
      requests.push(q);
      if (requests.length >= limitFrom) {
        return Response.json({ message: 'API rate limit exceeded' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
      }
      const words = q.split(/\s+/).filter((w) => !w.includes(':'));
      const items = repos
        .filter((r) => words.every((w) => r.description.includes(w)))
        .map((r) => ({ ...r, html_url: `https://github.com/${r.full_name}`, stargazers_count: 1, created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] }));
      return Response.json({ incomplete_results: false, items });
    },
  });
  return { source, requests };
}
const standard = () => new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
const LONG = 'self-hosted recipe manager photo import OCR';

describe('bounded relaxation of zero-hit repository queries', () => {
  it('only shortens plain queries longer than three words', () => {
    expect(relaxQuery(LONG)).toBe('self-hosted recipe manager');
    for (const q of ['recipe manager', 'one two three', '"exact phrase here now"', 'topic:cli log mask tool', 'a OR b c d', 'csv stream parser -java']) {
      expect(relaxQuery(q)).toBeNull();
    }
  });

  it('recovers leads, keeps the original query empty, and discloses the broader query', async () => {
    const { source, requests } = arrange();
    const budget = standard();
    const v = await searchRepos({ source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({
      query: LONG, status: 'empty', resultCount: 0,
      relaxed: { query: 'self-hosted recipe manager', droppedTerms: ['photo', 'import', 'OCR'], unmatchedTerms: ['photo', 'import', 'OCR'], status: 'ok', resultCount: 1 },
    });
    expect(v.candidates.map((c) => c.name)).toEqual(['sample/recipes']);
    expect(v.candidates[0]!.matchedQueries).toEqual(['self-hosted recipe manager']);
    expect(v.gaps.join(' ')).toContain('NOT required to match');
    expect(requests).toHaveLength(2);
    expect(v.budget.used.requestsMade).toBe(2);
  });

  it('does not retry when the original query already has results, or when the caller did not ask', async () => {
    const hit = arrange();
    const ok = await searchRepos({ source: hit.source, budget: standard() }, { queries: ['csv stream parser node'], relaxEmpty: true });
    expect(ok.queryOutcomes[0]).toMatchObject({ status: 'ok', resultCount: 1 });
    expect(ok.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(hit.requests).toHaveLength(1);
    const off = arrange();
    const plain = await searchRepos({ source: off.source, budget: standard() }, { queries: [LONG] });
    expect(off.requests).toHaveLength(1);
    expect(plain.queryOutcomes[0]!.message).toContain('2-3 words');
  });

  it('retries at most three queries, once each, without repeating a query already sent', async () => {
    const { source, requests } = arrange();
    const queries = ['aa bb cc dd', 'aa bb cc ee', 'ff gg hh ii', 'jj kk ll mm', 'nn oo pp qq', 'aa bb cc'];
    await searchRepos({ source, budget: standard() }, { queries, relaxEmpty: true });
    expect(requests).toHaveLength(queries.length + 3);
    expect(new Set(requests).size).toBe(requests.length);
  });

  it('respects the request budget and reports a rate limit without hiding the original outcome', async () => {
    const tight = arrange();
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 });
    const capped = await searchRepos({ source: tight.source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(tight.requests).toHaveLength(1);
    expect(capped.queryOutcomes[0]!.relaxed).toBeUndefined();
    const limited = arrange(2);
    const v = await searchRepos({ source: limited.source, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({ status: 'empty', relaxed: { status: 'rate_limited', resultCount: 0, unmatchedTerms: [] } });
    expect(v.gaps.join(' ')).toContain('not evidence of zero results');
    const first = arrange(1);
    const failed = await searchRepos({ source: first.source, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(failed.queryOutcomes[0]!.status).toBe('rate_limited');
    expect(failed.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(first.requests).toHaveLength(1);
  });

  it('fetches one larger page, puts candidates mentioning dropped words first, and lists what nobody mentions', async () => {
    const urls: URL[] = [];
    const names = ['z/first', 'z/second', 'z/ocr-app', 'z/both'];
    const text = ['plain', 'plain', 'scan with OCR', 'photo OCR'];
    const source = new GitHubRestSource({
      version: 'fixture',
      fetch: async (url) => {
        urls.push(new URL(String(url)));
        const items = urls.length === 1 ? [] : names.map((full_name, i) => ({ full_name, description: text[i], html_url: `https://github.com/${full_name}`, stargazers_count: 9 - i, created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] }));
        return Response.json({ incomplete_results: false, items });
      },
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: ['recipe manager app with photo OCR nutrition'], perQuery: 3, relaxEmpty: true });
    expect(urls.map((u) => u.searchParams.get('per_page'))).toEqual(['3', '20']);
    expect(v.candidates.map((c) => c.name)).toEqual(['z/both', 'z/ocr-app', 'z/first']);
    expect(v.queryOutcomes[0]!.relaxed).toMatchObject({ droppedTerms: ['photo', 'OCR', 'nutrition'], unmatchedTerms: ['nutrition'], resultCount: 3 });
    expect(rankByDroppedTerms(v.candidates, []).map((c) => c.name)).toEqual(['z/both', 'z/ocr-app', 'z/first']);
  });

  it('keeps the page when one result has a legacy or unreadable owner name', async () => {
    const page = (names: string[]) => new GitHubRestSource({
      version: 'fixture',
      fetch: async () => Response.json({ incomplete_results: false, items: names.map((full_name) => ({ full_name, description: 'git pre commit hook', html_url: `https://github.com/${full_name}`, stargazers_count: 1, created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] })) }),
    });
    const legacy = await searchRepos({ source: page(['good/one', 'bk201-/two']), budget: standard() }, { queries: ['git pre commit'] });
    expect(legacy.queryOutcomes[0]).toMatchObject({ status: 'ok', resultCount: 2 });
    const odd = await searchRepos({ source: page(['good/one', 'bad owner/two']), budget: standard() }, { queries: ['git pre commit'] });
    expect(odd.queryOutcomes[0]).toMatchObject({ status: 'partial', resultCount: 1 });
  });

  it('never retries a partial search or a query the privacy filter rejected', async () => {
    const requests: string[] = [];
    const source = new GitHubRestSource({
      version: 'fixture',
      fetch: async (url) => {
        requests.push(String(url));
        return Response.json({ incomplete_results: true, items: [] });
      },
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: [LONG, 'contact me at someone@example.com about this tool'], relaxEmpty: true });
    expect(v.queryOutcomes.map((o) => o.status)).toEqual(['partial', 'privacy_rejected']);
    expect(v.queryOutcomes.every((o) => o.relaxed === undefined)).toBe(true);
    expect(requests).toHaveLength(1);
  });
});
