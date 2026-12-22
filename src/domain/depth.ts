/**
 * Shared depth settings and budget presets across all ARIQ entrypoints.
 * Single-call parameters override environment defaults.
 */

export type ResearchDepth = 'quick' | 'standard' | 'deep';

export interface BudgetLimits {
  maxCandidates: number;
  maxDeepInspects: number;
  maxFilesRead: number;
  maxBytesRead: number;
  maxRequests: number;
  maxDurationMs: number;
  maxFileBytes: number;
}

export const DEPTH_PRESETS: Readonly<Record<ResearchDepth, BudgetLimits>> = {
  quick: {
    maxCandidates: 8,
    maxDeepInspects: 0,
    maxFilesRead: 0,
    maxBytesRead: 0,
    maxRequests: 4,
    maxDurationMs: 15_000,
    maxFileBytes: 0,
  },
  standard: {
    maxCandidates: 15,
    maxDeepInspects: 5,
    maxFilesRead: 20,
    maxBytesRead: 256 * 1024,
    maxRequests: 40,
    maxDurationMs: 45_000,
    maxFileBytes: 64 * 1024,
  },
  deep: {
    maxCandidates: 25,
    maxDeepInspects: 8,
    maxFilesRead: 40,
    maxBytesRead: 512 * 1024,
    maxRequests: 80,
    maxDurationMs: 90_000,
    maxFileBytes: 96 * 1024,
  },
};

export function resolveDepth(
  override?: ResearchDepth,
  env: NodeJS.ProcessEnv = process.env,
): ResearchDepth {
  if (override) {
    return override;
  }
  const envValue = env['ARIQ_DEFAULT_DEPTH']?.trim().toLowerCase();
  if (envValue === 'quick' || envValue === 'standard' || envValue === 'deep') {
    return envValue;
  }
  return 'standard';
}

export function resolveBudgetLimits(
  depth: ResearchDepth,
  overrides?: Partial<BudgetLimits>,
): BudgetLimits {
  const base = DEPTH_PRESETS[depth];
  if (!overrides) {
    return { ...base };
  }
  return {
    maxCandidates: clampPositiveInt(overrides.maxCandidates, base.maxCandidates, 100),
    maxDeepInspects: clampNonNegativeInt(overrides.maxDeepInspects, base.maxDeepInspects, 25),
    maxFilesRead: clampNonNegativeInt(overrides.maxFilesRead, base.maxFilesRead, 100),
    maxBytesRead: clampNonNegativeInt(overrides.maxBytesRead, base.maxBytesRead, 2 * 1024 * 1024),
    maxRequests: clampPositiveInt(overrides.maxRequests, base.maxRequests, 200),
    maxDurationMs: clampPositiveInt(overrides.maxDurationMs, base.maxDurationMs, 180_000),
    maxFileBytes: clampNonNegativeInt(overrides.maxFileBytes, base.maxFileBytes, 256 * 1024),
  };
}

function clampPositiveInt(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

function clampNonNegativeInt(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(value)));
}
