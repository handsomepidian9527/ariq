import {describe, expect, it} from 'vitest';
import {searchRepos} from '../../src/application/search-repos.ts';
import {BudgetTracker} from '../../src/domain/budget.ts';
import {demotionReasons, hasSingleDayHistory, mergeResultsWithStats, type Candidate} from '../../src/domain/candidate.ts';
import {DEPTH_PRESETS} from '../../src/domain/depth.ts';
import {parseRepoName} from '../../src/domain/repo-name.ts';
import {GitHubRestSource} from '../../src/infrastructure/github/github-rest-source.ts';

/** GitHub search items as the API returns them, reduced to the fields that matter. */
const item = (full_name: string, extra: Record<string, unknown> = {}) => ({
  full_name, html_url: `https://github.com/${full_name}`, description: 'Reads water meters from a camera', stargazers_count: 0,
  created_at: '2025-01-01T00:00:00Z', pushed_at: '2025-06-01T00:00:00Z', license: {spdx_id: 'MIT'}, topics: [], archived: false,
  language: 'Python', default_branch: 'main', open_issues_count: 0, size: 120, fork: false, is_template: false,
  private: false, visibility: 'public', ...extra,
});
const useful = item('solo/meter-reader', {stargazers_count: 2});
const newTool = item('solo/one-evening', {stargazers_count: 1, created_at: '2025-06-01T00:00:00Z', pushed_at: '2025-06-01T09:00:00Z', license: null});
const emptyTemplate = item('org/starter', {stargazers_count: 40, is_template: true, description: null});
const goodTemplate = item('org/documented-template', {is_template: true});
const archivedFork = item('copy/meter-reader', {stargazers_count: 900, fork: true, archived: true});
const activeFork = item('team/meter-reader', {fork: true});
const archivedOriginal = item('old/meter', {archived: true});
const zeroSize = item('someone/idea', {size: 0});
const shell = item('someone/untitled', {description: null, size: 3});

const run = async (items: unknown[], limits = {}) => {
  let requests = 0;
  const source = new GitHubRestSource({version: 'test', token: 'synthetic-token', fetch: (async () => { requests += 1; return new Response(JSON.stringify({items}), {status: 200}); }) as typeof fetch});
  const budget = new BudgetTracker('standard', {...DEPTH_PRESETS.standard, ...limits});
  return {result: await searchRepos({source, budget}, {queries: ['water meter']}), requests};
};

