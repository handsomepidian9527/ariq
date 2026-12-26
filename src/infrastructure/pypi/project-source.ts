/**
 * Source-only prototype. Nothing in the server or installer registers this adapter.
 * One manually approved public project name, at most one anonymous GET.
 */
import { validateSearchQuery } from '../../domain/privacy.ts';
import { wrapUntrustedContent } from '../../domain/untrusted.ts';

export type ProjectResult =
  | { status: 'not_configured' | 'privacy_rejected' }
  | { status: 'empty' | 'rate_limited' | 'failed'; sourceUrl: string }
  | {
      status: 'ok' | 'partial';
      sourceUrl: string;
      evidenceType: 'api_metadata';
      /** Only the data-delimited, redacted version and optional summary. */
      metadata: string;
    };

export interface PublicProjectSource {
  lookup(project: string): Promise<ProjectResult>;
}

const MAX_BYTES = 1024 * 1024;
const PROJECT = /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?$/;
// A valid project name can contain a token immediately after an alphanumeric prefix.
const EMBEDDED_TOKEN = /pypi-[a-z0-9_-]{24,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{20,}/gi;
const BEARER_CREDENTIAL = /Bearer\s+[a-z0-9._~+\/-]{16,}=*/gi;

function normalize(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200 || !PROJECT.test(value)) return;
  return value.toLowerCase().replace(/[._-]+/g, '-');
}

/** Bound the decoded stream even if Content-Length is missing or refers to compressed bytes. */
async function readProject(response: Response): Promise<unknown> {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_BYTES) return;
  if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let used = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.byteLength > MAX_BYTES) return;
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)));
}

function projectMetadata(data: unknown, name: string, sourceUrl: string): ProjectResult {
  const failed = { status: 'failed' as const, sourceUrl };
  if (!data || typeof data !== 'object' || !('info' in data)) return failed;
  const { info } = data;
  if (!info || typeof info !== 'object' || !('name' in info) || normalize(info.name) !== name) return failed;
  const version = 'version' in info ? info.version : undefined;
  if (typeof version !== 'string' || !version.trim() || version.length > 128) return failed;
  const summary = 'summary' in info ? info.summary : undefined;
  const complete = typeof summary === 'string' && summary.length <= 512 && summary.trim().length > 0;
  // Omit link and contact fields, raw error bodies and detector excerpts.
  const text = [`Version: ${version}`];
  if (complete) text.push(`Summary: ${summary}`);
  const redacted = text.join('\n')
    .replace(BEARER_CREDENTIAL, '[REDACTED_SECRET]')
    .replace(EMBEDDED_TOKEN, '[REDACTED_SECRET]');
  return {
    status: complete ? 'ok' : 'partial',
    sourceUrl,
    evidenceType: 'api_metadata',
    metadata: wrapUntrustedContent(redacted, sourceUrl).text,
  };
}

export function createPyPISource(options: { enabled?: boolean; fetch?: typeof fetch } = {}): PublicProjectSource {
  return {
    async lookup(project) {
      if (options.enabled !== true) return { status: 'not_configured' };
      const name = normalize(project);
      // Normalization can hide token delimiters or turn separators into a key prefix.
      if (!name || !validateSearchQuery(project).allowed || !validateSearchQuery(name).allowed ||
          project.match(EMBEDDED_TOKEN) || name.match(EMBEDDED_TOKEN)) {
        return { status: 'privacy_rejected' };
      }

      const sourceUrl = `https://pypi.org/pypi/${name}/json`;
      let response: Response | undefined;
      try {
        response = await (options.fetch ?? globalThis.fetch)(sourceUrl, {
          method: 'GET', headers: { Accept: 'application/json' },
          credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10_000),
        });
        if (response.redirected || (response.url && response.url !== sourceUrl)) return { status: 'failed', sourceUrl };
        if (response.status === 404) return { status: 'empty', sourceUrl };
        if (response.status === 429) return { status: 'rate_limited', sourceUrl };
        if (response.status !== 200) return { status: 'failed', sourceUrl };
        return projectMetadata(await readProject(response), name, sourceUrl);
      } catch {
        return { status: 'failed', sourceUrl };
      } finally {
        // Stop reading on an early status or size rejection without exposing transport errors.
        void response?.body?.cancel().catch(() => {});
      }
    },
  };
}
