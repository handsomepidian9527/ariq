/**
 * Progressive-disclosure repository inspector pinned to a concrete commit SHA.
 * - Defaults to `readmeMode: "none"` to save context tokens (returns `readmePath` so caller reads selectively).
 * - Automatically reads up to 2KB of LICENSE when SPDX metadata is `missing` or `NOASSERTION`/`unknown`.
 * - Executes activity, tree, CI, and optional README fetches concurrently with exact HTTP metering.
 */

import { shortenDescription, type Candidate } from '../domain/candidate.ts';
import type { BudgetTracker, CallBudgetSnapshot, CallScope } from '../domain/budget.ts';
import {
  classifyRateLimitReason,
  createContinuationCheckpoint,
  mergeRateLimitInterruptions,
  type ContinuationCheckpoint,
  type InspectSubtaskName,
  type RateLimitEvent,
} from '../domain/continuation.ts';
import { buildPermalink, type EvidenceType, type SourceStatus } from '../domain/evidence.ts';
import { assessHealth, type ActivityFacts, type HealthSignals } from '../domain/health.ts';
import { parseRepoName, sanitizeGitRef } from '../domain/repo-name.ts';
import { wrapUntrustedContent, type InjectionSignal } from '../domain/untrusted.ts';
import { RequestBudgetError, runMetered } from './metered.ts';
import { emitDeepQuotaPreflight } from './quota-preflight.ts';
import {
  SourceRateLimitedError,
  type CiRunSummary,
  type GitHubQuotaSnapshot,
  type RepositorySource,
  type TreeEntry,
} from './ports/repository-source.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVITY_WINDOW_DAYS = 90;
const README_EXCERPT_BYTES = 3 * 1024;
const README_FULL_BYTES = 16 * 1024;
const LICENSE_AUTO_READ_BYTES = 2 * 1024;

export type ReadmeMode = 'none' | 'excerpt' | 'full';
export type ReadmeStatus = 'omitted' | 'included' | 'missing' | 'budget_capped' | 'rate_limited' | 'failed';

export interface InspectRepoResult {
  status: SourceStatus;
  repo: string;
  pinnedCommitSha: string | null;
  refRequested: string;
  evidenceType: EvidenceType;
  candidate: Candidate | null;
  health: HealthSignals | null;
  activity: ActivityFacts | null;
  topLevelTree: TreeEntry[];
  topLevelTreeStatus: SourceStatus;
  licenseMetadataScope: 'live_repository' | null;
  readmePath: string | null;
  readmeStatus?: ReadmeStatus;
  licensePath: string | null;
  licenseExcerpt: {
    path: string;
    permalink: string;
    evidenceType: 'license_file';
    truncated: boolean;
    hasSuspiciousInstructions: boolean;
    content: string;
  } | null;
  readme: {
    path: string;
    truncated: boolean;
    hasSuspiciousInstructions: boolean;
    injectionSignals: InjectionSignal[];
    content: string;
    evidenceType: 'doc_claim';
  } | null;
  ciRuns: {
    status: SourceStatus;
    scopeNote: string;
    runs: CiRunSummary[];
  };
  progressiveDisclosureHint?: string;
  githubQuota?: GitHubQuotaSnapshot;
  continuation?: ContinuationCheckpoint;
  gaps: string[];
  budget: CallBudgetSnapshot;
}

export async function inspectRepo(
  deps: { source: RepositorySource; budget: BudgetTracker; now?: () => Date },
  input: {
    repo: string;
    ref?: string;
    includeCi?: boolean;
    readmeMode?: ReadmeMode;
    includeReadme?: boolean;
    sessionId?: string;
  },
): Promise<InspectRepoResult> {
  return deps.budget.withActiveSpan(() => runInspectRepo(deps, input));
}

