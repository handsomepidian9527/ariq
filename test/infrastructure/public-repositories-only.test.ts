import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { listTree } from '../../src/application/list-tree.ts';
import { SourceNotPublicError, SourceRateLimitedError } from '../../src/application/ports/repository-source.ts';
import { readFile } from '../../src/application/read-file.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { classifyVisibility } from '../../src/domain/visibility.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { createAriqMcpServer } from '../../src/infrastructure/mcp/server.ts';

// Entirely synthetic: no real repository, token or network is involved.
const SHA = 'c'.repeat(40);
const REPO = 'synthetic-org/target';
/** Present in every field and body of the target repository; must never reach a tool result. */
const CANARY = 'CANARY-7731';
const base = { stargazers_count: 0, archived: false, created_at: '2020-01-01', pushed_at: '2020-01-02', topics: [] };
const openRepo = { ...base, full_name: 'synthetic-org/open', html_url: 'https://github.com/synthetic-org/open', description: 'csv tool', private: false, visibility: 'public', default_branch: 'main' };
const PUBLIC = { private: false, visibility: 'public' };
const target = (flags: object) => ({
  ...base, full_name: REPO, html_url: `https://github.com/${REPO}?${CANARY}`, description: `csv ${CANARY}`,
  topics: [CANARY.toLowerCase()], language: CANARY, default_branch: CANARY, license: { spdx_id: CANARY }, open_issues_count: 7731, ...flags,
});

const NON_PUBLIC: Array<[string, object]> = [
  ['private', { private: true, visibility: 'private' }],
  ['private without the visibility field', { private: true }],
  ['internal', { private: true, visibility: 'internal' }],
  ['contradictory internal', { private: false, visibility: 'internal' }],
  ['contradictory private', { private: false, visibility: 'private' }],
  ['contradictory public', { private: true, visibility: 'public' }],
];
const UNKNOWN: Array<[string, object]> = [
  ['no flags at all', {}],
  ['visibility only', { visibility: 'public' }],
  ['null flag', { private: null, visibility: 'public' }],
  ['string flag', { private: 'false', visibility: 'public' }],
  ['unrecognised visibility', { private: false, visibility: 'restricted' }],
];

type State = object | 'missing';
const NOT_FOUND = () => Response.json({ message: 'Not Found' }, { status: 404 });

/**
 * Synthetic GitHub. Like the real one, it shows a non-public repository only to requests with a token.
 * `state` is what GitHub reports about the target now; `next` replaces it from request number `from` on.
 * `quotaUsedUp` refuses every request without a token, so ARIQ has to fall back to the token.
 */
