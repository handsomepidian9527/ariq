/**
 * Reads a bounded slice of a single file from a GitHub repository at a pinned commit SHA,
 * returning 1-based line numbers, exact permalink, evidence classification, and untrusted boundary wrapping.
 * Explicitly reports `status: "out_of_range"` when requested lines fall outside the loaded file content.
 */

import type { BudgetTracker, CallBudgetSnapshot } from '../domain/budget.ts';
import { classifyRateLimitReason, createContinuationCheckpoint, type ContinuationCheckpoint } from '../domain/continuation.ts';
import {
  buildPermalink,
  classifyFileEvidenceType,
  formatLineNumberedSlice,
  type EvidenceType,
  type SourceStatus,
} from '../domain/evidence.ts';
import { parseRepoName, sanitizeGitRef, sanitizeRepoPath } from '../domain/repo-name.ts';
import { wrapUntrustedContent, type InjectionSignal } from '../domain/untrusted.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import { emitDeepQuotaPreflight } from './quota-preflight.ts';
import { SourceRateLimitedError, type GitHubQuotaSnapshot, type RepositorySource } from './ports/repository-source.ts';

export interface ReadFileResult {
  status: SourceStatus;
  repo: string;
  path: string;
  pinnedCommitSha: string | null;
  permalink: string | null;
  evidenceType: EvidenceType;
  note?: string;
  content: string | null;
  startLine?: number;
  endLine?: number;
  totalLines?: number;
  sizeBytes?: number;
  truncated?: boolean;
  outOfRange?: boolean;
  directoryEntries?: string[];
  hasSuspiciousInstructions?: boolean;
  injectionSignals?: InjectionSignal[];
  secretsRedacted?: boolean;
  githubQuota?: GitHubQuotaSnapshot;
  continuation?: ContinuationCheckpoint;
  gaps: string[];
  callExceededReasons?: string[];
  budget: CallBudgetSnapshot;
}

/**
 * Optional compact projection for an already successful bounded file read. All nonordinary
 * results keep the full envelope so absence, budget limits and safety diagnostics are visible.
 * Eligibility is scoped strictly to THIS call's safety, integrity, and gap diagnostics so
 * unrelated prior session gaps do not poison subsequent clean reads.
 * The quoted, line-numbered source (including its untrusted boundary) is never shortened.
 */
export function projectReadReceipt(full: ReadFileResult) {
  const callExceeded =
    full.callExceededReasons !== undefined
      ? full.callExceededReasons.length > 0
      : full.budget.exceededReasons.length > 0;
  if (
    full.status !== 'ok' ||
    full.content === null ||
    !full.permalink ||
    !full.pinnedCommitSha ||
    full.truncated ||
    full.outOfRange ||
    full.hasSuspiciousInstructions ||
    full.secretsRedacted ||
    Boolean(full.injectionSignals?.length) ||
    full.gaps.length > 0 ||
    callExceeded
  ) {
    return full;
  }
  return {
    format: 'receipt-v1' as const, status: full.status, permalink: full.permalink,
    pinnedCommitSha: full.pinnedCommitSha, evidenceType: full.evidenceType,
    ...(full.note ? { note: full.note } : {}), content: full.content,
  };
}

export async function readFile(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; path: string; ref?: string; startLine?: number; endLine?: number; maxLines?: number; sessionId?: string },
): Promise<ReadFileResult> {
  return deps.budget.withActiveSpan(() => runReadFile(deps, input));
}

