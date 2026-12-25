import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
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
    for (const name of ['data/dev-queries.json', 'data/dev-answers.json', 'data/holdout-queries.json', 'data/holdout-answers.json', 'PREREGISTRATION.md', 'ADDENDUM.md', 'sealed/sample.mjs', 'sealed/plan.mjs', 'sealed/run.mjs', 'score.mjs'])
      expect(seals, name).toContain(createHash('sha256').update(file(name)).digest('hex'));
  });
});

describe('unknown-unknowns tools', () => {
  const dir = fileURLToPath(new URL('../../evals/unknown-unknowns/', import.meta.url));
  let tmp: string;
  beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), 'uu-')); });
  afterAll(() => rmSync(tmp, {recursive: true, force: true}));
  /** Runs a script with fetch replaced and timers skipped, so nothing reaches the network. */
  const run = (script: string, args: string[], fakeFetch: string) => spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(`globalThis.setTimeout = f => setImmediate(f); globalThis.fetch = ${fakeFetch};`)}`,
    join(dir, script), ...args], {encoding: 'utf8'});
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

  it('resumes every arm from the published results without searching again', () => {
    const results = join(tmp, 'resume.json');
    copyFileSync(join(dir, 'data/dev-results.json'), results);
    const r = run('run.mjs', [join(dir, 'data/dev-queries.json'), results, 'A,B,M,K,P,C,R'], `() => process.exit(9)`);
    expect(r.status, r.stderr).toBe(0);
    expect(read(results)).toEqual(read(join(dir, 'data/dev-results.json')));
  });

  it('makes one README request per curated list and keeps a failed one apart from a missing one', () => {
    const plan = join(tmp, 'c-plan.json'), results = join(tmp, 'c-results.json');
    writeFileSync(plan, JSON.stringify([{task: 'T1', arms: {B: ['thing']}}]));
    const items = ['x/missing', 'x/broken'].map(full_name => ({full_name}));
    const r = run('run.mjs', [plan, results, 'C'], `async u => { console.log('FETCH ' + u); return String(u).includes('/search/')
      ? Response.json(${JSON.stringify({items})}) : new Response('', {status: String(u).includes('missing') ? 404 : 500}); }`);
    expect(r.stdout.match(/FETCH/g)).toHaveLength(3);
    expect(r.stdout).toContain('FETCH https://api.github.com/repos/x/missing/readme');
    expect(read(results).readmes).toMatchObject({'x/missing': {status: 'unavailable'}, 'x/broken': {status: 'failed_500'}});
  });

  it('stops when README requests are rate limited, records nothing for that README, and continues later', () => {
    const plan = join(tmp, 'limit-plan.json'), results = join(tmp, 'limit-results.json');
    writeFileSync(plan, JSON.stringify([{task: 'T1', arms: {B: ['thing']}}]));
    const fetchWith = (readme: string) => `async u => String(u).includes('/search/')
      ? Response.json({items: [{full_name: 'x/list'}]}) : ${readme}`;
    const limited = run('run.mjs', [plan, results, 'C'], fetchWith(`new Response('', {status: 403, headers: {'x-ratelimit-reset': '1798200000'}})`));
    expect(limited.status).toBe(1);
    expect(limited.stderr).toContain('after 2026-12-25T');
    expect(read(results).readmes).toEqual({});
    const resumed = run('run.mjs', [plan, results, 'C'], fetchWith(`new Response('see github.com/a/b')`));
    expect(resumed.status, resumed.stderr).toBe(0);
    expect(read(results).readmes['x/list']).toEqual({status: 'ok', links: ['a/b']});
  });

  it('rejects solution-class queries longer than three words', () => {
    const paths = ['q.json', 'a.txt', 'b.txt', 'out.json'].map(f => join(tmp, f));
    writeFileSync(paths[0]!, JSON.stringify([{task: 'T1', title: 'Water meter reader'}]));
    writeFileSync(paths[1]!, 'T1|one|two|a longer native query is fine\n');
    writeFileSync(paths[2]!, 'T1|one|two|one two three four\n');
    const r = run('plan.mjs', paths, 'null');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('T1: one two three four');
    expect(existsSync(paths[3]!)).toBe(false);
  });

  // One date window with `count` questions, 100 per page. Questions 75 and 190 are already recorded in data/.
  const stackExchange = (count: number) => `async u => {
    const url = new URL(u), ids = Array.from({length: ${count}}, (_, i) => i + 1), json = x => Response.json(x);
    if (url.hostname === 'github.com') return {ok: true, url: String(u)};
    if (url.searchParams.get('filter') === 'total') return json({total: ${count}});
    if (url.pathname.includes('/answers/')) return json({items: url.pathname.split('/').pop().split(';').map(id => ({answer_id: +id, body: '<a href="https://github.com/o/repo' + id + '">x</a>'}))});
    const page = Number(url.searchParams.get('page') ?? 1);
    return json({items: ids.slice(100 * (page - 1), 100 * page).map(id => ({question_id: id, accepted_answer_id: id, title: 'Need', body: 'help'})), has_more: page * 100 < ${count}});
  }`;

  it('samples every page, skips recorded questions, and fills both sets', () => {
    const out = join(tmp, 'new', 'tasks');
    const r = run('sample.mjs', [out, '7', '1'], stackExchange(260));
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({eligible: 258, picked: 100});
    const sets = ['dev', 'holdout'].map(s => read(join(out, `${s}-questions.json`)) as {id: number}[]);
    expect(sets.map(s => s.length)).toEqual([50, 50]);
    const ids = sets.flat().map(q => q.id);
    expect(ids).not.toContain(75);
    expect(ids).not.toContain(190);
    expect(Math.max(...ids)).toBeGreaterThan(200);
  });

  it('writes no task files when too few questions are eligible', () => {
    const out = join(tmp, 'short');
    const r = run('sample.mjs', [out, '7', '1'], stackExchange(100));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('only 99 of 100 tasks');
    expect(existsSync(join(out, 'dev-questions.json'))).toBe(false);
  });
});
