import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { SourceNotPublicError } from '../../src/application/ports/repository-source.ts';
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

/** Synthetic GitHub. Without `lookup`, `/repos/{target}` returns the target with the given flags. */
function world(flags: object, opts: { token?: string | null; lookup?: () => Response; now?: () => number; items?: unknown[] } = {}) {
  const requests: string[] = [];
  const state = { flags };
  const fetchFn = async (input: unknown) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    if (url.pathname === '/search/repositories') return Response.json({ incomplete_results: false, items: opts.items ?? [target(state.flags), openRepo] });
    if (url.pathname === `/repos/${REPO}`) return opts.lookup ? opts.lookup() : Response.json(target(state.flags));
    if (url.pathname === '/search/code') {
      return Response.json({ total_count: 7731, items: [{ path: `${CANARY}.ts`, html_url: CANARY, text_matches: [{ fragment: CANARY }], repository: target(state.flags) }] });
    }
    if (url.pathname.startsWith(`/repos/${REPO}/`)) {
      if (/\/commits\//.test(url.pathname)) return Response.json({ sha: SHA });
      if (/\/commits$/.test(url.pathname)) return Response.json([{}]);
      if (/\/releases\//.test(url.pathname)) return Response.json({ tag_name: CANARY });
      if (/\/git\/trees\//.test(url.pathname)) return Response.json({ tree: [{ path: `${CANARY}.ts`, type: 'blob' }] });
      if (/\/actions\/runs$/.test(url.pathname)) return Response.json({ workflow_runs: [{ name: CANARY, head_sha: SHA }] });
      return Response.json({ type: 'file', path: CANARY, size: 11, encoding: 'base64', content: Buffer.from(CANARY).toString('base64') });
    }
    return Response.json({}, { status: 404 });
  };
  const source = new GitHubRestSource({
    token: opts.token === undefined ? 'synthetic-token' : opts.token,
    version: 'fixture',
    fetch: fetchFn as typeof fetch,
    ...(opts.now ? { clock: { now: opts.now, sleep: async () => {} } } : {}),
  });
  return { source, requests, state };
}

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
  it('fixture check: a public target does reach every tool result', async () => {
    const { source } = world({ private: false, visibility: 'public' });
    for (const text of await callTools(source, [...SEARCH_TOOLS, ...REPO_TOOLS])) expect(text).toMatch(/CANARY-7731/i);
  });

  it.each([...NON_PUBLIC, ...UNKNOWN])('%s: no tool returns anything about it, and nothing inside it is requested', async (_label, flags) => {
    const { source, requests } = world(flags);
    const texts = await callTools(source, [...SEARCH_TOOLS, ...REPO_TOOLS]);
    for (const text of texts) expect(text).not.toMatch(/CANARY|7731/i);
    for (const text of texts.slice(0, SEARCH_TOOLS.length)) {
      expect(text).toContain('synthetic-org/open');
      expect(text).not.toContain(REPO);
    }
    expect(requests.filter((path) => path.includes(REPO) && path !== `/repos/${REPO}`)).toEqual([]);
    expect(requests).not.toContain('/search/code');
  });

  it.each<[string, () => Response]>([
    ['private', () => Response.json(target({ private: true, visibility: 'private' }))],
    ['internal', () => Response.json(target({ private: true, visibility: 'internal' }))],
    ['organization sign-on error', () => Response.json({ message: `${CANARY} requires SSO` }, { status: 403 })],
  ])('%s answers exactly like a repository that does not exist', async (_label, lookup) => {
    const missing = world({}, { lookup: () => Response.json({}, { status: 404 }) });
    const hidden = world({}, { lookup });
    const [a, b] = await Promise.all([callTools(missing.source, REPO_TOOLS), callTools(hidden.source, REPO_TOOLS)]);
    expect(b.map(stable)).toEqual(a.map(stable));
    expect(hidden.requests).toEqual(missing.requests);
  });

  it.each<[string, () => Response]>([
    ['unreadable body', () => new Response(`${CANARY} not json`)],
    ['null body', () => Response.json(null)],
    ['server error', () => Response.json({ message: CANARY }, { status: 500 })],
    ['rate limit', () => Response.json({ message: CANARY }, { status: 429, headers: { 'x-ratelimit-remaining': '0' } })],
    ['network error', () => { throw new Error(CANARY); }],
  ])('%s during the lookup stops the call without quoting it', async (_label, lookup) => {
    const { source, requests } = world({}, { lookup });
    for (const text of await callTools(source, REPO_TOOLS)) expect(text).not.toContain(CANARY);
    expect(requests.every((path) => path === `/repos/${REPO}`)).toBe(true);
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
    const { source, requests } = world({ private: false, visibility: 'public' });
    const scoped = ['csv repo:other/secret', 'org:other csv', 'csv -user:me', '(enterprise:x csv)', '"a" REPO:other/secret'];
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
    const helpers = ['constructor', 'isAuthenticated', 'authMode', 'search', 'fetchPublicRepository', 'confirmPublic', 'ensurePublic',
      'repoRequest', 'treePathFallback', 'request', 'send', 'detectRateLimit', 'extractResetDate'];
    const listed = Object.getOwnPropertyNames(GitHubRestSource.prototype).filter((name) => !helpers.includes(name));
    expect(listed.sort()).toEqual(methods.map(([name]) => name).sort());
  });

  it.each(methods)('%s refuses a private repository after one lookup', async (_name, run) => {
    const { source, requests } = world({ private: true, visibility: 'private' });
    await expect(run(source)).rejects.toThrow(SourceNotPublicError);
    expect(requests).toEqual([`/repos/${REPO}`]);
  });

  it('code search drops everything when a match is not confirmed public', async () => {
    const { source, state } = world({ private: false, visibility: 'public' });
    await source.repository(REPO);
    for (const flags of [{ private: true }, {}]) {
      state.flags = flags;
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

describe('cost of the visibility check', () => {
  const PUBLIC = { private: false, visibility: 'public' };
  const lookups = (requests: string[]) => requests.filter((path) => path === `/repos/${REPO}`).length;

  it('adds one metered request to a direct read, and none after a search or inspection confirmed the repository', async () => {
    const direct = world(PUBLIC);
    const [text] = await callTools(direct.source, [['ariq_read_file', { repo: REPO, path: 'a.ts', ref: SHA }]]);
    expect(direct.requests).toHaveLength(2);
    expect(text).toContain('\\"requestsMade\\":2');

    const searched = world(PUBLIC);
    await searched.source.search('csv', 5);
    await searched.source.file(REPO, 'a.ts', SHA, 1_000);
    expect(lookups(searched.requests)).toBe(0);

    const inspected = world(PUBLIC);
    await callTools(inspected.source, REPO_TOOLS.slice(1, 2));
    await inspected.source.tree(REPO, SHA, true);
    expect(lookups(inspected.requests)).toBe(1);
  });

  it('adds nothing when anonymous, where GitHub itself serves public repositories only', async () => {
    const { source, requests } = world(PUBLIC, { token: null });
    await source.tree(REPO, SHA, true);
    expect(requests).toEqual([`/repos/${REPO}/git/trees/${SHA}`]);
  });

  it('still checks flags that arrive for free when anonymous', async () => {
    const { source } = world({ private: true }, { token: null });
    await expect(source.repository(REPO)).rejects.toThrow(SourceNotPublicError);
    expect((await source.search('csv', 5)).map((c) => c.name)).toEqual(['synthetic-org/open']);
  });

  it('asks again after five minutes, and refuses once the repository is no longer public', async () => {
    let now = 0;
    const { source, requests, state } = world(PUBLIC, { now: () => now });
    await source.tree(REPO, SHA, true);
    now = 5 * 60_000 - 1;
    await source.tree(REPO, SHA, true);
    expect(lookups(requests)).toBe(1);
    state.flags = { private: true, visibility: 'private' };
    now += 1;
    await expect(source.tree(REPO, SHA, true)).rejects.toThrow(SourceNotPublicError);
    expect(lookups(requests)).toBe(2);
  });

  it('a lookup that finds the repository non-public cancels an earlier confirmation', async () => {
    const { source, state } = world(PUBLIC);
    await source.repository(REPO);
    state.flags = { private: true };
    await expect(source.repository(REPO)).rejects.toThrow(SourceNotPublicError);
    await expect(source.tree(REPO, SHA, true)).rejects.toThrow(SourceNotPublicError);
  });

  it('does not read anything when the budget ends at the lookup', async () => {
    const { source, requests } = world(PUBLIC);
    let left = 1;
    const onHttpRequest = () => { if (left-- <= 0) throw new Error('budget'); };
    await expect(source.file(REPO, 'a.ts', SHA, 1_000, { onHttpRequest })).rejects.toThrow('budget');
    expect(requests).toEqual([`/repos/${REPO}`]);
  });
});