async function runReadFile(
  deps: { source: RepositorySource; budget: BudgetTracker },
  input: { repo: string; path: string; ref?: string; startLine?: number; endLine?: number; maxLines?: number; sessionId?: string },
): Promise<ReadFileResult> {
  const { source, budget } = deps;
  const scope = budget.beginCall();
  budget.consumeToolCall();
  const repo = parseRepoName(input.repo);
  const repoPath = sanitizeRepoPath(input.path);
  const requestedRef = input.ref ? sanitizeGitRef(input.ref) : 'HEAD';
  const evidenceType = classifyFileEvidenceType(repoPath);

  if (!repoPath) {
    scope.addGap('Path was empty; pass a repository-relative file path or use ariq_list_tree.');
    return {
      status: 'empty',
      repo,
      path: repoPath,
      pinnedCommitSha: null,
      permalink: null,
      evidenceType: 'unknown',
      content: null,
      gaps: scope.gaps,
      callExceededReasons: scope.exceededReasons,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  }

  const rangeArgs = {
    ...(input.startLine !== undefined ? { startLine: input.startLine } : {}),
    ...(input.endLine !== undefined ? { endLine: input.endLine } : {}),
    ...(input.maxLines !== undefined ? { maxLines: input.maxLines } : {}),
  };

  if (!budget.canReadFile(scope) || !budget.canMakeRequest(1, scope)) {
    const continuation = createContinuationCheckpoint({
      reason: 'ariq_session_budget',
      sessionId: input.sessionId,
      depth: budget.depth,
      remaining: { tool: 'ariq_read_file', repo, path: repoPath, ref: requestedRef, ...rangeArgs },
    });
    return {
      status: 'budget_capped',
      repo,
      path: repoPath,
      pinnedCommitSha: null,
      permalink: null,
      evidenceType: 'unknown',
      content: null,
      continuation,
      gaps: scope.gaps,
      callExceededReasons: scope.exceededReasons,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  }

  const preflight = emitDeepQuotaPreflight(source, budget, scope, 'repo');
  const quotaFor = (force = false) => (preflight.warned || force) ? source.getQuotaSnapshot?.() : undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, budget.remainingDurationMs()));
  let resolvedSha: string | null = /^[0-9a-f]{40}$/i.test(requestedRef) ? requestedRef : null;
  try {
    let ref = requestedRef;
    if (!resolvedSha) {
      ref = await runMetered(budget, scope, controller.signal, (opts) =>
        source.resolveCommitSha(repo, requestedRef, opts),
      );
      resolvedSha = ref;
    }

    if (!budget.canMakeRequest(1, scope)) {
      const quotaSnapshot = quotaFor();
      const continuation = createContinuationCheckpoint({
        reason: 'ariq_session_budget',
        sessionId: input.sessionId,
        depth: budget.depth,
        completed: { repo, pinnedCommitSha: ref },
        remaining: { tool: 'ariq_read_file', repo, path: repoPath, ref, ...rangeArgs },
      });
      return {
        status: 'budget_capped',
        repo,
        path: repoPath,
        pinnedCommitSha: ref,
        permalink: null,
        evidenceType: 'unknown',
        content: null,
        ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
        continuation,
        gaps: scope.gaps,
        callExceededReasons: scope.exceededReasons,
        budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
      };
    }

    const maxBytes = Math.min(budget.limits.maxFileBytes || 64 * 1024, budget.remainingBytes());
    const fileRes = await runMetered(budget, scope, controller.signal, (opts) =>
      source.file(repo, repoPath, ref, maxBytes, opts),
    );

    if (fileRes.kind === 'missing') {
      const quotaSnapshot = quotaFor();
      return {
        status: 'empty',
        repo,
        path: repoPath,
        pinnedCommitSha: ref,
        permalink: null,
        evidenceType: 'unknown',
        note: 'File not found at this commit.',
        content: null,
        ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
        gaps: scope.gaps,
        callExceededReasons: scope.exceededReasons,
        budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
      };
    }

    if (fileRes.kind === 'directory') {
      const quotaSnapshot = quotaFor();
      return {
        status: 'ok',
        repo,
        path: repoPath,
        pinnedCommitSha: ref,
        permalink: `https://github.com/${repo}/tree/${encodeURIComponent(ref)}/${repoPath.split('/').map(encodeURIComponent).join('/')}`,
        evidenceType: 'api_metadata',
        note: 'Path is a directory; entries returned.',
        content: null,
        directoryEntries: fileRes.entries,
        ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
        gaps: scope.gaps,
        callExceededReasons: scope.exceededReasons,
        budget: budget.snapshotForCall(scope),
      };
    }

    if (fileRes.kind === 'binary') {
      scope.addGap(`Skipped binary/oversized file ${repo}@${ref}:${repoPath} (${fileRes.reason}).`);
      const quotaSnapshot = quotaFor();
      return {
        status: 'budget_capped',
        repo,
        path: repoPath,
        pinnedCommitSha: ref,
        permalink: buildPermalink(repo, ref, repoPath),
        evidenceType: 'unknown',
        note: fileRes.reason,
        content: null,
        sizeBytes: fileRes.sizeBytes,
        ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
        gaps: scope.gaps,
        callExceededReasons: scope.exceededReasons,
        budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
      };
    }

    const rawBytes = Buffer.byteLength(fileRes.text, 'utf8');
    budget.consumeFileRead(rawBytes);

    const sliced = formatLineNumberedSlice(fileRes.text, input.startLine, input.endLine, input.maxLines ?? 400);
    if (!sliced.ok) {
      const truncNote = fileRes.truncated
        ? ` Note: file was truncated at ${maxBytes} bytes (total size=${fileRes.sizeBytes} bytes), so lines beyond line ${sliced.totalLines} were not loaded.`
        : '';
      const reason = `${sliced.reason}${truncNote}`;
      scope.addGap(`${repo}@${ref}:${repoPath}: ${reason}`);
      const quotaSnapshot = quotaFor();
      return {
        status: 'out_of_range',
        repo,
        path: repoPath,
        pinnedCommitSha: ref,
        permalink: null,
        evidenceType: 'unknown',
        note: reason,
        content: null,
        totalLines: sliced.totalLines,
        sizeBytes: fileRes.sizeBytes,
        truncated: fileRes.truncated,
        outOfRange: true,
        ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
        gaps: scope.gaps,
        callExceededReasons: scope.exceededReasons,
        budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
      };
    }

    const wrapped =
      sliced.totalLines === 0
        ? {
            text: '',
            injectionSignals: [] as InjectionSignal[],
            hasSuspiciousInstructions: false,
            secretsRedacted: false,
          }
        : wrapUntrustedContent(
            sliced.numberedText,
            `${repo}@${ref}:${repoPath}#L${sliced.startLine}-L${sliced.endLine}`,
          );
    const truncated = fileRes.truncated || sliced.truncatedByLines;

    if (truncated) {
      scope.addGap(
        `File ${repo}@${ref}:${repoPath} truncated (shown lines ${sliced.startLine}-${sliced.endLine}, size=${fileRes.sizeBytes} bytes, budget maxBytes=${maxBytes}).`,
      );
    }
    if (sliced.clampedEndLine) {
      scope.addGap(
        `Requested endLine (${input.endLine}) exceeded loaded line count (${sliced.totalLines}) for ${repo}@${ref}:${repoPath}; clamped to line ${sliced.endLine}.`,
      );
    }
    if (wrapped.hasSuspiciousInstructions) {
      scope.addGap(
        `Suspicious prompt-injection pattern(s) detected in ${repo}:${repoPath} (${wrapped.injectionSignals.map((s) => s.category).join(', ')}).`,
      );
    }
    if (wrapped.secretsRedacted) {
      scope.addGap(`Secret-like token pattern(s) redacted in ${repo}:${repoPath} (line numbers preserved).`);
    }

    const noteParts: string[] = [];
    if (evidenceType === 'test_inspected') {
      noteParts.push('Reading tests does not verify that tests pass.');
    } else if (evidenceType === 'doc_claim') {
      noteParts.push('Documentation claims should be cross-checked against inspected source code.');
    }
    if (sliced.clampedEndLine) {
      noteParts.push(`endLine clamped from ${input.endLine} to ${sliced.endLine}.`);
    }
    const note = noteParts.length > 0 ? noteParts.join(' ') : undefined;

    const quotaSnapshot = quotaFor();
    return {
      status: 'ok',
      repo,
      path: repoPath,
      pinnedCommitSha: ref,
      permalink:
        sliced.totalLines === 0
          ? buildPermalink(repo, ref, repoPath)
          : buildPermalink(repo, ref, repoPath, sliced.startLine, sliced.endLine),
      evidenceType,
      ...(note ? { note } : {}),
      content: wrapped.text,
      startLine: sliced.startLine,
      endLine: sliced.endLine,
      totalLines: sliced.totalLines,
      sizeBytes: fileRes.sizeBytes,
      truncated,
      outOfRange: false,
      hasSuspiciousInstructions: wrapped.hasSuspiciousInstructions,
      injectionSignals: wrapped.injectionSignals,
      secretsRedacted: wrapped.secretsRedacted,
      ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
      gaps: scope.gaps,
      callExceededReasons: scope.exceededReasons,
      budget: budget.snapshotForCall(scope),
    };
  } catch (error) {
    const status: SourceStatus = error instanceof RequestBudgetError ? 'budget_capped' : error instanceof SourceRateLimitedError ? 'rate_limited' : 'failed';
    scope.addGap(`Failed to read ${repo}:${repoPath}: ${error instanceof Error ? error.message : 'error'}`);
    const quotaSnapshot = quotaFor(status === 'rate_limited');
    const continuation = status === 'rate_limited' || status === 'budget_capped'
      ? createContinuationCheckpoint({
          reason:
            status === 'rate_limited'
              ? classifyRateLimitReason(
                  error instanceof Error ? error.message : undefined,
                  error instanceof SourceRateLimitedError ? error.kind : undefined,
                )
              : 'ariq_session_budget',
          ...(error instanceof SourceRateLimitedError && error.resetAt ? { retryAfter: error.resetAt.toISOString() } : {}),
          sessionId: input.sessionId,
          depth: budget.depth,
          ...(resolvedSha ? { completed: { repo, pinnedCommitSha: resolvedSha } } : {}),
          remaining: { tool: 'ariq_read_file', repo, path: repoPath, ref: resolvedSha ?? requestedRef, ...rangeArgs },
        })
      : undefined;
    return {
      status,
      repo,
      path: repoPath,
      pinnedCommitSha: null,
      permalink: null,
      evidenceType: 'unknown',
      content: null,
      ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
      ...(continuation ? { continuation } : {}),
      gaps: scope.gaps,
      callExceededReasons: scope.exceededReasons,
      budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
    };
  } finally {
    clearTimeout(timer);
  }
}
