/**
 * Public GitHub REST API client implementing RepositorySource.
 * Strict allowlist (`https://api.github.com`), works unauthenticated by default,
 * checks file size before fetching raw blobs, never leaks tokens in errors,
 * and reports every real HTTP call via `onHttpRequest`.
 *
 * Public repositories only, fail closed. No confirmation is ever carried from one tool call to the next.
 * - Repository objects are checked by their own visibility flags.
 * - Everything inside a repository is requested without the token first, so GitHub itself decides at
 *   that moment that the content is public. Only when the anonymous quota is used up is the token sent;
 *   the content is then released only if the repository is confirmed public again after the read.
 */

import {
  SourceError,
  SourceNetworkError,
  SourceNotPublicError,
  SourceRateLimitedError,
  type CiRunSummary,
  type CodeSearchResponse,
  type FileContent,
  type GitHubQuotaSnapshot,
  type QuotaBucketKey,
  type QuotaBucketState,
  type RepositorySource,
  type RequestOptions,
  type TreeEntry,
} from '../../application/ports/repository-source.ts';
import type { Candidate } from '../../domain/candidate.ts';
import { buildPermalink } from '../../domain/evidence.ts';
import type { ActivityFacts } from '../../domain/health.ts';
import { assertAllowedGitHubApiUrl, InvalidRepoNameError, parseRepoName, type RepoName } from '../../domain/repo-name.ts';
import { classifyVisibility } from '../../domain/visibility.ts';
import { Concurrency, systemClock, type Clock } from './concurrency.ts';

const API_BASE = 'https://api.github.com';
const JSON_MEDIA = 'application/vnd.github+json';
const RAW_MEDIA = 'application/vnd.github.raw';
const MAX_RETRY_WAIT_MS = 5_000;
const BINARY_SNIFF_BYTES = 4_096;
/** GitHub asks callers to wait at least this long when a limit comes without a time. */
const DEFAULT_LIMIT_WAIT_MS = 60_000;
/** Asks GitHub to leave non-public repositories out, so they cannot take up result slots or counts. */
const PUBLIC_QUALIFIER = 'is:public';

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
    repository?: unknown;
    text_matches?: Array<{ fragment?: string }>;
  }>;
}

type RequestInitOptions = {
  raw?: boolean;
  textMatch?: boolean;
  allow?: number[];
  /** Before a 404 is taken to mean "no such path", check that the repository itself is available. */
  confirmMissing?: boolean;
} & RequestOptions;

export class GitHubRestSource implements RepositorySource {
  private readonly token: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly clock: Clock;
  private readonly concurrency: Concurrency;
  private readonly userAgent: string;
  private anonymousPausedUntil = 0;
  private readonly quotaBuckets: Partial<Record<QuotaBucketKey, QuotaBucketState>> = {};
  /**
   * Repository confirmed earlier in the same tool call, which is identified by its abort signal. It only
   * saves asking twice before a read; what a read may release never depends on it.
   */
  private readonly confirmedInCall = new WeakMap<AbortSignal, string>();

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

  getQuotaSnapshot(): GitHubQuotaSnapshot {
    const buckets: Partial<Record<QuotaBucketKey, QuotaBucketState>> = {};
    for (const [k, v] of Object.entries(this.quotaBuckets) as Array<[QuotaBucketKey, QuotaBucketState]>) {
      buckets[k] = { ...v };
    }
    return { authMode: this.authMode, buckets };
  }

  private classifyQuotaBucket(path: string, sentWithToken: boolean, resourceHeader: string | null): QuotaBucketKey {
    const cleanPath = path.split('?')[0] ?? path;
    const resource = resourceHeader?.trim().toLowerCase() ?? '';
    if (sentWithToken) {
      if (resource === 'code_search' || cleanPath === '/search/code') return 'authenticated_code_search';
      if (resource === 'search' || cleanPath.startsWith('/search/')) return 'authenticated_search';
      return 'authenticated_core';
    }
    if (resource === 'search' || cleanPath.startsWith('/search/')) return 'anonymous_search';
    return 'anonymous_core';
  }

