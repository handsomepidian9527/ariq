/**
 * In-memory research budget tracker (zero disk writes).
 * Never throws on budget exhaustion; instead records gaps so callers receive partial results.
 * - `requestsMade` tracks actual outbound HTTP requests (1:1 with `fetch()` when wired via `onHttpRequest`).
 * - `toolCalls` tracks MCP tool invocations separately so reports never conflate the two.
 * - `activeResearchMs` (aliased as `elapsedMs`) counts ONLY active tool execution time —
 *   idle time spent waiting for the user to reply between turns does NOT burn the research time budget.
 * - `sessionAgeMs` tracks total wall-clock age since session creation for diagnostics.
 */

import type { BudgetLimits, ResearchDepth } from './depth.ts';

export interface BudgetUsage {
  toolCalls: number;
  candidatesReturned: number;
  deepInspects: number;
  filesRead: number;
  bytesRead: number;
  requestsMade: number;
  elapsedMs: number;
  activeResearchMs: number;
  sessionAgeMs: number;
}

export interface BudgetSnapshot {
  depth: ResearchDepth;
  used: BudgetUsage;
  limits: BudgetLimits;
  exceededReasons: string[];
  gaps: string[];
}

export interface CallBudgetSnapshot {
  depth: ResearchDepth;
  used: BudgetUsage;
  limits?: BudgetLimits;
  exceededReasons: string[];
  sessionGapCount: number;
  priorGapCount: number;
  sessionGaps?: string[];
  /** Kept optional for backward compatibility with legacy BudgetSnapshot callers. */
  gaps?: string[];
}

/**
 * Concurrency-safe per-call diagnostic scope.
 * Records every gap/limit emitted by THIS call (even if the identical message already
 * occurred earlier in the session) while mirroring deduplicated copies to the session tracker
 * for historical auditability.
 */
export class CallScope {
  private readonly gapSet = new Set<string>();
  private readonly gapList: string[] = [];
  private readonly exceededSet = new Set<string>();

  constructor(private readonly tracker: BudgetTracker) {}

  addGap(message: string): void {
    if (!this.gapSet.has(message)) {
      this.gapSet.add(message);
      this.gapList.push(message);
    }
    this.tracker.addGap(message);
  }

  recordLimit(reason: string, gap: string): void {
    this.exceededSet.add(reason);
    this.addGap(gap);
    this.tracker.recordLimit(reason, gap);
  }

  get gaps(): string[] {
    return [...this.gapList];
  }

  get exceededReasons(): string[] {
    return Array.from(this.exceededSet);
  }
}

export class BudgetTracker {
  private readonly createdAtMs: number;
  private activeMs = 0;
  private activeSpanCount = 0;
  private activeSpanStartedAtMs: number | null = null;
  private toolCalls = 0;
  private candidatesReturned = 0;
  private deepInspects = 0;
  private filesRead = 0;
  private bytesRead = 0;
  private requestsMade = 0;
  private readonly exceededSet = new Set<string>();
  private readonly gapList: string[] = [];
  private readonly emittedHints = new Set<string>();
  private lastReportedLimitsKey: string | null = null;

  constructor(
    public depth: ResearchDepth,
    public limits: BudgetLimits,
    private readonly nowFn: () => number = () => Date.now(),
  ) {
    this.createdAtMs = nowFn();
  }

  /**
   * Updates depth & limit ceiling WITHOUT resetting any accumulated usage counters.
   */
  updateLimits(depth: ResearchDepth, limits: BudgetLimits): void {
    this.depth = depth;
    this.limits = { ...limits };
  }

  consumeToolCall(): void {
    this.toolCalls += 1;
  }

  /**
   * Marks the start of active research execution (nested spans are reference-counted).
   */
  beginActiveSpan(): void {
    if (this.activeSpanCount === 0) {
      this.activeSpanStartedAtMs = this.nowFn();
    }
    this.activeSpanCount += 1;
  }

  /**
   * Marks the end of active research execution and folds elapsed active time into `activeMs`.
   */
  endActiveSpan(): void {
    if (this.activeSpanCount === 0) {
      return;
    }
    this.activeSpanCount -= 1;
    if (this.activeSpanCount === 0 && this.activeSpanStartedAtMs !== null) {
      const delta = Math.max(0, this.nowFn() - this.activeSpanStartedAtMs);
      this.activeMs += delta;
      this.activeSpanStartedAtMs = null;
    }
  }

  /**
   * Executes an async operation while counting ONLY its active duration toward `maxDurationMs`.
   */
  async withActiveSpan<T>(fn: () => Promise<T>): Promise<T> {
    this.beginActiveSpan();
    try {
      return await fn();
    } finally {
      this.endActiveSpan();
    }
  }

  activeDurationMs(): number {
    if (this.activeSpanCount > 0 && this.activeSpanStartedAtMs !== null) {
      return this.activeMs + Math.max(0, this.nowFn() - this.activeSpanStartedAtMs);
    }
    return this.activeMs;
  }

  sessionAgeMs(): number {
    return Math.max(0, this.nowFn() - this.createdAtMs);
  }

  /**
   * Returns active research execution time (excludes idle wait time between turns).
   */
  elapsedMs(): number {
    return this.activeDurationMs();
  }

  remainingDurationMs(): number {
    return Math.max(0, this.limits.maxDurationMs - this.activeDurationMs());
  }

