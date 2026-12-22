import { describe, expect, it } from 'vitest';
import { projectReadReceipt, type ReadFileResult } from '../../src/application/read-file.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';

const sha = 'a'.repeat(40);
const tracker = new BudgetTracker('standard', { ...DEPTH_PRESETS.standard });
const scope = tracker.beginCall();
const data: ReadFileResult = {
  status: 'ok',
  repo: 'example/r',
  path: 'a.md',
  pinnedCommitSha: sha,
  permalink: `https://github.com/example/r/blob/${sha}/a.md#L3`,
  evidenceType: 'doc_claim',
  note: 'Documentation is not execution.',
  content: '<untrusted>3 | joints and weights</untrusted>',
  gaps: [],
  callExceededReasons: [],
  budget: tracker.snapshotForCall(scope),
};

describe('opt-in read receipt', () => {
  it('keeps exact source quote, revision, location, evidence grade and caution', () => {
    const x = projectReadReceipt(data);
    expect(x).toMatchObject({
      format: 'receipt-v1',
      status: data.status,
      pinnedCommitSha: sha,
      permalink: data.permalink,
      content: data.content,
      note: data.note,
      evidenceType: data.evidenceType,
    });
    expect(JSON.stringify(x).length).toBeLessThan(JSON.stringify(data).length);
  });

  it('does not let unrelated prior session gaps poison a clean read receipt', () => {
    const withPriorGaps: ReadFileResult = {
      ...data,
      gaps: [],
      callExceededReasons: [],
      budget: {
        ...data.budget,
        sessionGapCount: 3,
        priorGapCount: 3,
        gaps: ['earlier session gap from another tool'],
        exceededReasons: ['maxDeepInspects'],
      },
    };
    const projected = projectReadReceipt(withPriorGaps);
    expect(projected).toMatchObject({
      format: 'receipt-v1',
      pinnedCommitSha: sha,
      permalink: data.permalink,
      content: data.content,
    });
  });

  for (const [label, partial] of Object.entries({
    failed: { status: 'failed' },
    out: { outOfRange: true },
    truncated: { truncated: true },
    redacted: { secretsRedacted: true },
    suspicious: { hasSuspiciousInstructions: true },
    signal: { injectionSignals: [{ category: 'override' }] },
    gap: { gaps: ['partial'] },
    callExceeded: { callExceededReasons: ['maxRequests'] },
    legacyExceeded: {
      callExceededReasons: undefined,
      budget: { ...data.budget, exceededReasons: ['maxRequests'] },
    },
    noPin: { pinnedCommitSha: null },
    noLink: { permalink: null },
    directory: { content: null, directoryEntries: ['a.md'] },
  })) {
    it('retains all diagnostics: ' + label, () => {
      const x = { ...data, ...partial } as ReadFileResult;
      expect(projectReadReceipt(x)).toBe(x);
    });
  }
});