  private recordQuotaHeaders(path: string, sentWithToken: boolean, response: Response): QuotaBucketKey | null {
    const parseIntHeader = (name: string): number | null => {
      const raw = response.headers.get(name);
      if (raw === null || raw.trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    };
    const limit = parseIntHeader('x-ratelimit-limit');
    const remaining = parseIntHeader('x-ratelimit-remaining');
    const used = parseIntHeader('x-ratelimit-used');
    const resetEpoch = parseIntHeader('x-ratelimit-reset');
    const resourceHeader = response.headers.get('x-ratelimit-resource');
    if (limit === null && remaining === null && used === null && resetEpoch === null && !resourceHeader) {
      return null;
    }
    const bucket = this.classifyQuotaBucket(path, sentWithToken, resourceHeader);
    const prev = this.quotaBuckets[bucket];
    const resetDate = resetEpoch && resetEpoch > 0 ? new Date(resetEpoch * 1000) : null;
    const resetAt = resetDate && Number.isFinite(resetDate.getTime()) ? resetDate.toISOString() : (prev?.resetAt ?? null);
    this.quotaBuckets[bucket] = {
      limit: limit ?? prev?.limit ?? null,
      remaining: remaining ?? prev?.remaining ?? null,
      used: used ?? prev?.used ?? null,
      resetAt,
      observedAt: new Date(this.clock.now()).toISOString(),
      ...(prev?.secondaryLimitedUntil ? { secondaryLimitedUntil: prev.secondaryLimitedUntil } : {}),
    };
    return bucket;
  }

  async search(query: string, perQuery: number, opts?: RequestOptions): Promise<Candidate[]> {
    const params = new URLSearchParams({
      q: `${query} ${PUBLIC_QUALIFIER}`,
      per_page: String(Math.max(1, Math.min(20, perQuery))),
    });
    const res = await this.request(`/search/repositories?${params.toString()}`, opts);
    const data = await readJson<SearchReposJson>(res);
    if (!Array.isArray(data.items)) throw new SourceError('Repository search response missing a valid listing.');
    let partial = data.incomplete_results === true;
    const candidates = data.items.flatMap((item) => {
      const visibility = classifyVisibility(item);
      if (visibility !== 'public') {
        // A non-public match is dropped without a count or status change: even "1 hidden" would disclose it.
        // Missing flags say nothing about any repository, but must not turn into a false "no results".
        if (visibility === 'unknown') partial = true;
        return [];
      }
      try {
        return [{ ...toCandidate(item), ...searchClues(item) }];
      } catch (error) {
        // One unreadable entry must not discard the whole page; report the page as partial instead.
        if (!(error instanceof InvalidRepoNameError)) throw error;
        partial = true;
        return [];
      }
    });
    if (partial) opts?.onPartialSearch?.();
    return candidates;
  }

  async repository(name: RepoName, opts?: RequestOptions): Promise<Candidate> {
    return toCandidate(await this.fetchPublicRepository(name, opts));
  }

  private async fetchPublicRepository(name: RepoName, opts: RequestOptions = {}): Promise<RepoJson> {
    const path = `/repos/${name}`;
    // 403 covers organization sign-on errors, which would otherwise reveal a non-public repository.
    const init = { ...opts, allow: [403, 404] };
    const res = (await this.requestWithoutToken(path, init)) ?? (await this.request(path, init));
    const data = res.ok ? await readJson<RepoJson>(res) : null;
    if (classifyVisibility(data) !== 'public') throw new SourceNotPublicError();
    if (opts.signal) this.confirmedInCall.set(opts.signal, name);
    return data!;
  }

  /** Every request for something inside a repository goes through here. */
  private async repoRequest(name: RepoName, suffix: string, opts: RequestInitOptions = {}): Promise<Response> {
    const path = `/repos/${name}${suffix}`;
    const open = this.isAuthenticated ? await this.requestWithoutToken(path, opts) : await this.request(path, opts);
    if (!open) return this.releaseIfPublic(name, opts, () => this.request(path, opts));
    if (open.ok && opts.signal) this.confirmedInCall.set(opts.signal, name);
    // Without a token, a missing path and a repository that is missing or not public look the same.
    // Confirm the repository is public first; if it became public during the call, retry the read once.
    if (open.status === 404 && opts.confirmMissing) {
      await open.body?.cancel().catch(() => {});
      await this.fetchPublicRepository(name, { signal: opts.signal, onHttpRequest: opts.onHttpRequest });
      const retry = this.isAuthenticated
        ? await this.requestWithoutToken(path, { ...opts, confirmMissing: false })
        : await this.request(path, { ...opts, confirmMissing: false });
      if (!retry) return this.releaseIfPublic(name, opts, () => this.request(path, opts));
      if (retry.ok && opts.signal) this.confirmedInCall.set(opts.signal, name);
      // Confirm visibility AFTER a still-anonymous 404 so private -> public -> private
      // never misclassifies an unavailable repository as "File not found at this commit."
      if (retry.status === 404) {
        try {
          await this.fetchPublicRepository(name, { signal: opts.signal, onHttpRequest: opts.onHttpRequest });
        } catch (error) {
          await retry.body?.cancel().catch(() => {});
          throw error;
        }
      }
      return retry;
    }
    return open;
  }

  /**
   * For responses obtained with the token. The check before keeps ARIQ from asking for non-public content;
   * the check after is the one that counts, because the repository may have changed since the first.
   * It also runs when the read failed, so a failure says nothing about a non-public repository.
   */
  private async releaseIfPublic(
    name: RepoName,
    opts: RequestOptions,
    read: () => Promise<Response>,
    onConfirmed?: (confirmed: RepoJson) => void,
  ): Promise<Response> {
    const lookup: RequestOptions = { signal: opts.signal, onHttpRequest: opts.onHttpRequest };
    if (!opts.signal || this.confirmedInCall.get(opts.signal) !== name) await this.fetchPublicRepository(name, lookup);
    let response: Response | null = null;
    let failure: SourceError | null = null;
    try {
      response = await read();
    } catch (error) {
      // Without an HTTP status, or when rate limited, the failure does not come from the repository.
      if (!(error instanceof SourceError) || error.statusCode === null || error instanceof SourceRateLimitedError) throw error;
      failure = error;
    }
    let confirmed: RepoJson;
    try {
      confirmed = await this.fetchPublicRepository(name, lookup);
    } catch (error) {
      await response?.body?.cancel().catch(() => {});
      throw error;
    }
    onConfirmed?.(confirmed);
    if (failure) throw failure;
    return response!;
  }

  /**
   * Returns null when there is no token to fall back to anyway, or when the anonymous quota is used up.
   * Any other limit is GitHub asking for a pause, so it is reported and not worked around with the token.
   */
  private async requestWithoutToken(path: string, opts: RequestInitOptions): Promise<Response | null> {
    if (!this.isAuthenticated || this.clock.now() < this.anonymousPausedUntil) return null;
    const response = await this.send(path, { ...opts, withoutToken: true });
    const limit = await this.readLimit(response);
    const bucket = this.classifyQuotaBucket(path, false, response.headers.get('x-ratelimit-resource'));
    if (limit?.secondary) {
      const existing = this.quotaBuckets[bucket];
      this.quotaBuckets[bucket] = {
        limit: existing?.limit ?? null,
        remaining: existing?.remaining ?? null,
        used: existing?.used ?? null,
        resetAt: existing?.resetAt ?? null,
        observedAt: new Date(this.clock.now()).toISOString(),
        secondaryLimitedUntil: limit.resetAt?.toISOString() ?? null,
      };
      throw rateLimitError(limit.resetAt, { kind: 'secondary', bucket });
    }
    if (response.headers.get('x-ratelimit-remaining') === '0') {
      this.anonymousPausedUntil = this.extractResetDate(response)?.getTime() ?? this.clock.now() + DEFAULT_LIMIT_WAIT_MS;
      if (limit) return null;
    }
    if (limit) throw rateLimitError(limit.resetAt, { kind: 'primary', bucket });
    return this.accept(response, path, opts);
  }

  async resolveCommitSha(name: RepoName, ref: string, opts?: RequestOptions): Promise<string> {
    const res = await this.repoRequest(name, `/commits/${encodeURIComponent(ref)}`, opts);
    const data = await readJson<CommitRefJson>(res);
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
        const commitsRes = await this.repoRequest(name, `/commits?${commitsParams.toString()}`, {
          ...opts,
          allow: [409],
        });
        commitsLast90Days = commitsRes.status === 409 ? 0 : await countItemsFromPagination(commitsRes);
      } catch (err) {
        if (err instanceof SourceRateLimitedError || err instanceof SourceNotPublicError) throw err;
        commitsLast90Days = null;
      }
    })();

    const releaseTask = (async () => {
      try {
        const relRes = await this.repoRequest(name, `/releases/latest`, {
          ...opts,
          allow: [404],
        });
        if (relRes.ok) {
          const rel = await readJson<ReleaseJson>(relRes);
          if (rel.tag_name) {
            latestRelease = {
              tag: rel.tag_name,
              publishedAt: rel.published_at ?? rel.created_at ?? '',
            };
          }
        }
      } catch (err) {
        if (err instanceof SourceNotPublicError) throw err;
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
    const metaRes = await this.repoRequest(name, `/readme?${params.toString()}`, {
      ...opts,
      allow: [404],
    });
    if (metaRes.status === 404) {
      return null;
    }
    const meta = await readJson<ContentsMetaJson>(metaRes);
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
    const res = await this.repoRequest(name, `/git/trees/${encodeURIComponent(ref)}${query}`, opts);
    const data = await readJson<TreeApiJson>(res);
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
    const metaRes = await this.repoRequest(name, `/contents/${encodedPath}?${params.toString()}`, {
      ...opts,
      allow: [404],
      confirmMissing: true,
    });
    if (metaRes.status === 404) {
      return { kind: 'missing' };
    }

    const body = await readJson<ContentsMetaJson | ContentsMetaJson[]>(metaRes);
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

    const rawRes = await this.repoRequest(name, `/contents/${encodedPath}?${params.toString()}`, {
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
    const res = await this.repoRequest(name, `/actions/runs?${params.toString()}`, opts);
    const data = await readJson<WorkflowRunsJson>(res);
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

    // Code search always needs the token. Matches carry flags, but an empty result has none and would still
    // say something, so the repository is confirmed as well.
    // `is:public` is not an option here: GitHub code search does not support it and returns nothing.
    const q = `${query} repo:${name}`;
    const params = new URLSearchParams({ q, per_page: '15' });
    let canonicalFullName: string | null = null;
    const res = await this.releaseIfPublic(
      name,
      opts ?? {},
      () => this.request(`/search/code?${params.toString()}`, {
        ...opts,
        textMatch: true,
        allow: [401, 403],
      }),
      (confirmed) => {
        if (typeof confirmed.full_name === 'string' && confirmed.full_name.trim()) {
          canonicalFullName = confirmed.full_name.trim();
        }
      },
    );

    // A rate limit was already reported by request(), so this is GitHub declining the search itself.
    if (res.status === 401 || res.status === 403) {
      return this.treePathFallback(name, query, ref, opts);
    }

    const data = await readJson<CodeSearchJson>(res);
    if (!Array.isArray(data.items) || data.items.some((item) => !item || typeof item.path !== 'string')) {
      throw new SourceError('Code-search response missing a valid listing.');
    }
    if (data.items.some((item) => classifyVisibility(item.repository) !== 'public')) {
      throw new SourceNotPublicError();
    }
    const allowedName = canonicalFullName ? (canonicalFullName as string).toLowerCase() : name.toLowerCase();
    let repoMismatchCount = 0;
    const verifiedItems = data.items.filter((item) => {
      const rawFullName = (item.repository as { full_name?: unknown })?.full_name;
      if (typeof rawFullName !== 'string' || !rawFullName.trim() || rawFullName.trim().toLowerCase() !== allowedName) {
        repoMismatchCount += 1;
        return false;
      }
      return true;
    });
    const matches = verifiedItems.map((item) => ({
      path: item.path ?? '',
      url: item.html_url ?? '',
      ...(item.text_matches?.[0]?.fragment ? { fragment: item.text_matches[0].fragment.slice(0, 240) } : {}),
    }));
    const incomplete = data.incomplete_results === true;

    return {
      mode: 'github_code_search',
      ...(incomplete ? { incomplete: true } : {}),
      ...(repoMismatchCount > 0 ? { repoMismatchCount } : {}),
      matches,
      totalCount: repoMismatchCount > 0
        ? matches.length
        : typeof data.total_count === 'number'
          ? data.total_count
          : matches.length,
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
    opts: RequestInitOptions = {},
  ): Promise<Response> {
    const sentWithToken = Boolean(this.token);
    let response = await this.send(path, opts);
    let limit = await this.readLimit(response);
    if (limit) {
      const waitMs = limit.resetAt ? Math.max(0, limit.resetAt.getTime() - this.clock.now()) : MAX_RETRY_WAIT_MS + 1;
      if (waitMs <= MAX_RETRY_WAIT_MS) {
        await this.clock.sleep(waitMs);
        response = await this.send(path, opts);
        limit = await this.readLimit(response);
      }
      if (limit) {
        const bucket = this.classifyQuotaBucket(path, sentWithToken, response.headers.get('x-ratelimit-resource'));
        if (limit.secondary) {
          const existing = this.quotaBuckets[bucket];
          this.quotaBuckets[bucket] = {
            limit: existing?.limit ?? null,
            remaining: existing?.remaining ?? null,
            used: existing?.used ?? null,
            resetAt: existing?.resetAt ?? null,
            observedAt: new Date(this.clock.now()).toISOString(),
            secondaryLimitedUntil: limit.resetAt?.toISOString() ?? null,
          };
        }
        throw rateLimitError(limit.resetAt, { kind: limit.secondary ? 'secondary' : 'primary', bucket });
      }
    }

    return this.accept(response, path, opts);
  }

  private accept(response: Response, path: string, opts: RequestInitOptions): Response {
    if (response.ok || opts.allow?.includes(response.status)) {
      return response;
    }

    const cleanPath = path.split('?')[0] ?? path;
    throw new SourceError(`GitHub request failed with HTTP ${response.status} for ${cleanPath}`, response.status);
  }

  private async send(
    path: string,
    opts: RequestInitOptions & { withoutToken?: boolean },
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
      if (this.token && !opts.withoutToken) {
        headers['Authorization'] = `Bearer ${this.token}`;
      }

      opts.onHttpRequest?.();
      try {
        const res = await this.fetchFn(targetUrl.toString(), {
          headers,
          signal: opts.signal,
        });
        this.recordQuotaHeaders(path, Boolean(this.token && !opts.withoutToken), res);
        return res;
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

  /** `secondary` means GitHub asked for a pause, as opposed to the hourly quota being used up. */
  private async readLimit(response: Response): Promise<{ resetAt: Date | null; secondary: boolean } | null> {
    if (response.status !== 403 && response.status !== 429) return null;
    const quotaUsedUp = response.headers.get('x-ratelimit-remaining') === '0';
    const retryAfter = response.headers.get('retry-after') !== null;
    // Sometimes only the message tells a secondary limit apart. The message is never passed on.
    const secondary = retryAfter || /secondary rate limit/i.test(await response.clone().text().catch(() => ''));
    if (!secondary && !quotaUsedUp && response.status !== 429) return null;
    // While quota is left, the reset header describes the quota and not the pause.
    const resetAt = !secondary || retryAfter || quotaUsedUp ? this.extractResetDate(response) : null;
    return { secondary, resetAt: resetAt ?? (secondary ? new Date(this.clock.now() + DEFAULT_LIMIT_WAIT_MS) : null) };
  }

  private extractResetDate(response: Response): Date | null {
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null) {
      const secs = Number(retryAfter);
      if (Number.isFinite(secs) && secs >= 0) {
        const d = new Date(this.clock.now() + secs * 1000);
        if (Number.isFinite(d.getTime())) return d;
      }
    }
    const resetHeader = response.headers.get('x-ratelimit-reset');
    if (resetHeader !== null) {
      const epochSecs = Number(resetHeader);
      if (Number.isFinite(epochSecs) && epochSecs > 0) {
        const d = new Date(epochSecs * 1000);
        if (Number.isFinite(d.getTime())) return d;
      }
    }
    return null;
  }
}

function rateLimitError(
  resetAt: Date | null,
  opts?: { kind?: 'primary' | 'secondary'; bucket?: QuotaBucketKey },
): SourceRateLimitedError {
  const kind = opts?.kind ?? 'primary';
  const bucketLabel = opts?.bucket ? ` (${opts.bucket})` : '';
  const resetText = resetAt ? `; resets at ${resetAt.toISOString()}` : '';
  const message =
    kind === 'secondary'
      ? `GitHub secondary rate limit reached${bucketLabel}${resetText}. ARIQ will not switch tokens to bypass secondary limits.`
      : `GitHub rate limit reached${bucketLabel}${resetText} (GitHub API quota, not an ARIQ session budget cap).`;
  return new SourceRateLimitedError(resetAt, message, opts);
}

/** Parser errors quote the response body, so they are replaced before they can reach a caller. */
async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof SyntaxError) throw new SourceError('GitHub returned a response that is not valid JSON.');
    throw error;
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
  const items = await readJson<unknown[]>(response);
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
