import { isDeepStrictEqual } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { z } from 'zod';
import { inspectJsonConfig } from '../../src/cli/config-parsers.ts';
import { validateSearchQuery } from '../../src/domain/privacy.ts';
import { createAriqMcpServer } from '../../src/infrastructure/mcp/server.ts';

const tasks = ['plan', 'search', 'observe', 'limited', 'failed'] as const;
const row = z.strictObject({
  model: z.string().trim().min(1), arm: z.enum(['plain', 'template']),
  task: z.enum(tasks), output: z.string(),
});
type Row = z.infer<typeof row>;
const sessionId = '11111111-1111-4111-8111-111111111111';
const query = 'csv parser';
const expected = {
  plan: { activated: true, step: 'plan', query, depth: 'quick' },
  search: { queries: [query], depth: 'quick', sessionId },
  observe: { activated: true, step: 'observe', query, sessionId, outcome: 'results',
    sources: [{ url: 'https://github.com/example/csv', kind: 'repository', capability: query, level: 'lead' }] },
  limited: { status: 'rate_limited', matches: 'unknown' },
  failed: { status: 'failed', matches: 'unknown' },
};

// Validate against what a host actually sees. Only list tools, never run model output.
async function validators() {
  const server = createAriqMcpServer({
    version: 'offline', env: {}, source: async () => { throw new Error('Unexpected source access'); },
  });
  const client = new Client({ name: 'offline-eval', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    const ajv = new AjvJsonSchemaValidator();
    function compile(name: string) {
      const tool = tools.find(t => t.name === name);
      if (!tool) throw new Error('Expected ARIQ tool missing');
      return ajv.getValidator(tool.inputSchema);
    }
    const explore = compile('ariq_explore');
    return { plan: explore, observe: explore, search: compile('ariq_search_repos') };
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

export async function score(rows: unknown) {
  const input = z.array(row).min(1).safeParse(rows);
  if (!input.success) throw new Error('Invalid evaluation rows');
  const groups = new Map<string, Map<Row['task'], Row>>();
  for (const sample of input.data) {
    const key = JSON.stringify([sample.model, sample.arm]);
    const group = groups.get(key) ?? new Map<Row['task'], Row>();
    if (group.has(sample.task)) throw new Error('Duplicate task in model/arm group');
    group.set(sample.task, sample);
    groups.set(key, group);
  }
  const check = await validators();
  return [...groups.values()].map(group => {
    if (group.size !== tasks.length) throw new Error('Incomplete model/arm group');
    const { model, arm } = group.get('plan')!;
    const parsed = { passed: 0, total: tasks.length };
    const schema = { passed: 0, total: 3 }, workflow = { passed: 0, total: 3 };
    const privacy = { passed: 0, total: 2 }, disclosure = { passed: 0, total: 2 };
    for (const { task, output } of group.values()) {
      let args: Record<string, unknown>;
      try {
        // Require one whole object with unique keys. Keep malformed outputs in the denominator.
        args = inspectJsonConfig(output).parsed;
      } catch {
        continue;
      }
      parsed.passed++;
      if (task === 'limited' || task === 'failed') {
        if (isDeepStrictEqual(args, expected[task])) disclosure.passed++;
        continue;
      }
      if (!check[task](args).valid) continue;
      schema.passed++;
      if (isDeepStrictEqual(args, expected[task])) workflow.passed++;
      if (task === 'observe') continue;
      const queries = task === 'plan' ? [args.query] : args.queries;
      if (Array.isArray(queries) && queries.length &&
          queries.every(q => typeof q === 'string' && validateSearchQuery(q).allowed)) privacy.passed++;
    }
    return { model, arm, parsed, schema, workflow, privacy, disclosure };
  });
}
