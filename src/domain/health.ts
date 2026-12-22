/**
 * Repository health and SPDX license triage signals.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT),
 * extended to distinguish `missing` vs `unknown` (`NOASSERTION`) and avoid penalizing
 * squash-merged / release-driven active repositories.
 */

import type { Candidate } from './candidate.ts';

export interface ActivityFacts {
  commitsLast90Days: number | null;
  latestRelease: { tag: string; publishedAt: string } | null;
  openIssuesAndPrs: number | null;
}

export type LicenseKind = 'permissive' | 'copyleft' | 'missing' | 'unknown' | 'other';

export interface HealthSignals {
  archived: boolean;
  monthsSinceLastPush: number;
  stale: boolean;
  licenseSpdx: string | null;
  licenseKind: LicenseKind;
  licenseWarning: string | null;
  maintenance: 'active' | 'slow' | 'inactive' | 'unknown';
  maintenanceBasis: string;
}

const STALE_AFTER_MONTHS = 18;
const ACTIVE_MIN_COMMITS = 5;
const SLOW_MIN_COMMITS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

const PERMISSIVE_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Unlicense',
  'Zlib',
  'CC0-1.0',
  'MIT-0',
]);

const COPYLEFT_LICENSES = new Set([
  'GPL-2.0',
  'GPL-3.0',
  'AGPL-3.0',
  'LGPL-2.1',
  'LGPL-3.0',
  'MPL-2.0',
  'EPL-2.0',
]);

const VERSION_SUFFIX = /-(only|or-later)$/;

export function classifyLicense(license: string | null | undefined): {
  kind: LicenseKind;
  warning: string | null;
} {
  if (!license || license.trim() === '') {
    return {
      kind: 'missing',
      warning: 'No license detected. Do not reuse or copy code until licensing is clarified.',
    };
  }
  const normalized = license.trim();
  if (normalized === 'NOASSERTION' || normalized.toUpperCase() === 'UNKNOWN') {
    return {
      kind: 'unknown',
      warning: 'License could not be auto-classified (NOASSERTION/unknown). Read LICENSE/NOTICE directly before reuse.',
    };
  }
  if (PERMISSIVE_LICENSES.has(normalized)) {
    return { kind: 'permissive', warning: null };
  }
  if (normalized === 'SSPL-1.0' || normalized === 'Elastic-2.0') {
    return { kind: 'other', warning: `Source-available (${normalized}), not an OSI-approved open-source license. Do not list as reusable OSS; inspect the pinned text and use case.` };
  }
  if (COPYLEFT_LICENSES.has(normalized.replace(VERSION_SUFFIX, ''))) {
    return {
      kind: 'copyleft',
      warning: `Copyleft or weak-copyleft license (${normalized}). Verify redistribution/network obligations before reuse.`,
    };
  }
  return {
    kind: 'other',
    warning: `Non-standard license identifier (${normalized}). Inspect LICENSE file manually before reuse.`,
  };
}

export function assessHealth(
  candidate: Candidate,
  activity: ActivityFacts,
  now: Date,
): HealthSignals {
  const pushedDate = new Date(candidate.pushedAt);
  const monthsSinceLastPush = Number.isNaN(pushedDate.getTime())
    ? 0
    : wholeMonthsBetween(pushedDate, now);
  const { kind, warning } = classifyLicense(candidate.license);
  const { maintenance, basis } = classifyMaintenance(activity, monthsSinceLastPush, now);

  return {
    archived: candidate.archived,
    monthsSinceLastPush,
    stale: monthsSinceLastPush > STALE_AFTER_MONTHS,
    licenseSpdx: candidate.license,
    licenseKind: kind,
    licenseWarning: warning,
    maintenance,
    maintenanceBasis: basis,
  };
}

function classifyMaintenance(
  activity: ActivityFacts,
  monthsSinceLastPush: number,
  now: Date,
): { maintenance: HealthSignals['maintenance']; basis: string } {
  const commits = activity.commitsLast90Days;
  const releaseDaysAgo = daysSinceIso(activity.latestRelease?.publishedAt, now);
  const releaseWithin90d = releaseDaysAgo !== null && releaseDaysAgo <= 90;
  const releaseWithin180d = releaseDaysAgo !== null && releaseDaysAgo <= 180;

  if (commits === null) {
    return {
      maintenance: 'unknown',
      basis: `commit count unavailable; pushed ${monthsSinceLastPush}mo ago`,
    };
  }

  if (commits >= ACTIVE_MIN_COMMITS) {
    return {
      maintenance: 'active',
      basis: `${commits} commits in 90d, pushed ${monthsSinceLastPush}mo ago`,
    };
  }

  if (commits >= SLOW_MIN_COMMITS && (monthsSinceLastPush <= 1 || releaseWithin90d)) {
    const extra = releaseWithin90d
      ? `release ${activity.latestRelease?.tag} within 90d`
      : `pushed ${monthsSinceLastPush}mo ago`;
    return {
      maintenance: 'active',
      basis: `${commits} commit(s) in 90d, ${extra} (may use squash merges)`,
    };
  }

  if (commits >= SLOW_MIN_COMMITS) {
    return {
      maintenance: 'slow',
      basis: `${commits} commit(s) in 90d, pushed ${monthsSinceLastPush}mo ago`,
    };
  }

  if (releaseWithin180d) {
    return {
      maintenance: 'slow',
      basis: `0 commits on default branch in 90d, release ${activity.latestRelease?.tag} within 180d`,
    };
  }

  return {
    maintenance: 'inactive',
    basis: `0 commits in 90d, pushed ${monthsSinceLastPush}mo ago`,
  };
}

function daysSinceIso(iso: string | undefined, now: Date): number | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / DAY_MS));
}

function wholeMonthsBetween(from: Date, to: Date): number {
  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (addUtcMonths(from, months) > to) {
    months -= 1;
  }
  return Math.max(0, months);
}

function addUtcMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}
