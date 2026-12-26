/**
 * Candidate repository representation and multi-query round-robin deduplication/ranking.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT).
 * Star count alone is never a reason to exclude or demote a repository.
 */

import type { RepoName } from './repo-name.ts';

export interface Candidate {
  name: RepoName;
  url: string;
  description: string | null;
  stars: number;
  pushedAt: string;
  license: string | null;
  topics: string[];
  archived: boolean;
  language: string | null;
  defaultBranch?: string;
  openIssuesAndPrs?: number;
  createdAt?: string;
  /** GitHub's own estimate. 0 usually means empty, but can also be a tiny or just-created repository. */
  sizeKb?: number;
  fork?: boolean;
  isTemplate?: boolean;
}

/** Why a candidate sorts below the others. Each is a metadata clue to check, not a verdict. */
export type DemotionReason =
  | 'empty_shell' // 0 stars, no description, no topics
  | 'zero_size' // GitHub reports 0 KB
  | 'archived_fork' // a fork that is also archived
  | 'undescribed_template'; // marked as a template, with no description

export interface RankedCandidate extends Candidate {
  matchedQueries: string[];
  matchCount: number;
  emptyShell?: boolean;
  demotedFor?: DemotionReason[];
  /** Never pushed again more than a day after creation. Shown only; it does not affect order. */
  singleDayHistory?: boolean;
}

export type DiversifyBy = 'owner' | 'language';

export interface MergeStats {
  totalUniqueFound: number;
  returnedCount: number;
  droppedCount: number;
  emptyShellsDemoted: number;
  demotedCount: number;
  /** Demoted candidates that the cap left out of `candidates`, so they can still be opened by name.
   *  At most `MAX_DEMOTED_LISTED`; `demotedCount` counts all of them, including those in `candidates`. */
  demotedNotReturned?: Array<{ name: RepoName; reasons: DemotionReason[] }>;
  /** Compared with the default shortlist at the same cap. */
  diversification?: {
    by: DiversifyBy;
    /** Extra hits for the same repository, across all batches, merged before ranking. */
    duplicateHitsMerged: number;
    /** Repeated owners or languages moved later but still returned. */
    deferred: RepoName[];
    /** Repeated owners or languages pushed out of the shortlist by the cap. */
    displaced: RepoName[];
  };
  queriesWithResults: number;
  queriesRepresented: number;
}

export interface MergeResultWithStats {
  candidates: RankedCandidate[];
  stats: MergeStats;
}

const DESCRIPTION_MAX_LEN = 240;
export const MAX_DEMOTED_LISTED = 8;

export function isEmptyShellCandidate(candidate: Candidate): boolean {
  const hasDescription = typeof candidate.description === 'string' && candidate.description.trim().length > 0;
  return candidate.stars === 0 && !hasDescription && candidate.topics.length === 0;
}

export function demotionReasons(candidate: Candidate): DemotionReason[] {
  const reasons: DemotionReason[] = [];
  if (isEmptyShellCandidate(candidate)) reasons.push('empty_shell');
  if (candidate.sizeKb === 0) reasons.push('zero_size');
  if (candidate.fork && candidate.archived) reasons.push('archived_fork');
  if (candidate.isTemplate && !candidate.description?.trim()) reasons.push('undescribed_template');
  return reasons;
}

export function hasSingleDayHistory(candidate: Candidate): boolean {
  // Unknown or unparsable dates give NaN, which compares false. A fork can carry a push date from before it
  // was created, which says nothing about its own history.
  const elapsed = Date.parse(candidate.pushedAt) - Date.parse(candidate.createdAt ?? '');
  return elapsed >= 0 && elapsed <= 24 * 60 * 60 * 1000;
}

export function shortenDescription(candidate: Candidate): Candidate {
  if (candidate.description === null || candidate.description.length <= DESCRIPTION_MAX_LEN) {
    return candidate;
  }
  return {
    ...candidate,
    description: `${candidate.description.slice(0, DESCRIPTION_MAX_LEN).trimEnd()}…`,
  };
}

interface Entry {
  candidate: Candidate;
  matchedQueries: string[];
  bestRankInBatch: number;
  firstBatchIndex: number;
  demotedFor: DemotionReason[];
}

/** Stable first-of-each pass over known values. Keep demoted and unknown slots fixed. */
function diversify(entries: Entry[], by: DiversifyBy, cap: number, duplicateHitsMerged: number) {
  const seen = new Set<string>();
  const slots: number[] = [];
  const first: number[] = [];
  const repeats: number[] = [];
  entries.forEach((entry, index) => {
    if (entry.demotedFor.length) return;
    const { name, language } = entry.candidate;
    const value = by === 'owner' ? name.split('/')[0] : language;
    const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!key) return;
    slots.push(index);
    (seen.has(key) ? repeats : first).push(index);
    seen.add(key);
  });

  const ranked = [...entries];
  const deferred: RepoName[] = [];
  const displaced: RepoName[] = [];
  first.concat(repeats).forEach((oldRank, index) => {
    const newRank = slots[index]!;
    const entry = entries[oldRank]!;
    ranked[newRank] = entry;
    // Compare only with the original top K. This also bounds both lists together by K.
    if (oldRank < cap && newRank > oldRank) {
      (newRank >= cap ? displaced : deferred).push(entry.candidate.name);
    }
  });
  return { ranked, diversification: { by, duplicateHitsMerged, deferred, displaced } };
}

