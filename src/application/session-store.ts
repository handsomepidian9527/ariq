/**
 * Bounded in-memory session budget store.
 * Zero disk writes — sessions expire automatically via idle TTL (`lastTouchedMs`) and LRU-style eviction.
 * Preserves accumulated usage counters even when a caller supplies `depth` or `limitOverrides`.
 * Idle waiting between turns refreshes TTL only and does NOT count against active research time.
 */

import { BudgetTracker } from '../domain/budget.ts';
import { resolveBudgetLimits, resolveDepth, type BudgetLimits, type ResearchDepth } from '../domain/depth.ts';

interface SessionEntry {
  tracker: BudgetTracker;
  lastTouchedMs: number;
}

const MAX_SESSIONS = 64;
export const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;

export class SessionStore {
  private readonly sessions = new Map<string, SessionEntry>();

  constructor(
    private readonly nowFn: () => number = () => Date.now(),
    private readonly ttlMs: number = DEFAULT_SESSION_TTL_MS,
  ) {}

  getOrCreate(opts: {
    sessionId?: string;
    depth?: ResearchDepth;
    limitOverrides?: Partial<BudgetLimits>;
    env?: NodeJS.ProcessEnv;
  }): BudgetTracker {
    this.prune();

    const effectiveDepth = resolveDepth(opts.depth, opts.env);
    if (!opts.sessionId) {
      return new BudgetTracker(effectiveDepth, resolveBudgetLimits(effectiveDepth, opts.limitOverrides), this.nowFn);
    }

    const key = opts.sessionId.trim().slice(0, 100);
    const existing = this.sessions.get(key);
    if (existing) {
      existing.lastTouchedMs = this.nowFn();
      if (opts.depth !== undefined || opts.limitOverrides !== undefined) {
        existing.tracker.updateLimits(
          effectiveDepth,
          resolveBudgetLimits(effectiveDepth, opts.limitOverrides),
        );
      }
      return existing.tracker;
    }

    const tracker = new BudgetTracker(effectiveDepth, resolveBudgetLimits(effectiveDepth, opts.limitOverrides), this.nowFn);
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey !== undefined) {
        this.sessions.delete(oldestKey);
      }
    }
    this.sessions.set(key, { tracker, lastTouchedMs: this.nowFn() });
    return tracker;
  }

  touch(sessionId?: string): void {
    if (!sessionId) return;
    const key = sessionId.trim().slice(0, 100);
    const existing = this.sessions.get(key);
    if (existing) {
      existing.lastTouchedMs = this.nowFn();
    }
  }

  private prune(): void {
    const cutoff = this.nowFn() - this.ttlMs;
    for (const [key, entry] of this.sessions.entries()) {
      if (entry.lastTouchedMs < cutoff) {
        this.sessions.delete(key);
      }
    }
  }
}
