/**
 * Outbound query privacy filter.
 * Ensures only concise, public technical search terms leave the machine —
 * never full chat transcripts, local paths, emails, private IPs, or secrets.
 */

export interface PrivacyCheckResult {
  allowed: boolean;
  sanitizedQuery: string;
  reasons: string[];
}

const MAX_QUERY_LENGTH = 200;
const MAX_QUERY_LINES = 2;

const PRIVACY_RULES: Array<{ name: string; pattern: RegExp; reason: string }> = [
  {
    name: 'secret_github_token',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    reason: 'contains a GitHub token pattern',
  },
  {
    name: 'secret_api_key',
    pattern: /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16})\b/,
    reason: 'contains an API/cloud key pattern',
  },
  {
    name: 'secret_bearer',
    pattern: /\bBearer\s+[A-Za-z0-9._~+\/-]{16,}=*/i,
    reason: 'contains a Bearer authorization header/token',
  },
  {
    name: 'secret_pem',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
    reason: 'contains a private key block',
  },
  {
    name: 'local_unix_path',
    pattern: /(?:^|[\s"'`(])\/(?:Users|home|var\/folders|private\/var|etc|root|opt\/homebrew)\/[^\s"'`)]+/,
    reason: 'contains a local filesystem path',
  },
  {
    name: 'local_home_tilde',
    pattern: /(?:^|[\s"'`(])~\/[^\s"'`)]+/,
    reason: 'contains a home-relative local path (~/)',
  },
  {
    name: 'local_windows_path',
    pattern: /\b[A-Za-z]:\\(?:Users|Windows|Program Files|Projects|Desktop|Documents)\\[^\s"'`)]*/i,
    reason: 'contains a Windows local filesystem path',
  },
  {
    name: 'email_address',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
    reason: 'contains an email address',
  },
  {
    name: 'private_network_url',
    pattern: /\b(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?\b/i,
    reason: 'contains a localhost or private IP address',
  },
];

export function validateSearchQuery(rawQuery: string): PrivacyCheckResult {
  const trimmed = rawQuery.trim();
  const reasons: string[] = [];

  if (!trimmed) {
    return {
      allowed: false,
      sanitizedQuery: '',
      reasons: ['query is empty'],
    };
  }

  const lines = trimmed.split(/\r?\n/);
  if (lines.length > MAX_QUERY_LINES) {
    reasons.push(`query has ${lines.length} lines (max ${MAX_QUERY_LINES}; do not send chat transcripts)`);
  }

  if (trimmed.length > MAX_QUERY_LENGTH) {
    reasons.push(
      `query length ${trimmed.length} exceeds ${MAX_QUERY_LENGTH} chars (use concise public technical terms)`,
    );
  }

  for (const rule of PRIVACY_RULES) {
    if (rule.pattern.test(trimmed)) {
      reasons.push(rule.reason);
    }
  }

  return {
    allowed: reasons.length === 0,
    sanitizedQuery: reasons.length === 0 ? trimmed.replace(/\s+/g, ' ') : '',
    reasons,
  };
}
