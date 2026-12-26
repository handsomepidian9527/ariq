import {describe, expect, it} from 'vitest';
import {Explorations, type Explore, type Fact, type Source} from '../../src/application/exploration.ts';
import {checkDecision, type Check} from '../../src/domain/decision.ts';

const source = (n: number, capability: string): Source => ({
  url: `https://example.org/tool-${n}`, kind: 'docs', capability, level: 'inspected', locator: 'overview',
});
const STALE: Fact[] = [
  {key: 'storage', basis: 'past_preference', note: 'prefers a hosted database'},
  {key: 'tool two', basis: 'model_inference', note: 'probably considered too slow'},
];
const QUESTION = {
  step: 'question', dimension: 'storage', prompt: 'Where should data live?',
  options: [{label: 'On device', evidence: 'e1', query: 'embedded store'}, {label: 'Hosted', evidence: 'e2', query: 'managed store'}],
} as const;

function session(facts?: Fact[]) {
  const svc = new Explorations();
  let sessionId: string | undefined;
  const run = (x: Omit<Explore, 'activated'>) => {
    const r = svc.call({activated: true, ...(sessionId ? {sessionId} : {}), ...x} as Explore);
    if (r.sessionId) sessionId = r.sessionId as string;
    return r;
  };
  const observed = run({step: 'observe', query: 'local data store', sources: [source(1, 'embedded storage'), source(2, 'hosted storage')], ...(facts ? {facts} : {})});
  return {run, observed};
}
const promoted = (r: Record<string, unknown>) => ((r.disclosures as string[] | undefined) ?? []).filter(d => /confirmed now/.test(d));

describe('issue 7: recalled preferences never act as hidden filters', () => {
  it('returns identical evidence with and without stale facts, including a candidate the memory disliked', () => {
    const finish = (facts?: Fact[]) => {
      const s = session(facts);
      s.run({step: 'observe', query: 'newer option', sources: [source(3, 'newer storage')]});
      return s.run({step: 'finish'});
    };
    const clean = finish(), stale = finish(STALE);
    expect(stale.evidence).toEqual(clean.evidence);
    expect((stale.evidence as {source: string}[]).map(e => e.source)).toEqual([1, 2, 3].map(n => `https://example.org/tool-${n}`));
    expect(stale.additionalUnshown).toBe(clean.additionalUnshown);
  });

  it.each(['past_preference', 'model_inference'] as const)('a %s does not settle a dimension; only a current answer does', basis => {
    const recalled = session([{key: 'storage', basis, note: 'prefers hosted'}]);
    expect(recalled.run({...QUESTION, options: [...QUESTION.options]}).status).toBe('ask');
    const current = session([{key: 'storage', basis: 'confirmed_now', note: 'must work offline'}]);
    expect(current.run({...QUESTION, options: [...QUESTION.options]}).code).toBe('dimension_already_settled');
  });

  it('a current answer replaces a contrary stale preference and drives the next search', () => {
    const s = session(STALE);
    s.run({...QUESTION, options: [...QUESTION.options]});
    expect(s.run({step: 'answer', choice: 1}).nextPublicQuery).toBe('embedded store');
    s.run({step: 'observe', query: 'embedded store', sources: [source(3, 'embedded engine')]});
    const done = s.run({step: 'finish', format: 'full'});
    expect(done.facts).toContainEqual({key: 'storage', basis: 'confirmed_now', note: 'On device'});
    expect(done.facts).toContainEqual(STALE[0]);
    expect(promoted(done)).toEqual([]);
  });

  it('discloses a remembered fact that was reported as confirmed now without an answer', () => {
    const both: Fact[] = [STALE[0]!, {key: 'Storage', basis: 'confirmed_now', note: 'hosted database'}];
    const done = session(both).run({step: 'finish'});
    expect(promoted(done)).toHaveLength(1);
    expect(promoted(done)[0]).toContain('"storage"');
    expect(done.evidence).toHaveLength(2);
  });

  it('stays quiet for a plain current requirement and for a preference left as a preference', () => {
    expect(promoted(session([{key: 'storage', basis: 'confirmed_now', note: 'offline'}]).run({step: 'finish'}))).toEqual([]);
    expect(promoted(session(STALE).run({step: 'finish'}))).toEqual([]);
  });

  it('forgets facts when a session ends', () => {
    const svc = new Explorations();
    const first = svc.call({activated: true, step: 'observe', query: 'one', sources: [source(1, 'a')], facts: STALE});
    svc.call({activated: true, step: 'finish', sessionId: first.sessionId as string});
    const second = svc.call({activated: true, step: 'observe', query: 'one', sources: [source(1, 'a')]});
    expect(svc.call({activated: true, step: 'finish', format: 'full', sessionId: second.sessionId as string}).facts).toEqual([]);
  });

  it('a historical criterion with blocking evidence never blocks a candidate in the decision table', () => {
    const check = (basis: 'historical' | 'required_now'): Check => ({
      activated: true, candidates: [{id: 'fresh'}],
      criteria: [{id: 'license', kind: 'license', basis: 'required_now'}, {id: 'speed', kind: 'capability', basis}],
      receipts: [
        {id: 'r1', candidate: 'fresh', criterion: 'license', sourceUrl: 'https://example.org/license', locator: 'Section 1', fact: 'Redistribution is granted.', role: 'license', state: 'inspected', direction: 'supports'},
        {id: 'r2', candidate: 'fresh', criterion: 'speed', sourceUrl: 'https://example.org/docs', locator: 'Benchmarks', fact: 'An older release was slow.', role: 'documentation', state: 'inspected', direction: 'blocks'},
      ],
    });
    const past = checkDecision(check('historical')), now = checkDecision(check('required_now'));
    expect(past).toMatchObject({status: 'checked', observed: {supported: ['fresh'], blocked: []}, ignoredHistory: ['speed']});
    expect(now).toMatchObject({status: 'checked', observed: {supported: [], blocked: ['fresh']}});
  });
});
