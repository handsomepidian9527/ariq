/**
 * Candidate repository representation and multi-query round-robin deduplication/ranking.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT).
 * Explicitly does NOT discard low-star repositories; only demotes empty shells
 * (0 stars, no description, no topics) below substantive candidates.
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
}

export interface RankedCandidate extends Candidate {
  matchedQueries: string[];
  matchCount: number;
  emptyShell?: boolean;
}

export interface MergeStats {
  totalUniqueFound: number;
  returnedCount: number;
  droppedCount: number;
  emptyShellsDemoted: number;
  queriesWithResults: number;
  queriesRepresented: number;
}

export interface MergeResultWithStats {
  candidates: RankedCandidate[];
  stats: MergeStats;
}

const DESCRIPTION_MAX_LEN = 240;

export function isEmptyShellCandidate(candidate: Candidate): boolean {
  const hasDescription = typeof candidate.description === 'string' && candidate.description.trim().length > 0;
  return candidate.stars === 0 && !hasDescription && candidate.topics.length === 0;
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

/**
 * Merges candidates from multiple queries with fair round-robin ordering:
 * 1. Non-empty-shell candidates before empty shells (0 stars, no desc, no topics).
 * 2. Multi-query consensus (more distinct matched queries) first.
 * 3. Round-robin rank (`bestRankInBatch` ascending) so every query contributes its top hits
 *    before the first query consumes all remaining slots.
 * 4. Deterministic batch order tie-breaker.
 */
export function mergeResultsWithStats(
  batches: Array<{ query: string; candidates: Candidate[] }>,
  limit: number,
): MergeResultWithStats {
  interface Entry {
    candidate: Candidate;
    matchedQueries: string[];
    bestRankInBatch: number;
    firstBatchIndex: number;
    emptyShell: boolean;
  }

  const byName = new Map<RepoName, Entry>();
  const queriesWithResults = new Set<string>();

  batches.forEach((batch, batchIndex) => {
    if (batch.candidates.length > 0) {
      queriesWithResults.add(batch.query);
    }
    batch.candidates.forEach((candidate, rankInBatch) => {
      const key = candidate.name.toLowerCase();
      const existing = byName.get(key);
      if (existing) {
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
          emptyShell: isEmptyShellCandidate(shortened),
        });
      }
    });
  });

  const sorted = Array.from(byName.values()).sort((a, b) => {
    if (a.emptyShell !== b.emptyShell) {
      return a.emptyShell ? 1 : -1;
    }
    if (b.matchedQueries.length !== a.matchedQueries.length) {
      return b.matchedQueries.length - a.matchedQueries.length;
    }
    if (a.bestRankInBatch !== b.bestRankInBatch) {
      return a.bestRankInBatch - b.bestRankInBatch;
    }
    return a.firstBatchIndex - b.firstBatchIndex;
  });

  const cap = Math.max(0, limit);
  const selected = sorted.slice(0, cap);
  const representedQueries = new Set<string>();
  for (const entry of selected) {
    for (const q of entry.matchedQueries) {
      representedQueries.add(q);
    }
  }

  const emptyShellsDemoted = sorted.filter((e) => e.emptyShell).length;
  const candidates: RankedCandidate[] = selected.map(({ candidate, matchedQueries, emptyShell }) => ({
    ...candidate,
    matchedQueries,
    matchCount: matchedQueries.length,
    ...(emptyShell ? { emptyShell: true } : {}),
  }));

  return {
    candidates,
    stats: {
      totalUniqueFound: sorted.length,
      returnedCount: candidates.length,
      droppedCount: Math.max(0, sorted.length - candidates.length),
      emptyShellsDemoted,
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
