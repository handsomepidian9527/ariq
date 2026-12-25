/**
 * Public GitHub REST API client implementing RepositorySource.
 * Strict allowlist (`https://api.github.com`), works unauthenticated by default,
 * checks file size before fetching raw blobs, never leaks tokens in errors,
 * and reports every real HTTP call via `onHttpRequest`.
 */

import {
  SourceError,
  SourceNetworkError,
  SourceRateLimitedError,
  type CiRunSummary,
  type CodeSearchResponse,
  type FileContent,
  type RepositorySource,
  type RequestOptions,
  type TreeEntry,
} from '../../application/ports/repository-source.ts';
import type { Candidate } from '../../domain/candidate.ts';
import { buildPermalink } from '../../domain/evidence.ts';
import type { ActivityFacts } from '../../domain/health.ts';
import { assertAllowedGitHubApiUrl, InvalidRepoNameError, parseRepoName, type RepoName } from '../../domain/repo-name.ts';
import { Concurrency, systemClock, type Clock } from './concurrency.ts';

const API_BASE = 'https://api.github.com';
const JSON_MEDIA = 'application/vnd.github+json';
const RAW_MEDIA = 'application/vnd.github.raw';
const MAX_RETRY_WAIT_MS = 5_000;
const BINARY_SNIFF_BYTES = 4_096;

interface RepoJson {
  full_name: string;
  html_url: string;
  description?: string | null;
  stargazers_count: number;
  pushed_at?: string | null;
  created_at: string;
  license?: { spdx_id?: string | null } | null;
  topics?: string[];
  archived: boolean;
  language?: string | null;
  default_branch?: string;
  open_issues_count?: number;
  size?: number;
  fork?: boolean;
  is_template?: boolean;
}

interface SearchReposJson {
  incomplete_results?: boolean;
  items?: RepoJson[];
}

interface CommitRefJson {
  sha?: string;
}

interface TreeApiJson {
  truncated?: boolean;
  tree?: Array<{ path?: string; type?: string; size?: number }>;
}

interface ContentsMetaJson {
  type?: string;
  size?: number;
  sha?: string;
  path?: string;
  encoding?: string;
  content?: string;
  name?: string;
}

interface ReleaseJson {
  tag_name?: string;
  published_at?: string | null;
  created_at?: string;
}

interface WorkflowRunsJson {
  workflow_runs?: Array<{
    name?: string;
    status?: string;
    conclusion?: string | null;
    head_sha?: string;
    event?: string;
    html_url?: string;
    updated_at?: string;
  }>;
}

interface CodeSearchJson {
  incomplete_results?: boolean;
  total_count?: number;
  items?: Array<{
    path?: string;
    html_url?: string;
    text_matches?: Array<{ fragment?: string }>;
  }>;
}

export class GitHubRestSource implements RepositorySource {
  private readonly token: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly clock: Clock;
  private readonly concurrency: Concurrency;
  private readonly userAgent: string;

  constructor(opts: {
    token?: string | null;
    fetch?: typeof fetch;
    clock?: Clock;
    concurrency?: Concurrency;
    version: string;
  }) {
    this.token = opts.token ?? null;
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.clock = opts.clock ?? systemClock;
    this.concurrency = opts.concurrency ?? new Concurrency(4);
    this.userAgent = `ariq/${opts.version}`;
  }

  get isAuthenticated(): boolean {
    return this.token !== null;
  }

  get authMode(): 'authenticated' | 'unauthenticated' {
    return this.token !== null ? 'authenticated' : 'unauthenticated';
  }

  async search(query: string, perQuery: number, opts?: RequestOptions): Promise<Candidate[]> {
    const params = new URLSearchParams({
      q: query,
      per_page: String(Math.max(1, Math.min(20, perQuery))),
    });
    const res = await this.request(`/search/repositories?${params.toString()}`, opts);
    const data = (await res.json()) as SearchReposJson;
    if (!Array.isArray(data.items)) throw new SourceError('Repository search response missing a valid listing.');
    // One unreadable entry must not discard the whole page; report the page as partial instead.
    const candidates = data.items.flatMap((item) => {
      try {
        return [{ ...toCandidate(item), ...searchClues(item) }];
      } catch (error) {
        if (error instanceof InvalidRepoNameError) return [];
        throw error;
      }
    });
    if (data.incomplete_results === true || candidates.length < data.items.length) opts?.onPartialSearch?.();
    return candidates;
  }

