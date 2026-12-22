import { describe, expect, it } from 'vitest';
import { assessHealth, classifyLicense } from '../../src/domain/health.ts';

describe('health and license triage', () => {
  it('distinguishes permissive, copyleft, missing, unknown, and other licenses', () => {
    expect(classifyLicense('MIT').kind).toBe('permissive');
    expect(classifyLicense('Apache-2.0').kind).toBe('permissive');
    expect(classifyLicense('GPL-3.0-only').kind).toBe('copyleft');
    expect(classifyLicense('AGPL-3.0-or-later').kind).toBe('copyleft');
    expect(classifyLicense(null).kind).toBe('missing');
    expect(classifyLicense(null).warning).toMatch(/No license detected/i);
    expect(classifyLicense('NOASSERTION').kind).toBe('unknown');
    expect(classifyLicense('NOASSERTION').warning).toMatch(/NOASSERTION/i);
    expect(classifyLicense('Custom-License').kind).toBe('other');
  });

  it('computes UTC whole months and handles unknown commit counts', () => {
    const now = new Date('2026-12-21T00:00:00Z');
    const health = assessHealth(
      {
        name: 'owner/low-star',
        url: 'https://github.com/owner/low-star',
        description: 'Niche tool',
        stars: 2,
        pushedAt: '2025-05-01T00:00:00Z',
        license: 'MIT',
        topics: [],
        archived: false,
        language: 'TypeScript',
      },
      { commitsLast90Days: null, latestRelease: null, openIssuesAndPrs: null },
      now,
    );

    expect(health.monthsSinceLastPush).toBe(19);
    expect(health.stale).toBe(true);
    expect(health.maintenance).toBe('unknown');
    expect(health.licenseKind).toBe('permissive');
  });
});
