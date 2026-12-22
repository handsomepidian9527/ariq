/**
 * Evidence classification, source status taxonomy, line-numbering, and pinned permalink helpers.
 */

export type EvidenceType =
  | 'search_summary'
  | 'api_metadata'
  | 'doc_claim'
  | 'code_inspected'
  | 'test_inspected'
  | 'license_file'
  | 'external_ci'
  | 'community_signal'
  | 'unknown';

export type SourceStatus =
  | 'ok'
  | 'partial'
  | 'empty'
  | 'out_of_range'
  | 'rate_limited'
  | 'failed'
  | 'not_configured'
  | 'degraded_unauthenticated'
  | 'privacy_rejected'
  | 'budget_capped';

export interface EvidenceRecord {
  claim: string;
  evidenceType: EvidenceType;
  sourceUrl: string;
  version: string;
  location: string;
  limitations?: string;
}

export type LineSliceResult =
  | {
      ok: true;
      outOfRange: false;
      numberedText: string;
      startLine: number;
      endLine: number;
      totalLines: number;
      truncatedByLines: boolean;
      clampedEndLine: boolean;
    }
  | {
      ok: false;
      outOfRange: true;
      reason: string;
      requestedStartLine: number;
      requestedEndLine?: number;
      totalLines: number;
    };

/**
 * Classifies a repository file path into an evidence type.
 */
export function classifyFileEvidenceType(repoPath: string): EvidenceType {
  const lower = repoPath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (/^(license|licence|copying|notice)(\.[a-z0-9]+)?$/.test(base)) {
    return 'license_file';
  }
  if (
    /(?:^|\/)(?:test|tests|__tests__|spec|specs)\//.test(lower) ||
    /\.(?:test|spec)\.[a-z0-9]+$/.test(lower) ||
    /(?:^|\/)test_[^/]+\.py$/.test(lower)
  ) {
    return 'test_inspected';
  }
  if (/\.md$|\.mdx$|\.rst$|\.txt$/.test(lower) || /(?:^|\/)docs?\//.test(lower)) {
    return 'doc_claim';
  }
  return 'code_inspected';
}

/**
 * Builds an exact immutable GitHub blob permalink for a pinned commit SHA and optional line range.
 */
export function buildPermalink(
  repo: string,
  commitSha: string,
  repoPath: string,
  startLine?: number,
  endLine?: number,
): string {
  const encodedPath = repoPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const base = `https://github.com/${repo}/blob/${encodeURIComponent(commitSha)}/${encodedPath}`;
  if (startLine === undefined) return base;
  if (endLine === undefined || endLine === startLine) {
    return `${base}#L${startLine}`;
  }
  return `${base}#L${startLine}-L${endLine}`;
}

/**
 * Slices text by 1-based line numbers and formats each line with its exact line number prefix.
 * Explicitly returns `{ ok: false, outOfRange: true, reason }` instead of silently clamping
 * an out-of-range `startLine` to the last line of the file.
 */
export function formatLineNumberedSlice(
  text: string,
  requestedStartLine?: number,
  requestedEndLine?: number,
  maxLines = 400,
): LineSliceResult {
  const rawLines = text === '' ? [] : text.split(/\r?\n/);
  // Do not count a single trailing newline at EOF as an extra empty line.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '' && /\r?\n$/.test(text)) {
    rawLines.pop();
  }
  const totalLines = rawLines.length;
  const start = requestedStartLine ?? 1;

  if (requestedStartLine !== undefined && (!Number.isInteger(requestedStartLine) || requestedStartLine < 1)) {
    return {
      ok: false,
      outOfRange: true,
      reason: `Requested startLine (${requestedStartLine}) must be a positive integer (>= 1).`,
      requestedStartLine: start,
      ...(requestedEndLine !== undefined ? { requestedEndLine } : {}),
      totalLines,
    };
  }

  if (requestedEndLine !== undefined && (!Number.isInteger(requestedEndLine) || requestedEndLine < 1)) {
    return {
      ok: false,
      outOfRange: true,
      reason: `Requested endLine (${requestedEndLine}) must be a positive integer (>= 1).`,
      requestedStartLine: start,
      requestedEndLine,
      totalLines,
    };
  }

  if (totalLines === 0) {
    if (requestedStartLine !== undefined || requestedEndLine !== undefined) {
      return {
        ok: false,
        outOfRange: true,
        reason: `Requested line range (${start}${requestedEndLine !== undefined ? `-${requestedEndLine}` : ''}) is out of range: file is empty (0 lines).`,
        requestedStartLine: start,
        ...(requestedEndLine !== undefined ? { requestedEndLine } : {}),
        totalLines: 0,
      };
    }
    return {
      ok: true,
      outOfRange: false,
      numberedText: '',
      startLine: 0,
      endLine: 0,
      totalLines: 0,
      truncatedByLines: false,
      clampedEndLine: false,
    };
  }

  if (start > totalLines) {
    return {
      ok: false,
      outOfRange: true,
      reason: `Requested startLine (${start}) is out of range: loaded content has ${totalLines} line(s).`,
      requestedStartLine: start,
      ...(requestedEndLine !== undefined ? { requestedEndLine } : {}),
      totalLines,
    };
  }

  if (requestedEndLine !== undefined && requestedEndLine < start) {
    return {
      ok: false,
      outOfRange: true,
      reason: `Requested endLine (${requestedEndLine}) is less than startLine (${start}).`,
      requestedStartLine: start,
      requestedEndLine,
      totalLines,
    };
  }

  const clampedEndLine = requestedEndLine !== undefined && requestedEndLine > totalLines;
  const rawEnd = requestedEndLine !== undefined ? Math.min(totalLines, requestedEndLine) : totalLines;
  const cappedEnd = Math.min(rawEnd, start + Math.max(1, maxLines) - 1);
  const truncatedByLines = cappedEnd < rawEnd;

  const width = String(cappedEnd).length;
  const numbered = rawLines
    .slice(start - 1, cappedEnd)
    .map((line, idx) => `${String(start + idx).padStart(width, ' ')} | ${line}`)
    .join('\n');

  return {
    ok: true,
    outOfRange: false,
    numberedText: numbered,
    startLine: start,
    endLine: cappedEnd,
    totalLines,
    truncatedByLines,
    clampedEndLine,
  };
}