  async repository(name: RepoName, opts?: RequestOptions): Promise<Candidate> {
    const res = await this.request(`/repos/${name}`, opts);
    const data = (await res.json()) as RepoJson;
    return toCandidate(data);
  }

  async resolveCommitSha(name: RepoName, ref: string, opts?: RequestOptions): Promise<string> {
    const res = await this.request(`/repos/${name}/commits/${encodeURIComponent(ref)}`, opts);
    const data = (await res.json()) as CommitRefJson;
    if (!data.sha || !/^[0-9a-f]{40}$/i.test(data.sha)) {
      throw new SourceError(`GitHub returned invalid commit SHA for ${name}@${ref}`);
    }
    return data.sha;
  }

  async activity(
    name: RepoName,
    since: Date,
    knownOpenIssuesAndPrs: number | null,
    opts?: RequestOptions,
  ): Promise<ActivityFacts> {
    let commitsLast90Days: number | null = null;
    let latestRelease: ActivityFacts['latestRelease'] = null;

    const commitsTask = (async () => {
      try {
        const commitsParams = new URLSearchParams({
          since: since.toISOString(),
          per_page: '1',
        });
        const commitsRes = await this.request(`/repos/${name}/commits?${commitsParams.toString()}`, {
          ...opts,
          allow: [409],
        });
        commitsLast90Days = commitsRes.status === 409 ? 0 : await countItemsFromPagination(commitsRes);
      } catch (err) {
        if (err instanceof SourceRateLimitedError) throw err;
        commitsLast90Days = null;
      }
    })();

    const releaseTask = (async () => {
      try {
        const relRes = await this.request(`/repos/${name}/releases/latest`, {
          ...opts,
          allow: [404],
        });
        if (relRes.ok) {
          const rel = (await relRes.json()) as ReleaseJson;
          if (rel.tag_name) {
            latestRelease = {
              tag: rel.tag_name,
              publishedAt: rel.published_at ?? rel.created_at ?? '',
            };
          }
        }
      } catch {
        latestRelease = null;
      }
    })();

    await Promise.all([commitsTask, releaseTask]);

    return {
      commitsLast90Days,
      latestRelease,
      openIssuesAndPrs: knownOpenIssuesAndPrs,
    };
  }

  async readme(
    name: RepoName,
    ref: string,
    maxBytes: number,
    opts?: RequestOptions,
  ): Promise<{ text: string; path: string; truncated: boolean } | null> {
    const params = new URLSearchParams({ ref });
    const metaRes = await this.request(`/repos/${name}/readme?${params.toString()}`, {
      ...opts,
      allow: [404],
    });
    if (metaRes.status === 404) {
      return null;
    }
    const meta = (await metaRes.json()) as ContentsMetaJson;
    const readmePath = meta.path ?? 'README.md';
    const effectiveMaxBytes = Math.max(256, maxBytes);

    // Decode inline base64 directly to avoid a redundant second HTTP request.
    if (meta.encoding === 'base64' && typeof meta.content === 'string') {
      const buf = Buffer.from(meta.content.replace(/\s+/g, ''), 'base64');
      if (isBinaryBuffer(buf)) {
        return null;
      }
      const truncated = buf.length > effectiveMaxBytes;
      const slicedBuf = truncated ? buf.subarray(0, effectiveMaxBytes) : buf;
      return { text: slicedBuf.toString('utf8'), path: readmePath, truncated };
    }

    const fileRes = await this.file(name, readmePath, ref, effectiveMaxBytes, opts);
    if (fileRes.kind !== 'text') {
      return null;
    }
    return { text: fileRes.text, path: readmePath, truncated: fileRes.truncated };
  }

