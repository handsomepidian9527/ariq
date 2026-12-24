/**
 * GitHub repository naming, URL allowlisting, and relative path validation.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT)
 * and hardened with strict HTTPS/host/SSRF and path traversal checks.
 */

export type RepoName = string;

export class InvalidRepoNameError extends Error {
  override name = 'InvalidRepoNameError';

  constructor(input: string) {
    super(`Expected GitHub repository "owner/name" or https://github.com/owner/name, got "${input.slice(0, 80)}"`);
  }
}

export class DisallowedUrlError extends Error {
  override name = 'DisallowedUrlError';

  constructor(reason: string) {
    super(`URL rejected by ARIQ allowlist: ${reason}`);
  }
}

export class InvalidRepoPathError extends Error {
  override name = 'InvalidRepoPathError';

  constructor(reason: string) {
    super(`Repository path rejected: ${reason}`);
  }
}

// Legacy accounts may end in a hyphen (for example `bk201-`); new ones cannot.
const OWNER = /^[a-z0-9][a-z0-9-]{0,38}$/;
const NAME = /^(?!\.\.?$)[a-z0-9._-]{1,100}$/;
const REF_NAME = /^[A-Za-z0-9._\/-]{1,200}$/;

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
];

const ALLOWED_GITHUB_API_HOSTS = new Set(['api.github.com']);
const ALLOWED_GITHUB_WEB_HOSTS = new Set(['github.com', 'www.github.com']);

/**
 * Checks whether a hostname looks like localhost, loopback, link-local, or RFC1918 private space.
 */
export function isPrivateOrLocalHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return true;
  return BLOCKED_HOST_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Strictly ensures outbound API requests only target https://api.github.com.
 */
export function assertAllowedGitHubApiUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DisallowedUrlError('invalid URL syntax');
  }

  if (parsed.protocol !== 'https:') {
    throw new DisallowedUrlError(`only https:// is permitted (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new DisallowedUrlError('credentials in URL are not permitted');
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new DisallowedUrlError('private or local network hosts are blocked');
  }
  if (!ALLOWED_GITHUB_API_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new DisallowedUrlError(`host "${parsed.hostname}" is not in the GitHub API allowlist`);
  }
  if (parsed.port && parsed.port !== '443') {
    throw new DisallowedUrlError(`non-standard port "${parsed.port}" is blocked`);
  }
  return parsed;
}

/**
 * Strictly validates a GitHub web URL (for parsing repository inputs).
 */
export function assertAllowedGitHubUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DisallowedUrlError('invalid URL syntax');
  }

  if (parsed.protocol !== 'https:') {
    throw new DisallowedUrlError(`only https:// is permitted (got ${parsed.protocol})`);
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new DisallowedUrlError('private or local network hosts are blocked');
  }
  if (!ALLOWED_GITHUB_WEB_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new DisallowedUrlError(`host "${parsed.hostname}" is not github.com`);
  }
  return parsed;
}

/**
 * Accepts `owner/name`, a `.git` suffix, or an https://github.com/owner/name URL
 * (including deep links like `/tree/...`, `/blob/...`, `#readme`).
 * Rejects non-GitHub hosts, non-HTTPS schemes, private IPs, and path traversal.
 */
export function parseRepoName(input: string): RepoName {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new InvalidRepoNameError(input);
  }

  let path: string;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    const parsed = assertAllowedGitHubUrl(trimmed);
    path = parsed.pathname.replace(/^\/+/, '').split('/').slice(0, 2).join('/');
  } else if (/^(www\.)?github\.com\//i.test(trimmed)) {
    const withoutHost = trimmed.replace(/^(www\.)?github\.com\//i, '');
    path = withoutHost.split(/[?#]/)[0]!.split('/').slice(0, 2).join('/');
  } else {
    path = trimmed;
  }

  path = path.toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
  const parts = path.split('/');
  if (parts.length !== 2) {
    throw new InvalidRepoNameError(input);
  }

  const [owner, name] = parts as [string, string];
  if (!OWNER.test(owner) || !NAME.test(name)) {
    throw new InvalidRepoNameError(input);
  }

  return `${owner}/${name}`;
}

/**
 * Sanitizes a repository-relative file or directory path.
 * Blocks null bytes, absolute paths, Windows drive letters, backslashes, and `..` traversal.
 */
export function sanitizeRepoPath(rawPath: string): string {
  if (rawPath.includes('\0')) {
    throw new InvalidRepoPathError('null byte is not allowed');
  }
  const normalized = rawPath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (normalized === '') {
    return '';
  }
  if (rawPath.includes('\\') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new InvalidRepoPathError('backslashes and drive prefixes are not allowed');
  }
  if (rawPath.trim().startsWith('/') || rawPath.trim().startsWith('~')) {
    throw new InvalidRepoPathError('absolute or home-relative paths are not allowed');
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new InvalidRepoPathError(`disallowed path segment "${seg}"`);
    }
  }
  return segments.join('/');
}

/**
 * Validates a git ref name (branch, tag, or commit SHA).
 */
export function sanitizeGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('-') || !REF_NAME.test(trimmed)) {
    throw new InvalidRepoPathError(`invalid git ref "${trimmed.slice(0, 60)}"`);
  }
  return trimmed;
}