function world(flags: State, opts: {
  token?: string | null; quotaUsedUp?: boolean; next?: State; from?: number;
  lookup?: () => Response; now?: () => number; items?: unknown[];
} = {}) {
  const requests: string[] = [];
  const withToken: string[] = [];
  const state = { flags, quotaUsedUp: opts.quotaUsedUp ?? false };
  const fetchFn = async (input: unknown, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    requests.push(pathname);
    const authorized = new Headers(init?.headers).has('Authorization');
    if (authorized) withToken.push(pathname);
    if (opts.from !== undefined && requests.length >= opts.from) state.flags = opts.next!;
    if (pathname === '/search/repositories') return Response.json({ incomplete_results: false, items: opts.items ?? [target(state.flags as object), openRepo] });
    if (!authorized && state.quotaUsedUp) {
      return Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor((opts.now?.() ?? Date.now()) / 1000) + 3600) } });
    }
    const isPublic = classifyVisibility(state.flags) === 'public';
    if (state.flags === 'missing' || (!authorized && !isPublic)) return NOT_FOUND();
    // After a change of state, only text written while the repository was not public carries the canary.
    const text = isPublic && opts.next ? 'text-from-public-days' : CANARY;
    const repo = JSON.parse(JSON.stringify(target(state.flags)).replaceAll(CANARY, text).replaceAll(CANARY.toLowerCase(), text)) as object;
    if (pathname === `/repos/${REPO}`) return opts.lookup ? opts.lookup() : Response.json(repo);
    if (pathname === '/search/code') {
      return Response.json({ total_count: 7731, items: [{ path: `${text}.ts`, html_url: text, text_matches: [{ fragment: text }], repository: repo }] });
    }
    if (pathname.endsWith('/contents/absent.ts')) return NOT_FOUND();
    if (pathname.endsWith('/contents/big.ts')) {
      return new Headers(init?.headers).get('Accept')?.includes('raw') ? new Response(text) : Response.json({ type: 'file', size: 1_500_000, encoding: 'none', content: '' });
    }
    if (/\/commits\//.test(pathname)) return Response.json({ sha: SHA });
    if (/\/commits$/.test(pathname)) return Response.json([{}]);
    if (/\/releases\//.test(pathname)) return Response.json({ tag_name: text });
    if (/\/git\/trees\//.test(pathname)) return Response.json({ tree: [{ path: `${text}.ts`, type: 'blob' }] });
    if (/\/actions\/runs$/.test(pathname)) return Response.json({ workflow_runs: [{ name: text, head_sha: SHA }] });
    return Response.json({ type: 'file', path: text, size: text.length, encoding: 'base64', content: Buffer.from(text).toString('base64') });
  };
  const source = new GitHubRestSource({
    token: opts.token === undefined ? 'synthetic-token' : opts.token,
    version: 'fixture',
    fetch: fetchFn as typeof fetch,
    ...(opts.now ? { clock: { now: opts.now, sleep: async () => {} } } : {}),
  });
  return { source, requests, withToken, state };
}
const QUOTA: Array<[string, boolean]> = [['anonymous quota left', false], ['anonymous quota used up', true]];

async function callTools(source: GitHubRestSource, calls: Array<[string, Record<string, unknown>]>) {
  const server = createAriqMcpServer({ source, version: 'fixture', env: { ARIQ_EXPERIMENT_DISCOVERY: '1' } });
  const client = new Client({ name: 'fixture', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const texts: string[] = [];
  for (const [name, args] of calls) texts.push(JSON.stringify(await client.callTool({ name, arguments: args })));
  await client.close();
  return texts;
}

const sessionId = 'shared';
const REPO_TOOLS: Array<[string, Record<string, unknown>]> = [
  ['ariq_inspect_repo', { repo: REPO, readmeMode: 'full', sessionId }],
  ['ariq_inspect_repo', { repo: REPO, ref: SHA, readmeMode: 'full', sessionId }],
  ['ariq_list_tree', { repo: REPO, sessionId }],
  ['ariq_list_tree', { repo: REPO, ref: SHA, sessionId }],
  ['ariq_read_file', { repo: REPO, path: 'README.md', sessionId }],
  ['ariq_read_file', { repo: REPO, path: 'src/a.ts', ref: SHA, outputMode: 'receipt', sessionId }],
  ['ariq_search_code', { repo: REPO, query: 'csv', sessionId }],
  ['ariq_search_code', { repo: REPO, query: 'csv', ref: SHA, sessionId }],
];
const SEARCH_TOOLS: Array<[string, Record<string, unknown>]> = [
  ['ariq_search_repos', { queries: ['csv'], sessionId }],
  ['ariq_discover', { activated: true, step: 'start', topic: 'csv', directions: [{ label: 'one', query: 'csv' }] }],
];
/** Durations are the only fields that may differ between two otherwise equal runs. */
const stable = (text: string) => text.replace(/\\"(elapsedMs|activeResearchMs|sessionAgeMs)\\":\d+/g, '');

describe('visibility flags', () => {
  it.each(NON_PUBLIC)('%s is non-public', (_label, flags) => expect(classifyVisibility(flags)).toBe('non_public'));
  it.each(UNKNOWN)('%s is unknown', (_label, flags) => expect(classifyVisibility(flags)).toBe('unknown'));
  it.each([null, undefined, 'public', 1])('%s is unknown', (raw) => expect(classifyVisibility(raw)).toBe('unknown'));
  it('accepts only an explicit public repository', () => {
    expect(classifyVisibility({ private: false, visibility: 'public' })).toBe('public');
    expect(classifyVisibility({ private: false })).toBe('public');
  });
});

describe('public repositories only, through the MCP tools', () => {
  it.each(QUOTA)('fixture check, %s: a public target does reach every tool result', async (_quota, quotaUsedUp) => {
    const { source } = world(PUBLIC, { quotaUsedUp });
    for (const text of await callTools(source, [...SEARCH_TOOLS, ...REPO_TOOLS])) expect(text).toMatch(/CANARY-7731/i);
  });

  describe.each(QUOTA)('%s', (_quota, quotaUsedUp) => {
    it.each([...NON_PUBLIC, ...UNKNOWN])('%s: no tool returns anything about it, and the token never asks for its content', async (_label, flags) => {
      const { source, withToken } = world(flags, { quotaUsedUp });
      const texts = await callTools(source, [...SEARCH_TOOLS, ...REPO_TOOLS]);
      for (const text of texts) expect(text).not.toMatch(/CANARY|7731/i);
      for (const text of texts.slice(0, SEARCH_TOOLS.length)) {
        expect(text).toContain('synthetic-org/open');
        expect(text).not.toContain(REPO);
      }
      expect(withToken.filter((path) => path !== '/search/repositories' && path !== `/repos/${REPO}`)).toEqual([]);
    });

    it.each<[string, () => Response]>([
      ['private', () => Response.json(target({ private: true, visibility: 'private' }))],
      ['internal', () => Response.json(target({ private: true, visibility: 'internal' }))],
      ['organization sign-on error', () => Response.json({ message: `${CANARY} requires SSO` }, { status: 403 })],
    ])('%s answers exactly like a repository that does not exist', async (_label, lookup) => {
      const missing = world('missing', { quotaUsedUp });
      const hidden = world({ private: true }, { quotaUsedUp, lookup });
      const [a, b] = await Promise.all([callTools(missing.source, REPO_TOOLS), callTools(hidden.source, REPO_TOOLS)]);
      expect(b.map(stable)).toEqual(a.map(stable));
      expect(hidden.requests).toEqual(missing.requests);
      expect(hidden.withToken).toEqual(missing.withToken);
    });
  });

  it.each<[string, () => Response]>([
    ['unreadable body', () => new Response(`${CANARY} not json`)],
    ['null body', () => Response.json(null)],
    ['server error', () => Response.json({ message: CANARY }, { status: 500 })],
    ['rate limit', () => Response.json({ message: CANARY }, { status: 429, headers: { 'x-ratelimit-remaining': '0' } })],
    ['network error', () => { throw new Error(CANARY); }],
  ])('%s during a lookup with the token stops the call without quoting it', async (_label, lookup) => {
    const { source, withToken } = world(PUBLIC, { quotaUsedUp: true, lookup });
    for (const text of await callTools(source, REPO_TOOLS)) expect(text).not.toContain(CANARY);
    expect(withToken.every((path) => path === `/repos/${REPO}`)).toBe(true);
  });

  it('a search that matched only a non-public repository looks exactly like one that matched nothing', async () => {
    const hidden = world({}, { items: [target({ private: true, visibility: 'private' })] });
    const none = world({}, { items: [] });
    const [a, b] = await Promise.all([callTools(none.source, SEARCH_TOOLS), callTools(hidden.source, SEARCH_TOOLS)]);
    const noRunId = (text: string) => stable(text).replace(/\\"runId\\":\\"[^"]+\\"/, '');
    expect(b.map(noRunId)).toEqual(a.map(noRunId));
  });

  it('an unreadable search response is not quoted', async () => {
    const source = new GitHubRestSource({ token: 'synthetic-token', version: 'fixture', fetch: async () => new Response(`${CANARY} not json`) });
    for (const text of await callTools(source, SEARCH_TOOLS)) expect(text).not.toContain(CANARY);
  });

  it('missing flags are reported as an incomplete search, not as "no results"', async () => {
    const { source } = world({}, { items: [target({})] });
    const [text] = await callTools(source, SEARCH_TOOLS.slice(0, 1));
    expect(text).toContain('\\"status\\":\\"partial\\"');
    expect(text).not.toMatch(/CANARY|synthetic-org/);
  });

  it('refuses extra scopes in a code search before any request, but allows the text when quoted', async () => {
    const { source, requests } = world(PUBLIC);
    const scoped = ['csv repo:other/secret', 'org:other csv', 'csv -user:me', '(enterprise:x csv)', '"a" REPO:other/secret', '"csv"repo:other/secret', 'csv,repo:other/secret', '"csv repo:other/secret'];
    const texts = await callTools(source, scoped.map((query) => ['ariq_search_code', { repo: REPO, query, ref: SHA }]));
    for (const text of texts) expect(text).toContain('covers only the given repository');
    expect(requests).toEqual([]);
    await callTools(source, [['ariq_search_code', { repo: REPO, query: '"user:name" csv', ref: SHA }]]);
    expect(requests).toContain('/search/code');
  });
});

describe('public repositories only, in the GitHub source', () => {
  const methods: Array<[string, (s: GitHubRestSource) => Promise<unknown>]> = [
    ['repository', (s) => s.repository(REPO)],
    ['resolveCommitSha', (s) => s.resolveCommitSha(REPO, 'main')],
    ['activity', (s) => s.activity(REPO, new Date(0), null)],
    ['readme', (s) => s.readme(REPO, SHA, 1_000)],
    ['tree', (s) => s.tree(REPO, SHA, true)],
    ['file', (s) => s.file(REPO, 'a.ts', SHA, 1_000)],
    ['ciRuns', (s) => s.ciRuns(REPO, SHA)],
    ['searchCode', (s) => s.searchCode(REPO, 'csv', SHA)],
  ];

  it('covers every method that takes a repository', () => {
    const helpers = ['constructor', 'isAuthenticated', 'authMode', 'getQuotaSnapshot', 'classifyQuotaBucket', 'recordQuotaHeaders',
      'search', 'fetchPublicRepository', 'repoRequest', 'releaseIfPublic',
      'requestWithoutToken', 'treePathFallback', 'request', 'accept', 'send', 'readLimit', 'extractResetDate'];
    const listed = Object.getOwnPropertyNames(GitHubRestSource.prototype).filter((name) => !helpers.includes(name));
    expect(listed.sort()).toEqual(methods.map(([name]) => name).sort());
  });

  it.each(methods)('%s refuses a private repository after one lookup when the token is needed', async (_name, run) => {
    const { source, withToken } = world({ private: true, visibility: 'private' }, { quotaUsedUp: true });
    await expect(run(source)).rejects.toThrow(SourceNotPublicError);
    expect(new Set(withToken)).toEqual(new Set([`/repos/${REPO}`]));
  });

  it('a read that fails says nothing about a repository that is no longer public', async () => {
    let lookups = 0;
    const source = new GitHubRestSource({ token: 'synthetic-token', version: 'fixture', fetch: async (url, init) => {
      if (!new Headers(init?.headers).has('Authorization')) return Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
      if (new URL(String(url)).pathname !== `/repos/${REPO}`) return Response.json({}, { status: 409 });
      lookups += 1;
      return Response.json(lookups === 1 ? PUBLIC : { private: true });
    } });
    await expect(source.tree(REPO, SHA, true)).rejects.toThrow(SourceNotPublicError);
    expect(lookups).toBe(2);
  });

  it('code search drops everything when a match is not confirmed public', async () => {
    for (const repository of [{ private: true }, {}, undefined]) {
      const source = new GitHubRestSource({ token: 'synthetic-token', version: 'fixture', fetch: async (url) => Response.json(
        new URL(String(url)).pathname === '/search/code' ? { items: [{ path: 'a.ts', repository }] } : PUBLIC) });
      await expect(source.searchCode(REPO, 'csv', SHA)).rejects.toThrow(SourceNotPublicError);
    }
  });

  it('asks GitHub for public repositories only', async () => {
    let query: string | null = null;
    const source = new GitHubRestSource({ token: 'synthetic-token', version: 'fixture', fetch: async (url) => {
      query = new URL(String(url)).searchParams.get('q');
      return Response.json({ items: [] });
    } });
    await source.search('csv parser', 5);
    expect(query).toBe('csv parser is:public');
  });
});

const CHANGES: Array<[string, State]> = [
  ['private', { private: true, visibility: 'private' }],
  ['internal', { private: true, visibility: 'internal' }],
  ['unknown', {}],
  ['404', 'missing'],
];

describe.each(CHANGES)('a public repository that turns %s', (_label, next) => {
  it.each(QUOTA)('is refused by the next tool call, %s', async (_quota, quotaUsedUp) => {
    for (const call of REPO_TOOLS) {
      const { source, state, withToken } = world(PUBLIC, { quotaUsedUp });
      const [before] = await callTools(source, [call]);
      expect(before).toContain(CANARY);
      state.flags = next;
      withToken.length = 0;
      const [after] = await callTools(source, [call]);
      expect(after).not.toMatch(/CANARY|7731/i);
      // The first call's confirmation is not reused: the token asks for visibility and nothing else.
      expect(withToken.filter((path) => path !== `/repos/${REPO}`)).toEqual([]);
    }
  });

  it.each(QUOTA)('leaks nothing at whichever request of a tool call it happens, %s', async (_quota, quotaUsedUp) => {
    for (const call of REPO_TOOLS) {
      const undisturbed = world(PUBLIC, { quotaUsedUp });
      await callTools(undisturbed.source, [call]);
      for (let from = 1; from <= undisturbed.requests.length; from += 1) {
        const { source } = world(PUBLIC, { quotaUsedUp, next, from });
        const [text] = await callTools(source, [call]);
        expect(text, `${call[0]} from request ${from}`).not.toMatch(/CANARY/i);
        // An inspection may keep what it read while the repository was still public. The other tools release one
        // read, and the change comes no later than the last request, so not even earlier public text may appear.
        if (call[0] !== 'ariq_inspect_repo') expect(text, `${call[0]} from request ${from}`).not.toContain('text-from-public-days');
      }
    }
  });
});

describe('token use and request budget', () => {
  const content = (requests: string[]) => requests.filter((path) => path.startsWith(`/repos/${REPO}/`));
  const budgetOf = (maxRequests: number) => new BudgetTracker('standard', { ...DEPTH_PRESETS.standard, maxRequests });
  const reads: Array<[string, (source: GitHubRestSource, budget: BudgetTracker) => Promise<unknown>]> = [
    ['read file', (source, budget) => readFile({ source, budget }, { repo: REPO, path: 'a.ts' })],
    ['read file at a commit', (source, budget) => readFile({ source, budget }, { repo: REPO, path: 'a.ts', ref: SHA })],
    ['list tree', (source, budget) => listTree({ source, budget }, { repo: REPO, ref: SHA })],
    ['search code', (source, budget) => searchCode({ source, budget }, { repo: REPO, query: 'csv', ref: SHA })],
  ];

  it('reads and inspects without the token while the anonymous quota lasts, at no extra cost', async () => {
    const withTokenSet = world(PUBLIC);
    const anonymous = world(PUBLIC, { token: null });
    const calls = REPO_TOOLS.filter(([name]) => name !== 'ariq_search_code');
    await callTools(withTokenSet.source, calls);
    await callTools(anonymous.source, calls);
    expect(withTokenSet.withToken).toEqual([]);
    expect(withTokenSet.requests).toEqual(anonymous.requests);
  });

  it('confirms before and after every read that needs the token', async () => {
    const { source, requests, withToken } = world(PUBLIC, { quotaUsedUp: true });
    await source.tree(REPO, SHA, true);
    expect(withToken).toEqual([`/repos/${REPO}`, `/repos/${REPO}/git/trees/${SHA}`, `/repos/${REPO}`]);
    expect(requests).toHaveLength(4); // plus the one anonymous attempt that showed the quota is used up
    await source.tree(REPO, SHA, true);
    expect(requests).toHaveLength(7); // confirmed again, and no second anonymous attempt
  });

  it.each<[string, number, number]>([
    ['ariq_inspect_repo', 6, 11], ['ariq_list_tree', 2, 5], ['ariq_read_file', 2, 5], ['ariq_search_code', 3, 5],
    ['ariq_inspect_repo@sha', 5, 9], ['ariq_list_tree@sha', 1, 3], ['ariq_read_file@sha', 1, 3], ['ariq_search_code@sha', 3, 3],
    ['ariq_inspect_repo@sha@readme', 6, 11], ['ariq_read_file@sha@big.ts', 2, 5], ['ariq_read_file@sha@absent.ts', 2, 3],
  ])('%s costs what SECURITY.md says: %i, or %i with the quota used up', async (label, left, usedUp) => {
    const [name, atSha, extra] = label.split('@') as [string, string?, string?];
    const call: [string, Record<string, unknown>] = [name, {
      repo: REPO, ...(atSha ? { ref: SHA } : {}), ...(name === 'ariq_read_file' ? { path: extra ?? 'a.ts' } : {}), ...(name === 'ariq_search_code' ? { query: 'csv' } : {}),
      ...(extra === 'readme' ? { readmeMode: 'excerpt' } : {}),
    }];
    const plain = world({ ...PUBLIC, license: { spdx_id: 'MIT' } });
    await callTools(plain.source, [call]);
    expect(plain.requests).toHaveLength(left);
    const limited = world({ ...PUBLIC, license: { spdx_id: 'MIT' } }, { quotaUsedUp: true });
    await limited.source.tree(REPO, SHA, true); // discovers that the quota is used up
    limited.requests.length = 0;
    await callTools(limited.source, [call]);
    expect(limited.requests).toHaveLength(usedUp);
  });

  it('stops using the token once the anonymous quota is back', async () => {
    let now = 1_000_000_000;
    const { source, withToken, state } = world(PUBLIC, { quotaUsedUp: true, now: () => now });
    await source.tree(REPO, SHA, true);
    const used = withToken.length;
    state.quotaUsedUp = false;
    now += 3_600_000;
    await source.tree(REPO, SHA, true);
    expect(withToken).toHaveLength(used);
  });

  it.each([['with a token', 'synthetic-token'], ['without a token', null]])('tells a missing file from an unavailable repository, %s', async (_label, token) => {
    const read = async (flags: State) => {
      const { source } = world(flags, { token });
      return readFile({ source, budget: budgetOf(40) }, { repo: REPO, path: 'absent.ts', ref: SHA });
    };
    expect(await read(PUBLIC)).toMatchObject({ status: 'empty', note: 'File not found at this commit.' });
    const [hidden, missing] = [await read({ private: true, visibility: 'private' }), await read('missing')];
    expect(hidden).toMatchObject({ status: 'failed', content: null });
    expect(hidden.gaps.join(' ')).toContain('Repository not available');
    expect(hidden.gaps).toEqual(missing.gaps);
    expect(hidden).not.toHaveProperty('note');

    // One request is enough for the read itself, but not for telling the two cases apart.
    const { source, requests } = world(PUBLIC, { token });
    const capped = await readFile({ source, budget: budgetOf(1) }, { repo: REPO, path: 'absent.ts', ref: SHA });
    expect(requests).toHaveLength(1);
    expect(capped.status).toBe('budget_capped');
    expect(capped).not.toHaveProperty('note');
  });

  it.each<[string, ResponseInit, string]>([
    ['only a message', { status: 403, headers: { 'x-ratelimit-remaining': '41', 'x-ratelimit-reset': '1000090' } }, 'resets at 1970-01-12T13:47:40'],
    ['a message and no quota left', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }, 'resets at 1970-01-12T13:47:40'],
    ['a message, no quota left and a reset time', { status: 429, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1000090' } }, 'resets at 1970-01-12T13:48:10'],
    ['retry-after', { status: 403, headers: { 'retry-after': '30' } }, 'resets at 1970-01-12T13:47:10'],
    ['retry-after and no quota left', { status: 429, headers: { 'retry-after': '30', 'x-ratelimit-remaining': '0' } }, 'resets at 1970-01-12T13:47:10'],
  ])('a secondary limit with %s is reported as a rate limit and not worked around with the token', async (label, init, reset) => {
    const run = async (token: string | null) => {
      const authorized: boolean[] = [];
      const source = new GitHubRestSource({ token, version: 'fixture', clock: { now: () => 1_000_000_000, sleep: async () => {} }, fetch: async (_url, request) => {
        authorized.push(new Headers(request?.headers).has('Authorization'));
        return Response.json({ message: `${label.includes('message') ? 'You have exceeded a secondary rate limit.' : 'Slow down.'} ${CANARY}` }, init);
      } });
      for (const call of [() => source.repository(REPO), () => source.file(REPO, 'a.ts', SHA, 1_000)]) {
        const error = await call().then(() => null, (e: Error) => e);
        expect(error).toBeInstanceOf(SourceRateLimitedError);
        expect(error!.message).toContain(reset);
        expect(error!.message).not.toContain(CANARY);
      }
      return authorized;
    };
    expect(await run('synthetic-token')).toEqual([false, false]);
    expect(await run(null)).toEqual([false, false]);
  });

  it.each([{ 'retry-after': '30' }, { 'x-ratelimit-remaining': '0' }, {}])('a code search limit (%j) is reported and does not fall back to listing files', async (headers) => {
    const source = new GitHubRestSource({ token: 'synthetic-token', version: 'fixture', fetch: async (url) => (
      String(url).includes('/search/code')
        ? Response.json({ message: `You have exceeded a secondary rate limit. ${CANARY}` }, { status: 403, headers: headers as Record<string, string> })
        : Response.json({ name: 'tool', full_name: REPO, ...PUBLIC })
    ) });
    const error = await source.searchCode(REPO, 'csv', SHA).then(() => null, (e: Error) => e);
    expect(error).toBeInstanceOf(SourceRateLimitedError);
    expect(error!.message).not.toContain(CANARY);
  });

  it.each(reads)('%s: too small a budget is never exceeded and never releases an unconfirmed read', async (_name, read) => {
    const full = world(PUBLIC, { quotaUsedUp: true });
    expect(JSON.stringify(await read(full.source, budgetOf(40)))).toContain(CANARY);
    for (let max = 1; max < full.requests.length; max += 1) {
      const { source, requests } = world(PUBLIC, { quotaUsedUp: true });
      const budget = budgetOf(max);
      const result = await read(source, budget);
      expect(result).toMatchObject({ status: 'budget_capped' });
      expect(JSON.stringify(result)).not.toContain(CANARY);
      expect(requests).toHaveLength(max);
      expect(budget.snapshot().used.requestsMade).toBe(max);
      if (max <= 2) expect(content(requests.slice(1))).toEqual([]); // attempt and first lookup only: nothing was read
    }
  });

  it('works without a token, and still checks the flags that arrive with the metadata', async () => {
    const open = world(PUBLIC, { token: null });
    await open.source.tree(REPO, SHA, true);
    expect(open.requests).toEqual([`/repos/${REPO}/git/trees/${SHA}`]);
    const odd = new GitHubRestSource({ token: null, version: 'fixture', fetch: async () => Response.json(target({ private: true })) });
    await expect(odd.repository(REPO)).rejects.toThrow(SourceNotPublicError);
  });
});