/**
 * Merges candidates from multiple queries with fair round-robin ordering:
 * 1. Candidates without a `DemotionReason` before those with one.
 * 2. Multi-query consensus (more distinct matched queries) first.
 * 3. Round-robin rank (`bestRankInBatch` ascending) so every query contributes its top hits
 *    before the first query consumes all remaining slots.
 * 4. Deterministic batch order tie-breaker.
 * 5. Optional first-of-each diversification before the candidate cap.
 */
export function mergeResultsWithStats(
  batches: Array<{ query: string; candidates: Candidate[] }>,
  limit: number,
  diversifyBy?: DiversifyBy,
): MergeResultWithStats {
  const byName = new Map<RepoName, Entry>();
  const queriesWithResults = new Set<string>();
  let duplicateHitsMerged = 0;

  batches.forEach((batch, batchIndex) => {
    if (batch.candidates.length > 0) {
      queriesWithResults.add(batch.query);
    }
    batch.candidates.forEach((candidate, rankInBatch) => {
      const key = candidate.name.toLowerCase();
      const existing = byName.get(key);
      if (existing) {
        duplicateHitsMerged += 1;
        if (!existing.matchedQueries.includes(batch.query)) {
          existing.matchedQueries.push(batch.query);
        }
        if (rankInBatch < existing.bestRankInBatch) {
          existing.bestRankInBatch = rankInBatch;
        }
      } else {
        const shortened = shortenDescription(candidate);
        byName.set(key, {
          candidate: shortened,
          matchedQueries: [batch.query],
          bestRankInBatch: rankInBatch,
          firstBatchIndex: batchIndex,
          demotedFor: demotionReasons(candidate), // before shortening, which turns a long blank description into "…"
        });
      }
    });
  });

  const sorted = Array.from(byName.values()).sort((a, b) => {
    const aDemoted = a.demotedFor.length > 0;
    if (aDemoted !== b.demotedFor.length > 0) {
      return aDemoted ? 1 : -1;
    }
    if (b.matchedQueries.length !== a.matchedQueries.length) {
      return b.matchedQueries.length - a.matchedQueries.length;
    }
    if (a.bestRankInBatch !== b.bestRankInBatch) {
      return a.bestRankInBatch - b.bestRankInBatch;
    }
    return a.firstBatchIndex - b.firstBatchIndex;
  });

  const cap = Math.max(0, Math.floor(limit));
  const diversified = diversifyBy ? diversify(sorted, diversifyBy, cap, duplicateHitsMerged) : undefined;
  const ranked = diversified?.ranked ?? sorted;
  const selected = ranked.slice(0, cap);
  const representedQueries = new Set<string>();
  for (const entry of selected) {
    for (const q of entry.matchedQueries) {
      representedQueries.add(q);
    }
  }

  const emptyShellsDemoted = sorted.filter((e) => e.demotedFor.includes('empty_shell')).length;
  const demotedNotReturned = ranked
    .slice(cap)
    .filter((e) => e.demotedFor.length > 0)
    .slice(0, MAX_DEMOTED_LISTED)
    .map((e) => ({ name: e.candidate.name, reasons: e.demotedFor }));
  const candidates: RankedCandidate[] = selected.map(({ candidate, matchedQueries, demotedFor }) => {
    const { createdAt: _createdAt, sizeKb: _sizeKb, ...shown } = candidate; // inputs to the clues below; omitted to keep responses small
    return {
      ...shown,
      matchedQueries,
      matchCount: matchedQueries.length,
      ...(demotedFor.includes('empty_shell') ? { emptyShell: true } : {}),
      ...(demotedFor.length ? { demotedFor } : {}),
      ...(hasSingleDayHistory(candidate) ? { singleDayHistory: true } : {}),
    };
  });

  return {
    candidates,
    stats: {
      totalUniqueFound: sorted.length,
      returnedCount: candidates.length,
      droppedCount: Math.max(0, sorted.length - candidates.length),
      emptyShellsDemoted,
      demotedCount: sorted.filter((e) => e.demotedFor.length > 0).length,
      ...(demotedNotReturned.length ? { demotedNotReturned } : {}),
      ...(diversified ? { diversification: diversified.diversification } : {}),
      queriesWithResults: queriesWithResults.size,
      queriesRepresented: representedQueries.size,
    },
  };
}

/**
 * Convenience wrapper returning only the merged candidates.
 */
export function mergeResults(
  batches: Array<{ query: string; candidates: Candidate[] }>,
  limit: number,
): RankedCandidate[] {
  return mergeResultsWithStats(batches, limit).candidates;
}