  remainingBytes(): number {
    return Math.max(0, this.limits.maxBytesRead - this.bytesRead);
  }

  remainingRequests(): number {
    return Math.max(0, this.limits.maxRequests - this.requestsMade);
  }

  beginCall(): CallScope {
    return new CallScope(this);
  }

  shouldEmitHint(key: string): boolean {
    if (this.emittedHints.has(key)) {
      return false;
    }
    this.emittedHints.add(key);
    return true;
  }

  shouldIncludeLimits(): boolean {
    const key = `${this.depth}:${JSON.stringify(this.limits)}`;
    if (this.lastReportedLimitsKey === key) {
      return false;
    }
    this.lastReportedLimitsKey = key;
    return true;
  }

  getSessionGaps(): string[] {
    return [...this.gapList];
  }

  isTimeExceeded(scope?: CallScope): boolean {
    if (this.activeDurationMs() >= this.limits.maxDurationMs) {
      const gap = `Active research time budget reached (${this.limits.maxDurationMs}ms; ARIQ session budget cap, not a GitHub API rate limit).`;
      if (scope) scope.recordLimit('maxDurationMs', gap);
      else this.recordLimit('maxDurationMs', gap);
      return true;
    }
    return false;
  }

  canMakeRequest(count = 1, scope?: CallScope): boolean {
    if (this.isTimeExceeded(scope)) return false;
    if (this.requestsMade + count > this.limits.maxRequests) {
      const gap = `Request budget reached (${this.requestsMade}/${this.limits.maxRequests}; ARIQ session budget cap, not a GitHub API rate limit).`;
      if (scope) scope.recordLimit('maxRequests', gap);
      else this.recordLimit('maxRequests', gap);
      return false;
    }
    return true;
  }

  consumeRequest(count = 1): void {
    this.requestsMade += count;
  }

  canDeepInspect(scope?: CallScope): boolean {
    if (this.isTimeExceeded(scope)) return false;
    if (this.deepInspects >= this.limits.maxDeepInspects) {
      const gap = `Deep inspection budget reached (${this.deepInspects}/${this.limits.maxDeepInspects}) for depth="${this.depth}".`;
      if (scope) scope.recordLimit('maxDeepInspects', gap);
      else this.recordLimit('maxDeepInspects', gap);
      return false;
    }
    return true;
  }

  consumeDeepInspect(): void {
    this.deepInspects += 1;
  }

  canReadFile(scope?: CallScope): boolean {
    if (this.isTimeExceeded(scope)) return false;
    if (this.filesRead >= this.limits.maxFilesRead) {
      const gap = `File read budget reached (${this.filesRead}/${this.limits.maxFilesRead}) for depth="${this.depth}".`;
      if (scope) scope.recordLimit('maxFilesRead', gap);
      else this.recordLimit('maxFilesRead', gap);
      return false;
    }
    if (this.bytesRead >= this.limits.maxBytesRead) {
      const gap = `Byte read budget reached (${this.bytesRead}/${this.limits.maxBytesRead}) for depth="${this.depth}".`;
      if (scope) scope.recordLimit('maxBytesRead', gap);
      else this.recordLimit('maxBytesRead', gap);
      return false;
    }
    return true;
  }

  consumeFileRead(bytes: number): void {
    this.filesRead += 1;
    this.bytesRead += Math.max(0, bytes);
  }

  recordCandidates(count: number): void {
    this.candidatesReturned = Math.max(this.candidatesReturned, count);
  }

  addGap(message: string): void {
    if (!this.gapList.includes(message)) {
      this.gapList.push(message);
    }
  }

  recordLimit(reason: string, gap: string): void {
    this.exceededSet.add(reason);
    this.addGap(gap);
  }

  snapshotForCall(scope: CallScope, opts?: { includeSessionGaps?: boolean }): CallBudgetSnapshot {
    const active = this.activeDurationMs();
    const callGapSet = new Set(scope.gaps);
    const priorGapCount = this.gapList.filter((g) => !callGapSet.has(g)).length;
    const includeLimits = this.shouldIncludeLimits();
    return {
      depth: this.depth,
      used: {
        toolCalls: this.toolCalls,
        candidatesReturned: this.candidatesReturned,
        deepInspects: this.deepInspects,
        filesRead: this.filesRead,
        bytesRead: this.bytesRead,
        requestsMade: this.requestsMade,
        elapsedMs: active,
        activeResearchMs: active,
        sessionAgeMs: this.sessionAgeMs(),
      },
      ...(includeLimits ? { limits: { ...this.limits } } : {}),
      exceededReasons: Array.from(this.exceededSet),
      sessionGapCount: this.gapList.length,
      priorGapCount,
      ...(opts?.includeSessionGaps && this.gapList.length > 0 ? { sessionGaps: [...this.gapList] } : {}),
    };
  }

  snapshot(): BudgetSnapshot {
    const active = this.activeDurationMs();
    return {
      depth: this.depth,
      used: {
        toolCalls: this.toolCalls,
        candidatesReturned: this.candidatesReturned,
        deepInspects: this.deepInspects,
        filesRead: this.filesRead,
        bytesRead: this.bytesRead,
        requestsMade: this.requestsMade,
        elapsedMs: active,
        activeResearchMs: active,
        sessionAgeMs: this.sessionAgeMs(),
      },
      limits: { ...this.limits },
      exceededReasons: Array.from(this.exceededSet),
      gaps: [...this.gapList],
    };
  }
}