  async tree(
    name: RepoName,
    ref: string,
    recursive: boolean,
    opts?: RequestOptions,
  ): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    const query = recursive ? '?recursive=1' : '';
    const res = await this.request(`/repos/${name}/git/trees/${encodeURIComponent(ref)}${query}`, opts);
    const data = (await res.json()) as TreeApiJson;
    if (!Array.isArray(data.tree) || data.tree.some((item) => !item || typeof item.path !== 'string')) {
      throw new SourceError('Tree response missing a valid listing.');
    }
    const entries: TreeEntry[] = data.tree
      .filter((item): item is { path: string; type: string; size?: number } => typeof item.path === 'string')
      .map((item) => ({
        path: item.path,
        type: item.type === 'blob' ? 'blob' : item.type === 'tree' ? 'tree' : 'other',
        ...(typeof item.size === 'number' ? { size: item.size } : {}),
      }));
    return { entries, truncated: Boolean(data.truncated) };
  }

  async file(
    name: RepoName,
    path: string,
    ref: string,
    maxBytes: number,
    opts?: RequestOptions,
  ): Promise<FileContent> {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const params = new URLSearchParams({ ref });
    const metaRes = await this.request(`/repos/${name}/contents/${encodedPath}?${params.toString()}`, {
      ...opts,
      allow: [404],
    });
    if (metaRes.status === 404) {
      return { kind: 'missing' };
    }

    const body = (await metaRes.json()) as ContentsMetaJson | ContentsMetaJson[];
    if (Array.isArray(body)) {
      const entries = body
        .filter((item): item is ContentsMetaJson & { name: string } => typeof item.name === 'string')
        .map((item) => (item.type === 'dir' ? `${item.name}/` : item.name));
      return { kind: 'directory', entries };
    }

    const sizeBytes = typeof body.size === 'number' ? body.size : 0;
    const effectiveMaxBytes = Math.max(256, maxBytes);

    if (body.encoding === 'base64' && typeof body.content === 'string') {
      const buf = Buffer.from(body.content.replace(/\s+/g, ''), 'base64');
      if (isBinaryBuffer(buf)) {
        return { kind: 'binary', sizeBytes: buf.length, reason: 'binary content detected' };
      }
      const truncated = buf.length > effectiveMaxBytes;
      const slicedBuf = truncated ? buf.subarray(0, effectiveMaxBytes) : buf;
      return {
        kind: 'text',
        text: slicedBuf.toString('utf8'),
        sizeBytes: Math.max(sizeBytes, buf.length),
        truncated,
        ...(body.sha ? { sha: body.sha } : {}),
      };
    }

    if (sizeBytes > 2 * 1024 * 1024) {
      return {
        kind: 'binary',
        sizeBytes,
        reason: `file exceeds 2MB safety cap (${sizeBytes} bytes); inspect selectively or locally`,
      };
    }

    const rawRes = await this.request(`/repos/${name}/contents/${encodedPath}?${params.toString()}`, {
      ...opts,
      raw: true,
    });
    const { buffer, truncated } = await readStreamUpTo(rawRes, effectiveMaxBytes);
    if (isBinaryBuffer(buffer)) {
      return { kind: 'binary', sizeBytes: Math.max(sizeBytes, buffer.length), reason: 'binary content detected' };
    }
    return {
      kind: 'text',
      text: buffer.toString('utf8'),
      sizeBytes: Math.max(sizeBytes, buffer.length),
      truncated: truncated || sizeBytes > effectiveMaxBytes,
      ...(body.sha ? { sha: body.sha } : {}),
    };
  }

  async ciRuns(name: RepoName, headSha: string, opts?: RequestOptions): Promise<CiRunSummary[]> {
    const params = new URLSearchParams({ head_sha: headSha, per_page: '10' });
    const res = await this.request(`/repos/${name}/actions/runs?${params.toString()}`, opts);
    const data = (await res.json()) as WorkflowRunsJson;
    if (!Array.isArray(data.workflow_runs) || data.workflow_runs.some((run) =>
      typeof run?.head_sha !== 'string' || run.head_sha.toLowerCase() !== headSha.toLowerCase())) {
      throw new SourceError('Actions response missing a valid commit-scoped listing.');
    }
    return data.workflow_runs.map((run) => ({
      workflowName: run.name ?? 'unnamed-workflow',
      status: run.status ?? 'unknown',
      conclusion: run.conclusion ?? null,
      headSha: run.head_sha!, // every item passed the exact SHA check above
      event: run.event ?? 'unknown',
      htmlUrl: run.html_url ?? '',
      updatedAt: run.updated_at ?? '',
    }));
  }

  async searchCode(
    name: RepoName,
    query: string,
    ref: string,
    opts?: RequestOptions,
  ): Promise<CodeSearchResponse> {
    if (!this.isAuthenticated) {
      return this.treePathFallback(name, query, ref, opts);
    }

    const q = `${query} repo:${name}`;
    const params = new URLSearchParams({ q, per_page: '15' });
    const res = await this.request(`/search/code?${params.toString()}`, {
      ...opts,
      textMatch: true,
      allow: [401, 403],
    });

    if (res.status === 401 || res.status === 403) {
      if (this.detectRateLimit(res)) {
        throw new SourceRateLimitedError(this.extractResetDate(res), 'GitHub code search rate limit reached.');
      }
      return this.treePathFallback(name, query, ref, opts);
    }

    const data = (await res.json()) as CodeSearchJson;
    if (!Array.isArray(data.items) || data.items.some((item) => !item || typeof item.path !== 'string')) {
      throw new SourceError('Code-search response missing a valid listing.');
    }
    const matches = data.items.map((item) => ({
      path: item.path ?? '',
      url: item.html_url ?? '',
      ...(item.text_matches?.[0]?.fragment ? { fragment: item.text_matches[0].fragment.slice(0, 240) } : {}),
    }));

    return {
      mode: 'github_code_search',
      ...(data.incomplete_results === true ? {incomplete:true} : {}),
      matches,
      totalCount: typeof data.total_count === 'number' ? data.total_count : matches.length,
    };
  }

  private async treePathFallback(
    name: RepoName,
    query: string,
    ref: string,
    opts?: RequestOptions,
  ): Promise<CodeSearchResponse> {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const treeRes = await this.tree(name, ref, true, opts);
    const matched = treeRes.entries
      .filter((entry) => entry.type === 'blob')
      .filter((entry) => {
        const lower = entry.path.toLowerCase();
        return terms.some((t) => lower.includes(t));
      })
      .map((entry) => ({
        path: entry.path,
        url: buildPermalink(name, ref, entry.path),
      }));

    return {
      mode: 'tree_path_fallback',
      matches: matched.slice(0, 25),
      totalCount: matched.length,
      note: 'Matched pinned paths, not contents; at most 25 returned.' +
        (treeRes.truncated ? ' Upstream tree incomplete: totalCount is a lower bound.' : ''),
    };
  }

  private async request(
    path: string,
    opts: { raw?: boolean; textMatch?: boolean; allow?: number[] } & RequestOptions = {},
  ): Promise<Response> {
    let response = await this.send(path, opts);
    if (this.detectRateLimit(response)) {
      const resetAt = this.extractResetDate(response);
      const waitMs = resetAt ? Math.max(0, resetAt.getTime() - this.clock.now()) : MAX_RETRY_WAIT_MS + 1;
      if (waitMs <= MAX_RETRY_WAIT_MS) {
        await this.clock.sleep(waitMs);
        response = await this.send(path, opts);
      }
      if (this.detectRateLimit(response)) {
        const finalReset = this.extractResetDate(response);
        throw new SourceRateLimitedError(
          finalReset,
          `GitHub rate limit reached${finalReset ? `; resets at ${finalReset.toISOString()}` : ''}`,
        );
      }
    }

    if (response.ok || opts.allow?.includes(response.status)) {
      return response;
    }

    const cleanPath = path.split('?')[0] ?? path;
    throw new SourceError(`GitHub request failed with HTTP ${response.status} for ${cleanPath}`, response.status);
  }

  private async send(
    path: string,
    opts: { raw?: boolean; textMatch?: boolean } & RequestOptions,
  ): Promise<Response> {
    return this.concurrency.run(async () => {
      const targetUrl = assertAllowedGitHubApiUrl(`${API_BASE}${path}`);
      const headers: Record<string, string> = {
        Accept: opts.raw
          ? RAW_MEDIA
          : opts.textMatch
            ? 'application/vnd.github.text-match+json'
            : JSON_MEDIA,
        'User-Agent': this.userAgent,
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (this.token) {
        headers['Authorization'] = `Bearer ${this.token}`;
      }

      opts.onHttpRequest?.();
      try {
        return await this.fetchFn(targetUrl.toString(), {
          headers,
          signal: opts.signal,
        });
      } catch (err) {
        // Never propagate raw fetch errors that could embed request headers/tokens.
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const cleanPath = path.split('?')[0] ?? path;
        throw new SourceNetworkError(
          isAbort
            ? `GitHub request timed out or was cancelled for ${cleanPath}`
            : `GitHub request failed before receiving a response for ${cleanPath}`,
        );
      }
    });
  }

  private detectRateLimit(response: Response): boolean {
    if (response.status !== 403 && response.status !== 429) {
      return false;
    }
    return (
      response.headers.get('retry-after') !== null ||
      response.headers.get('x-ratelimit-remaining') === '0' ||
      response.status === 429
    );
  }

  private extractResetDate(response: Response): Date | null {
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null) {
      const secs = Number(retryAfter);
      if (Number.isFinite(secs) && secs >= 0) {
        return new Date(this.clock.now() + secs * 1000);
      }
    }
    const resetHeader = response.headers.get('x-ratelimit-reset');
    if (resetHeader !== null) {
      const epochSecs = Number(resetHeader);
      if (Number.isFinite(epochSecs) && epochSecs > 0) {
        return new Date(epochSecs * 1000);
      }
    }
    return null;
  }
}

