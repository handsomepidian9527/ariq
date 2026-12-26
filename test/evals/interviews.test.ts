import { describe, expect, it } from 'vitest';
import { searches } from '../../evals/interviews/searches.ts';
import { Explorations, type Explore, type Fact, type Source } from '../../src/application/exploration.ts';

const seed = 'full text search';
const neutral = 'documentation search';
const fork = {
  dimension: 'deployment',
  prompt: 'Where should the documentation search run?',
  options: [
    { label: 'In the browser', evidence: 'e3', query: 'browser search library' },
    { label: 'Behind an HTTP service', evidence: 'e5', query: 'search HTTP API' },
  ],
};

// Only the two pinned README sections were inspected. A result on any other
// page is a lead, even if the same repository appeared in the initial search.
function page(query: string): Source[] {
  const names = searches.get(query);
  if (!names?.length) throw new Error(`Missing page for ${query}`);
  return names.map(name => {
    const url = `https://github.com/${name}`;
    if (query === seed && name === 'nextapps-de/flexsearch') {
      return { url, kind: 'repository', level: 'inspected', capability: 'Browser search library',
        locator: 'f7ed963096a0792da7b2fd63bb7114b3fbac55ed README.md L84-85' };
    }
    if (query === seed && name === 'manticoresoftware/manticoresearch') {
      return { url, kind: 'repository', level: 'inspected', capability: 'HTTP JSON API',
        locator: 'fe9927dee906fb24fb03bfd5af227dec09969d58 README.md L63' };
    }
    return { url, kind: 'repository', level: 'lead', capability: `Possible match for ${query}` };
  });
}

function interview(facts: Fact[] = []) {
  const session = new Explorations();
  const start = session.call({ activated: true, depth: 'standard', step: 'observe',
    query: seed, sources: page(seed), facts });
  expect(start.status).toBe('recorded');
  return (input: Omit<Explore, 'activated' | 'sessionId'>) =>
    session.call({ activated: true, sessionId: start.sessionId as string, ...input });
}

// The skip arm independently continues the open task with the neutral lookup.
// All arms use exactly one follow-up. Count unique repository URLs, excluding
// the common starting page, even when a new capability generated a new receipt.
function replay(answer: Pick<Explore, 'choice' | 'skip' | 'freeAnswer' | 'newQuery'>, question = fork) {
  const call = interview();
  expect(call({ step: 'question', ...question })).toMatchObject({ status: 'ask', freeAnswer: true, skip: true });
  const result = call({ step: 'answer', ...answer });
  expect(result.status).toBe('answered');
  if (answer.skip) expect(result.nextPublicQuery).toBeUndefined();
  const query = answer.skip ? neutral : result.nextPublicQuery as string;
  const observation = call({ step: 'observe', query, sources: page(query) });
  expect(observation).toMatchObject({ status: 'recorded', followedProposedQuery: answer.skip ? null : true });
  const final = call({ step: 'finish', format: 'full' });
  expect(final).toMatchObject({ status: 'finished', searchesReported: 2, questions: 1, unperformedFollowup: false });
  const initial = new Set(page(seed).map(s => s.url.toLowerCase()));
  const sources = new Set((final.evidence as { source: string }[]).map(e => e.source.toLowerCase()));
  return [...sources].filter(url => !initial.has(url));
}

describe('adaptive interview scenarios (issue 2)', () => {
  it('settled task: blocks re-asking the confirmed deployment choice', () => {
    const call = interview([{ key: 'deployment', basis: 'confirmed_now', note: 'In the browser' }]);
    expect(call({ step: 'question', ...fork }).code).toBe('dimension_already_settled');
    expect(call({ step: 'finish' })).toMatchObject({ questions: 0, pendingQuestion: false });
  });

  it('technical fact: cites the inspected browser example without asking the user', () => {
    const final = interview()({ step: 'finish', picks: ['e3'] });
    expect(final).toMatchObject({ questions: 0, searchesReported: 1, evidence: [
      { source: 'https://github.com/nextapps-de/flexsearch', level: 'inspected', locator: expect.stringContaining('L84-85') },
    ] });
  });

  it('tradeoff: measures new, shared and displaced repositories against skip', () => {
    const skip = replay({ skip: true });
    const browser = replay({ choice: 1 });
    const service = replay({ choice: 2 });
    const desktop = replay({ freeAnswer: 'I need a desktop app', newQuery: 'offline desktop search' });
    const compare = (urls: string[]) => [
      urls.filter(url => !skip.includes(url)).length,
      urls.filter(url => skip.includes(url)).length,
      skip.filter(url => !urls.includes(url)).length,
    ];
    expect(compare(browser)).toEqual([6, 1, 7]);
    expect(compare(service)).toEqual([8, 0, 8]);
    expect(compare(desktop)).toEqual([8, 0, 8]);
    expect(browser.some(url => service.includes(url))).toBe(false);
  });

  it('negative control: distinct query strings can retrieve identical sources', () => {
    const cosmetic = { ...fork, dimension: 'wording', prompt: 'Which wording do you prefer?', options: [
      { label: 'Search documentation', evidence: 'e3', query: 'documentation "search"' },
      { label: 'Documentation search', evidence: 'e5', query: neutral },
    ] };
    expect(replay({ choice: 1 }, cosmetic)).toEqual(replay({ skip: true }, cosmetic));
  });

  it('allows immediate finish after skip or a choice and discloses an unrun search', () => {
    for (const answer of [{ skip: true }, { choice: 1 }]) {
      const call = interview();
      expect(call({ step: 'question', ...fork }).status).toBe('ask');
      expect(call({ step: 'answer', ...answer }).status).toBe('answered');
      expect(call({ step: 'finish' })).toMatchObject({
        status: 'finished', searchesReported: 1, unperformedFollowup: !answer.skip,
        ...(!answer.skip && { researchOutcome: 'incomplete', pendingFollowupQuery: 'browser search library' }),
      });
    }
  });
});
