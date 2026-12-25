import { describe, it, expect } from 'vitest';
import { extractDroppedTerms, rankByDroppedTerms, relaxQuery, searchRepos } from '../../src/application/search-repos.ts';
import { SourceNetworkError, type RepositorySource } from '../../src/application/ports/repository-source.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import type { Candidate } from '../../src/domain/candidate.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';

function makeCandidate(name: string, description: string, topics: string[] = []): Candidate {
  return {
    name,
    url: `https://github.com/${name}`,
    description,
    stars: 1,
    pushedAt: '2026-12-01T00:00:00Z',
    license: 'MIT',
    topics,
    archived: false,
    language: 'TypeScript',
    defaultBranch: 'main',
  };
}

function makeStubSource(searchImpl: RepositorySource['search']): RepositorySource {
  return {
    isAuthenticated: false,
    authMode: 'unauthenticated',
    search: searchImpl,
    repository: async () => { throw new Error('unused'); },
    resolveCommitSha: async () => { throw new Error('unused'); },
    activity: async () => { throw new Error('unused'); },
    readme: async () => null,
    tree: async () => ({ entries: [], truncated: false }),
    file: async () => { throw new Error('unused'); },
    ciRuns: async () => [],
    searchCode: async () => ({ mode: 'tree_path_fallback', matches: [], totalCount: 0 }),
  };
}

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
        .map((r) => ({ ...r, html_url: `https://github.com/${r.full_name}`, stargazers_count: 1, private: false, visibility: 'public', created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] }));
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

  it('skips filler words when shortening, and never shortens to a single word', () => {
    const query = 'a tool for reading manga offline on ipad';
    expect(relaxQuery(query)).toBe('tool reading manga');
    expect(extractDroppedTerms(query)).toEqual(['offline', 'ipad']);
    expect(relaxQuery('The best way to backup postgres')).toBe('best way backup');
    expect(relaxQuery('a tool for the')).toBeNull();
  });

  it('counts a repeated word once when shortening, whatever its case', () => {
    const query = 'manga reader for Manga offline ipad';
    expect(relaxQuery(query)).toBe('manga reader offline');
    expect(extractDroppedTerms(query)).toEqual(['ipad']);
    expect(relaxQuery('the tool and the Tool')).toBeNull();
  });

  it('spends no request on a retry that would search for one repeated word', async () => {
    const { source, requests } = arrange();
    const v = await searchRepos({ source, budget: standard() }, { queries: ['the tool and the Tool'], relaxEmpty: true });
    expect(v.queryOutcomes[0]!.status).toBe('empty');
    expect(v.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(requests).toHaveLength(1);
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
        const items = urls.length === 1 ? [] : names.map((full_name, i) => ({ full_name, description: text[i], html_url: `https://github.com/${full_name}`, stargazers_count: 9 - i, private: false, visibility: 'public', created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] }));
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
      fetch: async () => Response.json({ incomplete_results: false, items: names.map((full_name) => ({ full_name, description: 'git pre commit hook', html_url: `https://github.com/${full_name}`, stargazers_count: 1, private: false, visibility: 'public', created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] })) }),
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

  it('keeps sessionGaps undefined on normal ok and recovered relaxed ok outcomes, and marks metadata-only basis even when all terms mention substrings', async () => {
    const hit = arrange();
    const ok = await searchRepos({ source: hit.source, budget: standard() }, { queries: ['csv stream parser node'], relaxEmpty: true });
    expect(ok.budget.sessionGaps).toBeUndefined();

    const recovered = arrange();
    const r = await searchRepos({ source: recovered.source, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(r.queryOutcomes[0]!.relaxed).toMatchObject({
      status: 'ok',
      resultCount: 1,
      unmatchedTerms: ['photo', 'import', 'OCR'],
      unmatchedTermsBasis: 'metadata_substring_only',
    });
    expect(r.budget.sessionGaps).toBeUndefined();
    const gapsText = r.gaps.join(' ');
    expect(gapsText).toContain('per-query results before the final candidate cap');
    expect(gapsText).toContain('does not prove a repo lacks the capability');
    expect(gapsText).toContain('does not prove it supports it');

    const allMentionedSource = makeStubSource(async (query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (query === LONG) return [];
      return [makeCandidate('sample/all', 'self-hosted recipe manager with photo import OCR', [])];
    });
    const allMentioned = await searchRepos({ source: allMentionedSource, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(allMentioned.queryOutcomes[0]!.relaxed).toMatchObject({
      status: 'ok',
      resultCount: 1,
      unmatchedTerms: [],
      unmatchedTermsBasis: 'metadata_substring_only',
    });
    expect(allMentioned.budget.sessionGaps).toBeUndefined();
  });

  it('emits generic zero-match gap only when searches genuinely complete empty', async () => {
    const source = makeStubSource(async (_query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      return [];
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({
      status: 'empty',
      resultCount: 0,
      relaxed: { status: 'empty', resultCount: 0, unmatchedTerms: [] },
    });
    expect(v.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('No GitHub matches across 1 query(ies)');
    expect(v.budget.sessionGaps).toBeUndefined();
  });

  it('suppresses generic zero-match gap and populates sessionGaps when relaxed retry is rate_limited', async () => {
    const budget = standard();
    budget.addGap('Prior session gap.');
    const limited = arrange(2);
    const v = await searchRepos({ source: limited.source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({
      status: 'empty',
      relaxed: { status: 'rate_limited', resultCount: 0, unmatchedTerms: [] },
    });
    expect(v.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('not evidence of zero results');
    expect(v.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(v.budget.sessionGaps).toBeDefined();
    expect(v.budget.sessionGaps).toContain('Prior session gap.');
    expect(v.budget.sessionGaps!.join(' ')).toContain('not evidence of zero results');
  });

  it('suppresses generic zero-match gap and populates sessionGaps when relaxed retry fails', async () => {
    let calls = 0;
    const source = makeStubSource(async (_query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      calls += 1;
      if (calls === 1) return [];
      throw new SourceNetworkError('connection reset');
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({
      status: 'empty',
      relaxed: { status: 'failed', resultCount: 0, unmatchedTerms: [] },
    });
    expect(v.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('not evidence of zero results');
    expect(v.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(v.budget.sessionGaps).toBeDefined();
    expect(v.budget.sessionGaps!.join(' ')).toContain('not evidence of zero results');
  });

  it('suppresses generic zero-match gap and populates sessionGaps when relaxed retry is budget_capped', async () => {
    let now = 0;
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxDurationMs: 100 }, () => now);
    let calls = 0;
    const source = makeStubSource(async (_query, _perQuery, opts) => {
      calls += 1;
      if (calls === 1) {
        opts?.onHttpRequest?.();
        return [];
      }
      now = 200;
      opts?.onHttpRequest?.();
      return [];
    });
    const v = await searchRepos({ source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]).toMatchObject({
      status: 'empty',
      relaxed: { status: 'budget_capped', resultCount: 0, unmatchedTerms: [] },
    });
    expect(v.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('not evidence of zero results');
    expect(v.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(v.budget.sessionGaps).toBeDefined();
    expect(v.budget.sessionGaps!.join(' ')).toContain('not evidence of zero results');
    expect(v.budget.sessionGaps!.some((g) => /duration|time|budget/i.test(g))).toBe(true);
  });

  it('handles partial relaxed retries with zero or provisional hits honestly', async () => {
    const emptyPartialSource = makeStubSource(async (query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (query !== LONG) opts?.onPartialSearch?.();
      return [];
    });
    const emptyPartial = await searchRepos({ source: emptyPartialSource, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(emptyPartial.queryOutcomes[0]!.relaxed).toMatchObject({
      status: 'partial',
      resultCount: 0,
      unmatchedTerms: [],
    });
    expect(emptyPartial.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(emptyPartial.gaps.join(' ')).toContain('not evidence of zero results');
    expect(emptyPartial.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(emptyPartial.budget.sessionGaps).toBeDefined();

    const hitPartialSource = makeStubSource(async (query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (query === LONG) return [];
      opts?.onPartialSearch?.();
      return [makeCandidate('sample/partial-hit', 'self-hosted recipe manager')];
    });
    const hitPartial = await searchRepos({ source: hitPartialSource, budget: standard() }, { queries: [LONG], relaxEmpty: true });
    expect(hitPartial.queryOutcomes[0]!.relaxed).toMatchObject({
      status: 'partial',
      resultCount: 1,
      unmatchedTermsBasis: 'metadata_substring_only',
    });
    expect(hitPartial.gaps.join(' ')).toContain('not evidence of zero results');
    expect(hitPartial.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(hitPartial.budget.sessionGaps).toBeDefined();
  });

  it('handles mixed queries accurately across empty, failed, ok, and non-relaxed outcomes', async () => {
    // Mixed A: zero candidates total — one relaxed empty + one relaxed rate_limited
    const q1 = 'alpha beta gamma delta';
    const q2 = 'epsilon zeta eta theta';
    const mixedASource = new GitHubRestSource({
      version: 'fixture',
      fetch: async (url) => {
        const q = new URL(String(url)).searchParams.get('q')!;
        if (q === 'epsilon zeta eta is:public') {
          return Response.json({ message: 'API rate limit exceeded' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
        }
        return Response.json({ incomplete_results: false, items: [] });
      },
    });
    const mixedA = await searchRepos({ source: mixedASource, budget: standard() }, { queries: [q1, q2], relaxEmpty: true });
    expect(mixedA.candidates).toHaveLength(0);
    expect(mixedA.queryOutcomes.map((o) => o.relaxed?.status)).toEqual(['empty', 'rate_limited']);
    expect(mixedA.gaps.join(' ')).toContain('1 broader retry(ies) did not complete');
    expect(mixedA.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(mixedA.budget.sessionGaps).toBeDefined();

    // Mixed B: non-empty total — one original ok + one empty whose relaxed retry failed
    const mixedBSource = makeStubSource(async (query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (query === 'csv stream') return [makeCandidate('sample/csv', 'csv stream parser')];
      if (query === LONG) return [];
      throw new SourceNetworkError('upstream timeout');
    });
    const mixedB = await searchRepos({ source: mixedBSource, budget: standard() }, { queries: ['csv stream', LONG], relaxEmpty: true });
    expect(mixedB.candidates.map((c) => c.name)).toEqual(['sample/csv']);
    expect(mixedB.queryOutcomes[0]!.status).toBe('ok');
    expect(mixedB.queryOutcomes[1]!.relaxed?.status).toBe('failed');
    expect(mixedB.gaps.join(' ')).toContain('not evidence of zero results');
    expect(mixedB.gaps.join(' ')).not.toContain('No GitHub matches across');
    expect(mixedB.budget.sessionGaps).toBeDefined();

    // Mixed C: short non-relaxed empty + long relaxed empty -> genuine zero-match gap, no sessionGaps
    const mixedCSource = makeStubSource(async (_query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      return [];
    });
    const mixedC = await searchRepos({ source: mixedCSource, budget: standard() }, { queries: ['short query', LONG], relaxEmpty: true });
    expect(mixedC.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(mixedC.queryOutcomes[1]!.relaxed?.status).toBe('empty');
    expect(mixedC.gaps.join(' ')).toContain('No GitHub matches across 2 query(ies)');
    expect(mixedC.budget.sessionGaps).toBeUndefined();
  });

  it('deduplicates droppedTerms stably and prevents duplicate terms from inflating ranking', async () => {
    const messyQuery = 'self-hosted recipe manager with photo OCR photo ocr import PHOTO recipe';
    expect(extractDroppedTerms(messyQuery)).toEqual(['photo', 'OCR', 'import']);
    const source = makeStubSource(async (query, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (query === messyQuery) return [];
      return [makeCandidate('sample/recipes', 'self-hosted recipe manager')];
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: [messyQuery], relaxEmpty: true });
    expect(v.queryOutcomes[0]!.relaxed).toMatchObject({
      query: 'self-hosted recipe manager',
      droppedTerms: ['photo', 'OCR', 'import'],
      unmatchedTerms: ['photo', 'OCR', 'import'],
      unmatchedTermsBasis: 'metadata_substring_only',
      status: 'ok',
      resultCount: 1,
    });

    const onlyPhoto = makeCandidate('z/only-photo', 'photo gallery');
    const ocrAndImport = makeCandidate('z/ocr-import', 'OCR import tool');
    const ranked = rankByDroppedTerms([onlyPhoto, ocrAndImport], ['photo', 'PHOTO', 'photo', 'OCR', 'import']);
    expect(ranked.map((c) => c.name)).toEqual(['z/ocr-import', 'z/only-photo']);
  });

  it('omits unmatchedTermsBasis when a successful relaxed retry has zero dropped terms', async () => {
    const query = 'alpha beta gamma the';
    const source = makeStubSource(async (q, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      if (q === query) return [];
      return [makeCandidate('sample/alpha', 'alpha beta gamma helper')];
    });
    const v = await searchRepos({ source, budget: standard() }, { queries: [query], relaxEmpty: true });
    expect(v.queryOutcomes[0]!.relaxed).toMatchObject({
      query: 'alpha beta gamma',
      droppedTerms: [],
      unmatchedTerms: [],
      status: 'ok',
      resultCount: 1,
    });
    expect(v.queryOutcomes[0]!.relaxed!.unmatchedTermsBasis).toBeUndefined();
    expect(v.budget.sessionGaps).toBeUndefined();
  });

  it('records a gap and sessionGaps when request budget skips an eligible relaxed retry', async () => {
    const { source, requests } = arrange();
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests: 1 });
    const v = await searchRepos({ source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(requests).toHaveLength(1);
    expect(v.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(v.gaps.join(' ')).toContain('request budget exhausted');
    expect(v.budget.sessionGaps?.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(v.budget.sessionGaps?.join(' ')).toContain('request budget exhausted');
  });

  it('records a gap and sessionGaps when active time budget skips an eligible relaxed retry', async () => {
    let now = 1_000_000;
    const budget = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxDurationMs: 1_000 }, () => now);
    const source = makeStubSource(async (_q, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      now += 1_500;
      return [];
    });
    const v = await searchRepos({ source, budget }, { queries: [LONG], relaxEmpty: true });
    expect(v.queryOutcomes[0]!.relaxed).toBeUndefined();
    expect(v.gaps.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(v.gaps.join(' ')).toContain('active time budget reached');
    expect(v.budget.sessionGaps?.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(v.budget.sessionGaps?.join(' ')).toContain('active time budget reached');
  });

  it('records a gap with deduplicated count when per-call retry cap skips eligible relaxed retries', async () => {
    const source = makeStubSource(async (_q, _perQuery, opts) => {
      opts?.onHttpRequest?.();
      return [];
    });
    // 5 empty relaxable queries where two share prefix "aa bb cc" -> 4 unique retries -> 1 skipped by cap of 3
    const queries = ['aa bb cc dd', 'aa bb cc ee', 'ff gg hh ii', 'jj kk ll mm', 'nn oo pp qq'];
    const v = await searchRepos({ source, budget: standard() }, { queries, relaxEmpty: true });
    expect(v.gaps.join(' ')).toContain('Skipped 1 eligible zero-hit broader retry(ies)');
    expect(v.gaps.join(' ')).toContain('per-call retry cap of 3 reached');
  });
});
