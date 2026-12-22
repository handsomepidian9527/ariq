import { describe, expect, it } from 'vitest';
import { SourceNetworkError, SourceRateLimitedError } from '../../src/application/ports/repository-source.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { resolveOptionalToken } from '../../src/infrastructure/github/token.ts';

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('GitHubRestSource and token resolution', () => {
  it('supports unauthenticated mode when ARIQ_NO_GH_TOKEN=1', async () => {
    const token = await resolveOptionalToken(
      { ARIQ_NO_GH_TOKEN: '1' },
      async () => 'should-not-be-called',
    );
    expect(token).toBeNull();
  });

  it('never leaks token values in network error messages', async () => {
    const secret = 'ghp_SUPERSECRETTOKENVALUE1234567890';
    const source = new GitHubRestSource({
      token: secret,
      version: '0.1.0',
      fetch: async () => {
        throw new Error(`request failed with Authorization: Bearer ${secret}`);
      },
    });

    await expect(source.repository('acme/demo')).rejects.toThrow(SourceNetworkError);
    try {
      await source.repository('acme/demo');
    } catch (err) {
      expect((err as Error).message).not.toContain(secret);
    }
  });

  it('fails fast with SourceRateLimitedError when reset exceeds retry window', async () => {
    const source = new GitHubRestSource({
      token: null,
      version: '0.1.0',
      clock: { now: () => 1_000_000, sleep: async () => {} },
      fetch: async () =>
        jsonRes(
          { message: 'API rate limit exceeded' },
          403,
          { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(1_000 + 3600) },
        ),
    });

    await expect(source.search('ariq', 5)).rejects.toThrow(SourceRateLimitedError);
  });

  it('rejects >2MB files before downloading raw payload', async () => {
    let rawCalls = 0;
    const source = new GitHubRestSource({
      token: null,
      version: '0.1.0',
      fetch: async (_url, init) => {
        const accept = new Headers(init?.headers).get('Accept');
        if (accept?.includes('raw')) {
          rawCalls += 1;
          return new Response('huge');
        }
        return jsonRes({ type: 'file', size: 5 * 1024 * 1024, path: 'big.bin' });
      },
    });

    const result = await source.file('acme/demo', 'big.bin', 'main', 32 * 1024);
    expect(result.kind).toBe('binary');
    expect(rawCalls).toBe(0);
  });

  it('degrades searchCode to tree-path fallback when unauthenticated', async () => {
    const source = new GitHubRestSource({
      token: null,
      version: '0.1.0',
      fetch: async () =>
        jsonRes({
          truncated: false,
          tree: [
            { path: 'src/store.ts', type: 'blob', size: 100 },
            { path: 'README.md', type: 'blob', size: 50 },
          ],
        }),
    });

    const res = await source.searchCode('acme/demo', 'store', '0123456789abcdef0123456789abcdef01234567');
    expect(res.mode).toBe('tree_path_fallback');
    expect(res.matches).toHaveLength(1);
    expect(res.matches[0]?.path).toBe('src/store.ts');
  });

  it('resolves pinned SHA and parses CI runs', async () => {
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    const source = new GitHubRestSource({
      token: null,
      version: '0.1.0',
      fetch: async (url) => {
        const u = String(url);
        if (u.includes('/commits/main')) {
          return jsonRes({ sha });
        }
        if (u.includes('/actions/runs')) {
          return jsonRes({
            workflow_runs: [
              {
                name: 'Tests',
                status: 'completed',
                conclusion: 'success',
                head_sha: sha,
                event: 'push',
                html_url: 'https://github.com/acme/demo/actions/runs/42',
                updated_at: '2026-12-01T00:00:00Z',
              },
            ],
          });
        }
        return jsonRes({}, 404);
      },
    });

    expect(await source.resolveCommitSha('acme/demo', 'main')).toBe(sha);
    const runs = await source.ciRuns('acme/demo', sha);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.headSha).toBe(sha);
    expect(runs[0]?.conclusion).toBe('success');
  });
});
