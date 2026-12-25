/**
 * Port interface for read-only repository data sources.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT)
 * and extended for pinned commits, recursive trees, CI runs, code search, and exact HTTP metering.
 */

import type { Candidate } from '../../domain/candidate.ts';
import type { ActivityFacts } from '../../domain/health.ts';
import type { RepoName } from '../../domain/repo-name.ts';

export interface RequestOptions {
  signal?: AbortSignal;
  onHttpRequest?: () => void;
  /** Present partial search leads without claiming a timed-out search was empty or complete. */
  onPartialSearch?: () => void;
}

export interface CiRunSummary {
  workflowName: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  event: string;
  htmlUrl: string;
  updatedAt: string;
}

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | 'other';
  size?: number;
}

export type FileContent =
  | { kind: 'text'; text: string; sizeBytes: number; truncated: boolean; sha?: string }
  | { kind: 'binary'; sizeBytes: number; reason: string }
  | { kind: 'missing' }
  | { kind: 'directory'; entries: string[] };

export interface CodeSearchMatch {
  path: string;
  url: string;
  fragment?: string;
}

export interface CodeSearchResponse {
  incomplete?: boolean;
  repoMismatchCount?: number;
  mode: 'github_code_search' | 'tree_path_fallback';
  matches: CodeSearchMatch[];
  totalCount: number;
  note?: string;
}

export class SourceError extends Error {
  override name = 'SourceError';
  constructor(
    message: string,
    readonly statusCode: number | null = null,
  ) {
    super(message);
  }
}

export type QuotaBucketKey =
  | 'anonymous_core'
  | 'anonymous_search'
  | 'authenticated_core'
  | 'authenticated_search'
  | 'authenticated_code_search';

export interface QuotaBucketState {
  limit: number | null;
  remaining: number | null;
  used: number | null;
  resetAt: string | null;
  observedAt: string;
  secondaryLimitedUntil?: string | null;
}

export interface GitHubQuotaSnapshot {
  authMode: 'authenticated' | 'unauthenticated';
  buckets: Partial<Record<QuotaBucketKey, QuotaBucketState>>;
}

export class SourceRateLimitedError extends SourceError {
  override name = 'SourceRateLimitedError';
  readonly kind: 'primary' | 'secondary';
  readonly bucket?: QuotaBucketKey;
  constructor(
    readonly resetAt: Date | null,
    message: string,
    opts?: { kind?: 'primary' | 'secondary'; bucket?: QuotaBucketKey },
  ) {
    super(message, 429);
    this.kind = opts?.kind ?? 'primary';
    this.bucket = opts?.bucket;
  }
}

export class SourceNetworkError extends SourceError {
  override name = 'SourceNetworkError';
  constructor(message: string) {
    super(message, null);
  }
}

export class SourceAuthRequiredError extends SourceError {
  override name = 'SourceAuthRequiredError';
  constructor(message: string) {
    super(message, 401);
  }
}

/**
 * One message for missing, private, internal and unconfirmed repositories, so a caller cannot
 * learn from the error that a non-public repository exists.
 */
export class SourceNotPublicError extends SourceError {
  override name = 'SourceNotPublicError';
  constructor() {
    super(
      'Repository not available: it was not found, or GitHub did not confirm that it is public. ARIQ reads public repositories only.',
      404,
    );
  }
}

/**
 * Implementations must enforce the public-repositories-only policy themselves: return nothing
 * from, and nothing about, a repository that is not confirmed public.
 */
export interface RepositorySource {
  readonly isAuthenticated: boolean;
  readonly authMode: 'authenticated' | 'unauthenticated';
  getQuotaSnapshot?(): GitHubQuotaSnapshot;
  search(query: string, perQuery: number, opts?: RequestOptions): Promise<Candidate[]>;
  repository(name: RepoName, opts?: RequestOptions): Promise<Candidate>;
  resolveCommitSha(name: RepoName, ref: string, opts?: RequestOptions): Promise<string>;
  activity(
    name: RepoName,
    since: Date,
    knownOpenIssuesAndPrs: number | null,
    opts?: RequestOptions,
  ): Promise<ActivityFacts>;
  readme(
    name: RepoName,
    ref: string,
    maxBytes: number,
    opts?: RequestOptions,
  ): Promise<{ text: string; path: string; truncated: boolean } | null>;
  tree(
    name: RepoName,
    ref: string,
    recursive: boolean,
    opts?: RequestOptions,
  ): Promise<{ entries: TreeEntry[]; truncated: boolean }>;
  file(
    name: RepoName,
    path: string,
    ref: string,
    maxBytes: number,
    opts?: RequestOptions,
  ): Promise<FileContent>;
  ciRuns(name: RepoName, headSha: string, opts?: RequestOptions): Promise<CiRunSummary[]>;
  searchCode(
    name: RepoName,
    query: string,
    ref: string,
    opts?: RequestOptions,
  ): Promise<CodeSearchResponse>;
}