async function runInspectRepo(
  deps: { source: RepositorySource; budget: BudgetTracker; now?: () => Date },
  input: {
    repo: string;
    ref?: string;
    includeCi?: boolean;
    readmeMode?: ReadmeMode;
    includeReadme?: boolean;
    sessionId?: string;
  },
): Promise<InspectRepoResult> {
  const { source, budget } = deps;
  const scope = budget.beginCall();
  budget.consumeToolCall();
  const now = (deps.now ?? (() => new Date()))();
  const repo = parseRepoName(input.repo);
  const requestedRef = input.ref ? sanitizeGitRef(input.ref) : 'HEAD';
  const readmeMode: ReadmeMode = input.readmeMode ?? (input.includeReadme ? 'excerpt' : 'none');
  const inspectOpts = {
    ...(readmeMode !== 'none' ? { readmeMode } : {}),
    ...(input.includeCi !== undefined ? { includeCi: input.includeCi } : {}),
  };

  if (budget.depth === 'quick') {
    scope.addGap(
      'Deep inspection skipped because depth="quick" allows 0 deep inspections. Pass depth="standard" or depth="deep".',
    );
    const continuation = createContinuationCheckpoint({
      reason: 'ariq_session_budget',
      sessionId: input.sessionId,
      depth: budget.depth,
      remaining: { tool: 'ariq_inspect_repo', repo, ref: requestedRef, ...inspectOpts },
    });
    return emptyResult(repo, requestedRef, 'budget_capped', budget, scope, { continuation });
  }

  if (!budget.canDeepInspect(scope) || !budget.canMakeRequest(1, scope)) {
    const continuation = createContinuationCheckpoint({
      reason: 'ariq_session_budget',
      sessionId: input.sessionId,
      depth: budget.depth,
      remaining: { tool: 'ariq_inspect_repo', repo, ref: requestedRef, ...inspectOpts },
    });
    return emptyResult(repo, requestedRef, 'budget_capped', budget, scope, { continuation });
  }

  const preflight = emitDeepQuotaPreflight(source, budget, scope, 'repo');
  budget.consumeDeepInspect();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, budget.remainingDurationMs()));
  let anyRateLimited = false;
  const pendingSubtasks: InspectSubtaskName[] = [];
  const subRateLimits: RateLimitEvent[] = [];
  const recordSubInterruption = (task: InspectSubtaskName, err?: unknown) => {
    if (!pendingSubtasks.includes(task)) pendingSubtasks.push(task);
    if (err instanceof SourceRateLimitedError) {
      anyRateLimited = true;
      subRateLimits.push({
        reason: classifyRateLimitReason(err.message, err.kind),
        ...(err.resetAt ? { resetAt: err.resetAt.toISOString() } : {}),
      });
    }
  };

  try {
    const candidate = shortenDescription(
      await runMetered(budget, scope, controller.signal, (opts) => source.repository(repo, opts)),
    );
    const effectiveRef = requestedRef === 'HEAD' ? candidate.defaultBranch ?? 'HEAD' : requestedRef;

    let pinnedSha: string | null = /^[0-9a-f]{40}$/i.test(effectiveRef) ? effectiveRef : null;
    if (!pinnedSha) {
      if (budget.canMakeRequest(1, scope)) {
        try {
          pinnedSha = await runMetered(budget, scope, controller.signal, (opts) =>
            source.resolveCommitSha(repo, effectiveRef, opts),
          );
        } catch (err) {
          if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
            recordSubInterruption('resolveCommitSha', err);
          }
          scope.addGap(`Could not resolve pinned commit SHA for ${repo}@${effectiveRef}: ${safeMsg(err)}`);
        }
      } else {
        recordSubInterruption('resolveCommitSha');
      }
    }

    // No successfully resolved immutable ref means metadata only. Never create a
    // purported license/source receipt from a moving branch as a fallback.
    const refForRead = pinnedSha;
    if (!refForRead) scope.addGap('Skipped tree, README, license and CI: no immutable commit was resolved.');

    let activity: ActivityFacts = {
      commitsLast90Days: null,
      latestRelease: null,
      openIssuesAndPrs: candidate.openIssuesAndPrs ?? null,
    };
    let topLevelTree: TreeEntry[] = [];
    let topLevelTreeStatus: SourceStatus = refForRead ? 'budget_capped' : 'failed';
    let readmeBlock: InspectRepoResult['readme'] = null;
    let readmeStatus: ReadmeStatus = readmeMode === 'none' ? 'omitted' : refForRead ? 'missing' : 'failed';
    let ciRuns: InspectRepoResult['ciRuns'] = {
      status: 'not_configured',
      scopeNote: 'CI lookup skipped (set includeCi=true to fetch GitHub Actions runs for the pinned commit).',
      runs: [],
    };

    if (!pinnedSha && input.includeCi !== false) {
      ciRuns = { status: 'failed', scopeNote: 'CI was not queried: immutable commit unavailable.', runs: [] };
    }
    const tasks: Array<Promise<void>> = [];

    if (budget.canMakeRequest(1, scope)) {
      const since = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * DAY_MS);
      tasks.push(
        runMetered(budget, scope, controller.signal, (opts) =>
          source.activity(repo, since, candidate.openIssuesAndPrs ?? null, opts),
        )
          .then((res) => {
            activity = res;
          })
          .catch((err) => {
            if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
              recordSubInterruption('activity', err);
            }
            if (err instanceof SourceRateLimitedError) {
              anyRateLimited = true;
              scope.addGap(`Activity lookup rate limited for ${repo}.`);
            } else {
              scope.addGap(`Activity lookup unavailable for ${repo}: ${safeMsg(err)}`);
            }
          }),
      );
    } else {
      recordSubInterruption('activity');
    }

    if (refForRead) {
      if (budget.canMakeRequest(1, scope)) {
        tasks.push(
          runMetered(budget, scope, controller.signal, (opts) => source.tree(repo, refForRead, false, opts))
            .then((treeRes) => {
              topLevelTree = treeRes.entries.slice(0, 100);
              topLevelTreeStatus = topLevelTree.length ? 'ok' : treeRes.truncated ? 'failed' : 'empty';
              if (treeRes.truncated || treeRes.entries.length > 100) {
                scope.addGap(`Top-level tree listing truncated for ${repo}@${refForRead}.`);
              }
            })
            .catch((err) => {
              if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
                recordSubInterruption('topLevelTree', err);
              }
              topLevelTreeStatus =
                err instanceof SourceRateLimitedError
                  ? 'rate_limited'
                  : err instanceof RequestBudgetError || controller.signal.aborted
                    ? 'budget_capped'
                    : 'failed';
              scope.addGap(`Top-level tree unavailable for ${repo}: ${safeMsg(err)}`);
            }),
        );
      } else {
        recordSubInterruption('topLevelTree');
      }
    }

    if (refForRead && readmeMode !== 'none') {
      if (!budget.canMakeRequest(1, scope) || !budget.canReadFile(scope)) {
        readmeStatus = 'budget_capped';
        recordSubInterruption('readme');
        scope.addGap(`README skipped for ${repo} because session request, duration, file, or byte budget was reached.`);
      } else {
        const targetBytes = readmeMode === 'full' ? README_FULL_BYTES : README_EXCERPT_BYTES;
        const maxBytes = Math.min(targetBytes, budget.remainingBytes(), budget.limits.maxFileBytes || targetBytes);
        if (maxBytes < 256) {
          readmeStatus = 'budget_capped';
          recordSubInterruption('readme');
          scope.addGap(`README skipped for ${repo} because remaining byte budget is below minimum text slice (256 bytes).`);
        } else {
          tasks.push(
            runMetered(budget, scope, controller.signal, (opts) => source.readme(repo, refForRead, maxBytes, opts))
              .then((readme) => {
                if (!readme) {
                  readmeStatus = 'missing';
                  scope.addGap(`No readable public text README was returned for ${repo}@${refForRead} (missing, binary, or unavailable).`);
                  return;
                }
                readmeStatus = 'included';
                budget.consumeFileRead(Buffer.byteLength(readme.text, 'utf8'));
                const wrapped = wrapUntrustedContent(readme.text, `${repo}@${refForRead}:${readme.path}`);
                if (wrapped.hasSuspiciousInstructions) {
                  scope.addGap(
                    `Suspicious prompt-injection pattern(s) detected in ${repo} README (${wrapped.injectionSignals.map((s) => s.category).join(', ')}). Content treated strictly as untrusted data.`,
                  );
                }
                readmeBlock = {
                  path: readme.path,
                  truncated: readme.truncated,
                  hasSuspiciousInstructions: wrapped.hasSuspiciousInstructions,
                  injectionSignals: wrapped.injectionSignals,
                  content: wrapped.text,
                  evidenceType: 'doc_claim',
                };
              })
              .catch((err) => {
                if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
                  recordSubInterruption('readme', err);
                }
                readmeStatus =
                  err instanceof SourceRateLimitedError
                    ? 'rate_limited'
                    : err instanceof RequestBudgetError || controller.signal.aborted
                      ? 'budget_capped'
                      : 'failed';
                scope.addGap(`README unavailable for ${repo}: ${safeMsg(err)}`);
              }),
          );
        }
      }
    }

    if (input.includeCi !== false && pinnedSha) {
      if (budget.canMakeRequest(1, scope)) {
        tasks.push(
          runMetered(budget, scope, controller.signal, (opts) => source.ciRuns(repo, pinnedSha!, opts))
            .then((runs) => {
              ciRuns = {
                status: runs.length === 0 ? 'empty' : 'ok',
                scopeNote: `external_ci results scoped to headSha=${pinnedSha}. Check each workflow name and conclusion; do not generalize to untested platforms.`,
                runs,
              };
            })
            .catch((err) => {
              if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
                recordSubInterruption('ciRuns', err);
              }
              ciRuns = {
                status:
                  err instanceof SourceRateLimitedError
                    ? 'rate_limited'
                    : err instanceof RequestBudgetError || controller.signal.aborted
                      ? 'budget_capped'
                      : 'failed',
                scopeNote: `CI run lookup unavailable: ${safeMsg(err)}`,
                runs: [],
              };
              scope.addGap(`GitHub Actions CI lookup unavailable for ${repo}@${pinnedSha}: ${safeMsg(err)}`);
            }),
        );
      } else {
        recordSubInterruption('ciRuns');
      }
    }

    await Promise.allSettled(tasks);

    const readmeEntry = topLevelTree.find((e) => e.type === 'blob' && /^readme(\.[a-z0-9]+)?$/i.test(e.path));
    const licenseEntry = topLevelTree.find((e) =>
      e.type === 'blob' && /^(license|licence|copying)(\.[a-z0-9]+)?$/i.test(e.path),
    );
    const readmePath = readmeBlock ? (readmeBlock as { path: string }).path : readmeEntry?.path ?? null;
    const licensePath = licenseEntry?.path ?? null;

    const health = assessHealth(candidate, activity, now);

    // Automatically read LICENSE excerpt (<=2KB) when API reports missing or NOASSERTION/unknown license.
    let licenseExcerpt: InspectRepoResult['licenseExcerpt'] = null;
    if (
      (health.licenseKind === 'missing' || health.licenseKind === 'unknown') &&
      refForRead && licensePath
    ) {
      if (budget.canMakeRequest(1, scope) && budget.canReadFile(scope)) {
        const maxLicenseBytes = Math.min(LICENSE_AUTO_READ_BYTES, budget.remainingBytes());
        if (maxLicenseBytes >= 256) {
          try {
            const licFile = await runMetered(budget, scope, controller.signal, (opts) =>
              source.file(repo, licensePath, refForRead, maxLicenseBytes, opts),
            );
            if (licFile.kind === 'text') {
              budget.consumeFileRead(Buffer.byteLength(licFile.text, 'utf8'));
              const wrappedLic = wrapUntrustedContent(licFile.text, `${repo}@${refForRead}:${licensePath}`);
              licenseExcerpt = {
                path: licensePath,
                permalink: buildPermalink(repo, refForRead, licensePath),
                evidenceType: 'license_file',
                truncated: licFile.truncated,
                hasSuspiciousInstructions: wrappedLic.hasSuspiciousInstructions,
                content: wrappedLic.text,
              };
            }
          } catch (err) {
            if (err instanceof SourceRateLimitedError || err instanceof RequestBudgetError || controller.signal.aborted) {
              recordSubInterruption('licenseExcerpt', err);
            }
            scope.addGap(`Auto-read of ${licensePath} failed for ${repo}: ${safeMsg(err)}`);
          }
        } else {
          recordSubInterruption('licenseExcerpt');
        }
      } else {
        recordSubInterruption('licenseExcerpt');
      }
    }

    if (health.licenseWarning) {
      const suffix = licenseExcerpt
        ? ` Auto-read ${licenseExcerpt.path} excerpt into licenseExcerpt.`
        : '';
      scope.addGap(`${repo}: ${health.licenseWarning}${suffix}`);
    }

    const emitHint = budget.shouldEmitHint(`inspectHint:${readmeStatus}`);
    const hintByStatus: Record<ReadmeStatus, string> = {
      included: 'README included per readmeMode. Next: use ariq_read_file with pinnedCommitSha and targeted line ranges.',
      omitted: `README omitted for progressive disclosure (readmeMode="none"). Use ariq_read_file on "${readmePath ?? 'README.md'}" (or specific source files) with ref="${refForRead}" only if needed.`,
      missing: 'No readable public text README was returned at this commit (missing, non-text, or unavailable). Check topLevelTree or use ariq_list_tree to locate documentation.',
      budget_capped: 'README was not fetched because the session request, duration, file, or byte budget was reached; see gaps.',
      rate_limited: 'README could not be fetched because GitHub rate limits were reached; see gaps.',
      failed: 'README could not be fetched; see gaps for details.',
    };
    const hint = !refForRead
      ? 'Retry resolving the requested ref before citing source or license content.'
      : emitHint
        ? hintByStatus[readmeStatus]
        : undefined;

    const quotaSnapshot = preflight.warned || anyRateLimited
      ? source.getQuotaSnapshot?.()
      : undefined;

    let continuation: ContinuationCheckpoint | undefined;
    if (pendingSubtasks.length > 0) {
      const mergedRateLimit = subRateLimits.length > 0 ? mergeRateLimitInterruptions(subRateLimits) : null;
      const reason = mergedRateLimit ? mergedRateLimit.reason : 'ariq_session_budget';
      let remaining: ContinuationCheckpoint['remaining'];
      if (pinnedSha && pendingSubtasks.length === 1 && pendingSubtasks[0] === 'topLevelTree') {
        remaining = { tool: 'ariq_list_tree', repo, ref: pinnedSha };
      } else if (pinnedSha && readmePath && pendingSubtasks.length === 1 && pendingSubtasks[0] === 'readme') {
        remaining = { tool: 'ariq_read_file', repo, path: readmePath, ref: pinnedSha };
      } else if (pinnedSha && licensePath && pendingSubtasks.length === 1 && pendingSubtasks[0] === 'licenseExcerpt') {
        remaining = { tool: 'ariq_read_file', repo, path: licensePath, ref: pinnedSha };
      } else {
        remaining = {
          tool: 'ariq_inspect_repo',
          repo,
          ref: pinnedSha ?? effectiveRef,
          ...(pendingSubtasks.includes('readme') && readmeMode !== 'none' ? { readmeMode } : {}),
          ...(pendingSubtasks.includes('ciRuns')
            ? { includeCi: true }
            : !pendingSubtasks.includes('ciRuns') && (input.includeCi === false || ciRuns.status === 'ok' || ciRuns.status === 'empty')
              ? { includeCi: false }
              : input.includeCi !== undefined
                ? { includeCi: input.includeCi }
                : {}),
          pendingSubtasks,
        };
      }
      continuation = createContinuationCheckpoint({
        reason,
        ...(mergedRateLimit?.retryAfter ? { retryAfter: mergedRateLimit.retryAfter } : {}),
        sessionId: input.sessionId,
        depth: budget.depth,
        completed: { repo, ...(pinnedSha ? { pinnedCommitSha: pinnedSha } : {}) },
        remaining,
      });
    }

    return {
      status: 'ok',
      repo,
      pinnedCommitSha: pinnedSha,
      refRequested: effectiveRef,
      evidenceType: 'api_metadata',
      candidate,
      health,
      activity,
      topLevelTree,
      topLevelTreeStatus,
      licenseMetadataScope: 'live_repository',
      readmePath,
      readmeStatus,
      licensePath,
      licenseExcerpt,
      readme: readmeBlock,
      ciRuns,
      ...(hint ? { progressiveDisclosureHint: hint } : {}),
      ...(quotaSnapshot ? { githubQuota: quotaSnapshot } : {}),
      ...(continuation ? { continuation } : {}),
      gaps: scope.gaps,
      budget: budget.snapshotForCall(scope),
    };
  } catch (error) {
    const status: SourceStatus = error instanceof RequestBudgetError ? 'budget_capped' : error instanceof SourceRateLimitedError ? 'rate_limited' : 'failed';
    scope.addGap(`Failed to inspect ${repo}: ${safeMsg(error)}`);
    const quotaSnapshot = preflight.warned || status === 'rate_limited' ? source.getQuotaSnapshot?.() : undefined;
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
          remaining: { tool: 'ariq_inspect_repo', repo, ref: requestedRef, ...inspectOpts },
        })
      : undefined;
    return emptyResult(repo, requestedRef, status, budget, scope, { githubQuota: quotaSnapshot, continuation });
  } finally {
    clearTimeout(timer);
  }
}

