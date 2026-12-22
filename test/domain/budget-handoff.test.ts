import { describe, expect, it } from 'vitest';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS, resolveDepth } from '../../src/domain/depth.ts';
import { renderHandoffMarkdown } from '../../src/domain/handoff.ts';

describe('budget and handoff rules', () => {
  it('single-call depth overrides env default', () => {
    expect(resolveDepth('quick', { ARIQ_DEFAULT_DEPTH: 'deep' })).toBe('quick');
    expect(resolveDepth(undefined, { ARIQ_DEFAULT_DEPTH: 'deep' })).toBe('deep');
    expect(resolveDepth(undefined, {})).toBe('standard');
  });

  it('records gaps gracefully when budget caps are reached', () => {
    let now = 1_000;
    const tracker = new BudgetTracker(
      'standard',
      { ...DEPTH_PRESETS.standard, maxRequests: 2, maxDeepInspects: 1 },
      () => now,
    );

    expect(tracker.canMakeRequest(1)).toBe(true);
    tracker.consumeRequest(2);
    expect(tracker.canMakeRequest(1)).toBe(false);

    expect(tracker.canDeepInspect()).toBe(true);
    tracker.consumeDeepInspect();
    expect(tracker.canDeepInspect()).toBe(false);

    const snap = tracker.snapshot();
    expect(snap.exceededReasons).toContain('maxRequests');
    expect(snap.exceededReasons).toContain('maxDeepInspects');
    expect(snap.gaps.length).toBeGreaterThanOrEqual(2);
  });

  it('flags quick-mode verification claims and test_inspected without pass caveat', () => {
    const out = renderHandoffMarkdown({
      oneLineConclusion: 'Quick shortlist only.',
      depth: 'quick',
      goalAndConstraints: 'Find 2D rigging tools.',
      sourcesCheckedAndMissing: ['GitHub API checked'],
      candidatesAndReusableParts: [
        {
          claim: 'Has unit tests',
          evidenceType: 'test_inspected',
          sourceUrl: 'https://github.com/a/b/blob/sha/test/a.test.ts',
          version: 'abc123',
          location: 'test/a.test.ts#L1-L20',
        },
      ],
      overlookedToolsOrMethods: [],
      excludedOptionsAndReasons: [],
      unverifiedRisksAndMinimalExperiments: [],
      recommendedOrderAcceptanceAndDecisions: [],
      claimsVerificationComplete: true,
    });

    expect(out.markdown).toContain('# ARIQ Research Handoff');
    expect(out.markdown).toContain('`quick` mode');
    expect(out.warnings.some((w) => w.includes('Quick mode cannot claim verification is complete'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('Reading tests does not verify that tests pass'))).toBe(true);
  });
});
