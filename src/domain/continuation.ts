/**
 * Zero-disk-write continuation checkpoints for interrupted research calls.
 * Returned only on `rate_limited` or `budget_capped` interruptions so callers can
 * resume remaining lookups without repeating completed work or writing state to disk.
 */

import type { DiversifyBy } from './candidate.ts';
import type { ResearchDepth } from './depth.ts';

export type InterruptionReason =
  | 'github_rate_limit'
  | 'github_secondary_rate_limit'
  | 'ariq_session_budget';

export type ResumableToolName =
  | 'ariq_search_repos'
  | 'ariq_inspect_repo'
  | 'ariq_list_tree'
  | 'ariq_read_file'
  | 'ariq_search_code';

export type InspectSubtaskName =
  | 'resolveCommitSha'
  | 'activity'
  | 'topLevelTree'
  | 'readme'
  | 'ciRuns'
  | 'licenseExcerpt';

export interface PendingRelaxedRetry {
  originalQuery: string;
  query: string;
  droppedTerms: string[];
}

export interface RateLimitEvent {
  reason: 'github_rate_limit' | 'github_secondary_rate_limit';
  resetAt?: string;
}

export interface ContinuationCheckpoint {
  version: 1;
  reason: InterruptionReason;
  retryAfter?: string;
  sessionId?: string;
  depth: ResearchDepth;
  zeroDiskWrites: true;
  completed?: {
    queries?: string[];
    repo?: string;
    pinnedCommitSha?: string;
  };
  remaining: {
    tool: ResumableToolName;
    queries?: string[];
    pendingOriginalQueries?: string[];
    pendingRelaxedRetries?: PendingRelaxedRetry[];
    relaxEmpty?: boolean;
    perQuery?: number;
    diversifyBy?: DiversifyBy;
    repo?: string;
    ref?: string;
    readmeMode?: 'none' | 'excerpt' | 'full';
    includeReadme?: boolean;
    includeCi?: boolean;
    pendingSubtasks?: InspectSubtaskName[];
    path?: string;
    pathPrefix?: string;
    maxEntries?: number;
    query?: string;
    startLine?: number;
    endLine?: number;
    maxLines?: number;
  };
  nextStep: string;
}

export function classifyRateLimitReason(
  message?: string,
  kind?: 'primary' | 'secondary',
): 'github_rate_limit' | 'github_secondary_rate_limit' {
  if (kind === 'secondary') return 'github_secondary_rate_limit';
  return /secondary rate limit/i.test(message ?? '')
    ? 'github_secondary_rate_limit'
    : 'github_rate_limit';
}

/**
 * Merges multiple concurrent rate-limit events conservatively:
 * - Escalates to `github_secondary_rate_limit` if ANY event is secondary (never suggests PAT switching).
 * - Selects the LATEST valid `resetAt` timestamp across ALL active limits so callers are never
 *   told to retry before an active primary or secondary pause expires.
 */
export function mergeRateLimitInterruptions(events: RateLimitEvent[]): {
  reason: 'github_rate_limit' | 'github_secondary_rate_limit';
  retryAfter?: string;
} {
  const hasSecondary = events.some((e) => e.reason === 'github_secondary_rate_limit');
  let latestMs = -Infinity;
  let latestIso: string | undefined;
  for (const e of events) {
    if (!e.resetAt) continue;
    const ms = Date.parse(e.resetAt);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = new Date(ms).toISOString();
    }
  }
  return {
    reason: hasSecondary ? 'github_secondary_rate_limit' : 'github_rate_limit',
    ...(latestIso ? { retryAfter: latestIso } : {}),
  };
}

export function buildContinuationNextStep(
  reason: InterruptionReason,
  tool: ResumableToolName,
  depth: ResearchDepth,
  retryAfter?: string,
): string {
  if (reason === 'github_secondary_rate_limit') {
    const wait = retryAfter ? `until ${retryAfter}` : 'briefly';
    return `Wait ${wait} before calling ${tool} with the \`remaining\` arguments (ARIQ never switches tokens to bypass GitHub secondary rate limits).`;
  }
  if (reason === 'github_rate_limit') {
    const wait = retryAfter ? `until ${retryAfter}` : 'for the GitHub quota window to reset';
    return `Wait ${wait} (or configure a public-only read-only Fine-grained PAT, remove ARIQ_ANONYMOUS=1, and restart your host), then call ${tool} with the \`remaining\` arguments. Active session time does not burn while idle.`;
  }
  if (depth === 'deep') {
    return `ARIQ session budget reached (not a GitHub API rate limit). Call ${tool} with the \`remaining\` arguments using a fresh sessionId.`;
  }
  const suggestDepth = depth === 'quick' ? 'standard' : 'deep';
  return `ARIQ session budget reached (not a GitHub API rate limit). Call ${tool} with the \`remaining\` arguments using depth=${suggestDepth} (or a new sessionId).`;
}

export function createContinuationCheckpoint(opts: {
  reason: InterruptionReason;
  retryAfter?: string;
  sessionId?: string;
  depth: ResearchDepth;
  completed?: ContinuationCheckpoint['completed'];
  remaining: ContinuationCheckpoint['remaining'];
}): ContinuationCheckpoint {
  const cleanSessionId = opts.sessionId?.trim();
  const hasCompleted =
    opts.completed &&
    ((opts.completed.queries && opts.completed.queries.length > 0) ||
      Boolean(opts.completed.repo) ||
      Boolean(opts.completed.pinnedCommitSha));
  return {
    version: 1,
    reason: opts.reason,
    ...(opts.retryAfter ? { retryAfter: opts.retryAfter } : {}),
    ...(cleanSessionId ? { sessionId: cleanSessionId } : {}),
    depth: opts.depth,
    zeroDiskWrites: true,
    ...(hasCompleted ? { completed: opts.completed } : {}),
    remaining: opts.remaining,
    nextStep: buildContinuationNextStep(opts.reason, opts.remaining.tool, opts.depth, opts.retryAfter),
  };
}