function emptyResult(
  repo: string,
  refRequested: string,
  status: SourceStatus,
  budget: BudgetTracker,
  scope: CallScope,
  extra: { githubQuota?: GitHubQuotaSnapshot; continuation?: ContinuationCheckpoint } = {},
): InspectRepoResult {
  return {
    status,
    repo,
    pinnedCommitSha: null,
    refRequested,
    evidenceType: 'unknown',
    candidate: null,
    health: null,
    activity: null,
    topLevelTree: [],
    topLevelTreeStatus: status,
    licenseMetadataScope: null,
    readmePath: null,
    licensePath: null,
    licenseExcerpt: null,
    readme: null,
    ciRuns: {
      status: 'not_configured',
      scopeNote: 'Not fetched because repository inspection did not complete.',
      runs: [],
    },
    progressiveDisclosureHint: 'Inspection did not complete; check gaps and retry with higher budget if needed.',
    ...(extra.githubQuota ? { githubQuota: extra.githubQuota } : {}),
    ...(extra.continuation ? { continuation: extra.continuation } : {}),
    gaps: scope.gaps,
    budget: budget.snapshotForCall(scope, { includeSessionGaps: true }),
  };
}

function safeMsg(err: unknown): string {
  return err instanceof Error ? err.message : 'unexpected error';
}
