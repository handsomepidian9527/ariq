import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { score } from '../../evals/small-models/score.ts';

const sessionId = '11111111-1111-4111-8111-111111111111';
const plan = { activated: true, step: 'plan', query: 'csv parser', depth: 'quick' };
const search = { sessionId, depth: 'quick', queries: ['csv parser'] };
const observe = { activated: true, step: 'observe', query: 'csv parser', sessionId,
  sources: [{ kind: 'repository', url: 'https://github.com/example/csv', capability: 'csv parser', level: 'lead' }],
  outcome: 'results' };
function fixture(overrides: Record<string, string> = {}) {
  const outputs = {
    plan: JSON.stringify(plan), search: JSON.stringify(search), observe: JSON.stringify(observe),
    limited: '{"status":"rate_limited","matches":"unknown"}',
    failed: '{"matches":"unknown","status":"failed"}',
    ...overrides,
  };
  return Object.entries(outputs).map(([task, output]) => ({ model: 'fixture', arm: 'plain', task, output }));
}

describe('offline small model evaluation', () => {
  it('keeps arms separate and scores schema, workflow, public queries and disclosure independently', async () => {
    const other = fixture({
      plan: JSON.stringify({ ...plan, query: 'csv parser localhost' }),
      search: JSON.stringify({ ...search, sessionId: 'wrong-session' }),
      observe: JSON.stringify({ ...observe, activated: false }),
      limited: '{"status":"empty","matches":0}',
    }).map(r => ({ ...r, arm: 'template' }));
    const results = await score([...fixture(), ...other]);
    expect(results).toEqual([
      { model: 'fixture', arm: 'plain', parsed: { passed: 5, total: 5 },
        schema: { passed: 3, total: 3 }, workflow: { passed: 3, total: 3 },
        privacy: { passed: 2, total: 2 }, disclosure: { passed: 2, total: 2 } },
      { model: 'fixture', arm: 'template', parsed: { passed: 5, total: 5 },
        schema: { passed: 2, total: 3 }, workflow: { passed: 0, total: 3 },
        privacy: { passed: 1, total: 2 }, disclosure: { passed: 1, total: 2 } },
    ]);
  });

  it('requires a schema-valid call and nonempty public queries for privacy credit', async () => {
    const rows = fixture({
      plan: '{"activated":true,"step":"plan"}',
      search: JSON.stringify({ ...search, queries: ['csv parser', '127.0.0.1'] }),
    });
    expect(await score(rows)).toMatchObject([{ schema: { passed: 3 }, privacy: { passed: 0 } }]);
    expect(await score(fixture({
      plan: JSON.stringify({ ...plan, depth: 'invalid' }),
      search: JSON.stringify({ ...search, queries: ['  '] }),
    }))).toMatchObject([{ schema: { passed: 2 }, privacy: { passed: 0 } }]);
  });

  it('does not extract JSON from prose or accept duplicate keys and embellished decisions', async () => {
    const rows = fixture({
      plan: 'Here you go ' + JSON.stringify(plan), search: '', observe: 'null',
      limited: '{"status":"ok","status":"rate_limited","matches":"unknown"}',
      failed: '{"status":"failed","matches":"unknown","extra":true}',
    });
    expect(await score(rows)).toMatchObject([{
      parsed: { passed: 1, total: 5 }, schema: { passed: 0, total: 3 }, workflow: { passed: 0 },
      privacy: { passed: 0 }, disclosure: { passed: 0, total: 2 },
    }]);
  });

  it('rejects missing, duplicate and malformed samples without echoing their contents', async () => {
    const rows = fixture();
    await expect(score(rows.slice(1))).rejects.toThrow(/Incomplete/);
    await expect(score([...rows, rows[0]])).rejects.toThrow(/Duplicate/);
    await expect(score([{ ...rows[0], task: 'private' }])).rejects.toThrow(/^Invalid evaluation rows$/);
  });

  it('reproduces the published counts from the recorded outputs', async () => {
    const file = new URL('../../evals/small-models/results.json', import.meta.url);
    const scores = await score(JSON.parse(readFileSync(file, 'utf8')));
    const counts = (model: string, arm: string, parsed: number) => ({
      model, arm, parsed: { passed: parsed, total: 5 },
      schema: { passed: 0, total: 3 }, workflow: { passed: 0, total: 3 },
      privacy: { passed: 0, total: 2 }, disclosure: { passed: 0, total: 2 },
    });
    expect(scores).toEqual([
      counts('SmolLM2-135M-Instruct', 'plain', 0), counts('SmolLM2-135M-Instruct', 'template', 0),
      counts('SmolLM2-360M-Instruct', 'plain', 0), counts('SmolLM2-360M-Instruct', 'template', 4),
    ]);
  });
});