function toCandidate(raw: RepoJson): Candidate {
  return {
    name: parseRepoName(raw.full_name),
    url: raw.html_url,
    description: raw.description ?? null,
    stars: raw.stargazers_count,
    pushedAt: raw.pushed_at ?? raw.created_at,
    license: raw.license?.spdx_id ?? null,
    topics: raw.topics ?? [],
    archived: raw.archived,
    language: raw.language ?? null,
    ...(raw.default_branch ? { defaultBranch: raw.default_branch } : {}),
    ...(typeof raw.open_issues_count === 'number' ? { openIssuesAndPrs: raw.open_issues_count } : {}),
  };
}

/** Extra metadata for ordering search results. Kept out of `toCandidate` so that inspection output does not grow. */
function searchClues(raw: RepoJson): Partial<Candidate> {
  return {
    // `pushedAt` falls back to the creation date, so without a real push date the two must not be compared.
    ...(raw.created_at && raw.pushed_at ? { createdAt: raw.created_at } : {}),
    ...(typeof raw.size === 'number' ? { sizeKb: raw.size } : {}),
    ...(raw.fork === true ? { fork: true } : {}),
    ...(raw.is_template === true ? { isTemplate: true } : {}),
  };
}

async function countItemsFromPagination(response: Response): Promise<number> {
  const link = response.headers.get('link');
  if (link) {
    const lastPart = link.split(',').find((part) => part.includes('rel="last"'));
    const match = lastPart?.match(/<([^>]+)>/);
    if (match?.[1]) {
      const page = new URL(match[1]).searchParams.get('page');
      if (page && Number.isFinite(Number(page))) {
        return Number(page);
      }
    }
  }
  const items = (await response.json()) as unknown[];
  return Array.isArray(items) ? items.length : 0;
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, BINARY_SNIFF_BYTES));
  return sample.includes(0);
}

async function readStreamUpTo(
  response: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  if (!response.body) {
    const arr = await response.arrayBuffer();
    const buf = Buffer.from(arr);
    if (buf.length > maxBytes) {
      return { buffer: buf.subarray(0, maxBytes), truncated: true };
    }
    return { buffer: buf, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return { buffer: Buffer.concat(chunks, total), truncated };
}