describe('issue 5: low-star discovery with explained demotion', () => {
  it('keeps small real tools above empty templates, shells, and archived forks, whatever their stars', async () => {
    const {result, requests} = await run([archivedFork, emptyTemplate, zeroSize, shell, useful, newTool]);
    expect(result.candidates.map(c => c.name)).toEqual([
      'solo/meter-reader', 'solo/one-evening', 'copy/meter-reader', 'org/starter', 'someone/idea', 'someone/untitled',
    ]);
    expect(requests).toBe(1);
  });

  it('names the reason on every demoted candidate and nowhere else', async () => {
    const {result} = await run([archivedFork, emptyTemplate, zeroSize, shell, useful, goodTemplate, activeFork, archivedOriginal]);
    const reasons = Object.fromEntries(result.candidates.map(c => [c.name, c.demotedFor]));
    expect(reasons).toEqual({
      'copy/meter-reader': ['archived_fork'], 'org/starter': ['undescribed_template'], 'someone/idea': ['zero_size'], 'someone/untitled': ['empty_shell'],
      'solo/meter-reader': undefined, 'org/documented-template': undefined, 'team/meter-reader': undefined, 'old/meter': undefined,
    });
    expect(result.candidateStats.demotedCount).toBe(4);
    expect(result.gaps.join(' ')).toMatch(/Sorted 4 candidate\(s\) last/);
  });

  it('lists demoted candidates that the cap removed, so nothing disappears silently', async () => {
    const {result} = await run([shell, archivedFork, useful, newTool], {maxCandidates: 2});
    expect(result.candidates.map(c => c.name)).toEqual(['solo/meter-reader', 'solo/one-evening']);
    expect(result.candidateStats.demotedNotReturned).toEqual([
      {name: 'someone/untitled', reasons: ['empty_shell']}, {name: 'copy/meter-reader', reasons: ['archived_fork']},
    ]);
    expect(result.gaps.join(' ')).toContain('demotedNotReturned');
  });

  it.each([[8, 8], [9, 8]])('with %i demoted candidates cut, lists %i, counts all, and states the limit', async (cut, listed) => {
    const shells = Array.from({length: cut}, (_, i) => item(`someone/untitled-${i}`, {description: null}));
    const {result} = await run([...shells, useful], {maxCandidates: 1});
    expect(result.candidates.map(c => c.name)).toEqual(['solo/meter-reader']);
    expect(result.candidateStats.demotedNotReturned?.map(d => d.name)).toEqual(shells.slice(0, listed).map(s => s.full_name));
    expect(result.candidateStats.demotedCount).toBe(cut);
    expect(result.gaps.join(' ')).toContain('demotedNotReturned (lists at most 8)');
  });

  // Synthetic items only. Each would be demoted, and listed when the cap cuts it, if it were public.
  const secret = 'canary-7731';
  const demotable = [
    item(`${secret}/shell`, {description: null, size: 0}),
    item(`${secret}/fork`, {description: secret, fork: true, archived: true}),
    item(`${secret}/template`, {description: null, is_template: true, stargazers_count: 7}),
    item(`${secret}/one-day`, {description: secret, pushed_at: '2025-01-01T01:00:00Z'}),
  ];
  const publicItems = [shell, archivedFork, emptyTemplate, zeroSize, useful, newTool];
  const withoutTimes = (value: unknown) => JSON.stringify(value).replace(/"(elapsedMs|activeResearchMs|sessionAgeMs)":\d+/g, '');

  it.each([
    ['private', {private: true, visibility: 'private'}],
    ['internal', {private: true, visibility: 'internal'}],
    ['contradictory', {private: false, visibility: 'private'}],
  ])('%s repositories leave no trace in the order, counts, demotion list, or gaps', async (_label, flags) => {
    const hidden = demotable.map(d => ({...d, ...flags}));
    for (const maxCandidates of [1, 2, 15]) {
      const clean = await run(publicItems, {maxCandidates});
      const mixed = await run([...hidden, ...publicItems, ...hidden], {maxCandidates});
      expect(withoutTimes(mixed.result)).toBe(withoutTimes(clean.result));
    }
    const only = await run(hidden, {maxCandidates: 1}), none = await run([], {maxCandidates: 1});
    expect(withoutTimes(only.result)).toBe(withoutTimes(none.result));
  });

  it('repositories without visibility flags are left out of the demotion list and only make the search partial', async () => {
    const unknown = demotable.map(({private: _p, visibility: _v, ...rest}) => rest);
    const {result} = await run([...unknown, ...publicItems], {maxCandidates: 1});
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.candidateStats).toEqual((await run(publicItems, {maxCandidates: 1})).result.candidateStats);
    expect(result.queryOutcomes[0]?.status).toBe('partial');
  });

  it('control: the same repositories are listed when public', async () => {
    const {result} = await run([...demotable, ...publicItems], {maxCandidates: 1});
    expect(result.candidateStats.demotedNotReturned?.map(d => d.name)).toEqual(expect.arrayContaining([`${secret}/shell`, `${secret}/fork`, `${secret}/template`]));
  });

  it('shows single-day history without changing the order', async () => {
    for (const order of [[newTool, useful], [useful, newTool]]) {
      const {result} = await run(order);
      expect(result.candidates.map(c => [c.name, c.singleDayHistory])).toEqual(order.map(o => [o.full_name, o === newTool ? true : undefined]));
    }
  });

  it('does not claim single-day history for a fork whose last push predates the fork', async () => {
    const untouchedFork = item('copy/untouched', {fork: true, created_at: '2025-06-01T00:00:00Z', pushed_at: '2023-03-01T00:00:00Z'});
    const {result} = await run([untouchedFork]);
    expect(result.candidates[0]).not.toHaveProperty('singleDayHistory');
  });

  it('treats a long description made only of spaces as no description', async () => {
    const blank = ' '.repeat(300);
    const {result} = await run([{...emptyTemplate, description: blank}, {...shell, description: blank}, useful]);
    expect(result.candidates.map(c => c.name)).toEqual([useful.full_name, emptyTemplate.full_name, shell.full_name]);
    expect(result.candidates[1]!.demotedFor).toContain('undescribed_template');
    expect(result.candidates[2]!.demotedFor).toContain('empty_shell');
  });

  it.each([null, undefined])('does not claim single-day history when the push date is %s', async pushed_at => {
    const {result} = await run([item('solo/unknown-push', {pushed_at})]);
    expect(result.candidates[0]).not.toHaveProperty('singleDayHistory');
  });

  it('leaves the inspected repository as it was, without the search-only fields', async () => {
    const source = new GitHubRestSource({version: 'test', fetch: (async () => new Response(JSON.stringify(archivedFork), {status: 200})) as typeof fetch});
    const inspected = await source.repository(parseRepoName('copy/meter-reader'));
    for (const field of ['createdAt', 'sizeKb', 'fork', 'isTemplate']) expect(inspected).not.toHaveProperty(field);
  });

  it('never demotes for stars alone or for metadata that is missing', () => {
    const bare: Candidate = {
      name: parseRepoName('a/b'), url: 'https://github.com/a/b', description: 'A tool', stars: 0, pushedAt: '2025-01-01T00:00:00Z',
      license: null, topics: [], archived: false, language: null,
    };
    expect(demotionReasons(bare)).toEqual([]);
    expect(hasSingleDayHistory(bare)).toBe(false);
    const order = (stars: number[]) => mergeResultsWithStats([{query: 'q', candidates: stars.map((n, i) => ({...bare, name: parseRepoName(`a/r${i}`), stars: n}))}], 9).candidates.map(c => c.name);
    expect(order([0, 5000, 2])).toEqual(['a/r0', 'a/r1', 'a/r2']);
  });
});
