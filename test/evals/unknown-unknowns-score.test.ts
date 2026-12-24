import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
// @ts-expect-error plain JavaScript evaluation script without type declarations
import {mcnemar, score} from '../../evals/unknown-unknowns/score.mjs';

const ok = (...names: string[]) => ({status: 'ok', repos: names.map(name => ({name, topics: []}))});
const plan = [{task: 'T1'}, {task: 'T2'}];
const answers = [{task: 'T1', repo: 'new/name', linkedAs: 'old/name'}, {task: 'T2', repo: 'x/y', linkedAs: 'x/y'}];
const base = () => ({
  searches: {a1: ok('other/one'), a2: ok('x/y'), b1: ok('old/name', 'other/one'), b2: ok()} as Record<string, unknown>,
  readmes: {}, tasks: {T1: {A: ['a1'], B: ['b1']}, T2: {A: ['a2'], B: ['b2']}},
});

describe('unknown-unknowns scorer', () => {
  it('pairs arms by task and accepts a renamed repository', () => {
    const s = score(plan, base(), answers);
    expect(s.A.hits).toEqual(['T2']);
    expect(s.B).toMatchObject({hits: ['T1'], wins: ['T1'], losses: ['T2'], net: 0, empty: 1, p: 1});
  });
  it('stops instead of counting a missing search or answer as a miss', () => {
    const db = base(); delete db.searches.b1;
    expect(() => score(plan, db, answers)).toThrow(/never run/);
    expect(() => score(plan, base(), answers.slice(0, 1))).toThrow(/no answer/);
  });
  it('keeps failed and partial searches apart from empty ones', () => {
    const db = base(); db.searches.b2 = {status: 'failed_403', repos: []};
    expect(score(plan, db, answers).B).toMatchObject({empty: 0, unusable: 1});
  });
  it('uses the exact two-sided McNemar test', () => {
    expect(mcnemar(0, 0)).toBe(1);
    expect(mcnemar(5, 0)).toBeCloseTo(0.0625);
    expect(mcnemar(6, 1)).toBeCloseTo(0.125);
  });
});

describe('published unknown-unknowns results', () => {
  const file = (name: string) => readFileSync(new URL(`../../evals/unknown-unknowns/${name}`, import.meta.url), 'utf8');
  const rescore = (set: string) => score(...['queries', 'results', 'answers'].map(k => JSON.parse(file(`data/${set}-${k}.json`))));
  const summary = (s: ReturnType<typeof rescore>, arm: string) => [s[arm].hits.length, s[arm].wins?.length, s[arm].losses?.length];

  it('recomputes the reported table from the recorded searches', () => {
    const dev = rescore('dev'), holdout = rescore('holdout');
    expect(Object.fromEntries(Object.keys(dev).map(arm => [arm, summary(dev, arm)]))).toEqual({
      K: [3, 0, 7], A: [10, undefined, undefined], B: [3, 3, 10], P: [9, 1, 2], M: [9, 2, 3], C: [0, 0, 10], R: [15, 5, 0],
    });
    expect([summary(holdout, 'A'), summary(holdout, 'R')]).toEqual([[9, undefined, undefined], [13, 9, 5]]);
  });
  it('still has the queries, answers, rules and scripts that were sealed', () => {
    const seals = file('SEALS.sha256');
    for (const name of ['data/dev-queries.json', 'data/dev-answers.json', 'data/holdout-queries.json', 'data/holdout-answers.json', 'PREREGISTRATION.md', 'ADDENDUM.md', 'run.mjs', 'score.mjs'])
      expect(seals, name).toContain(createHash('sha256').update(file(name)).digest('hex'));
  });
});
