/**
 * Optional GitHub token resolver.
 * Adapted from iDiagoValeta/mouseketool (commit 1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d, MIT),
 * changed to return `null` cleanly so ARIQ works unauthenticated with zero setup.
 *
 * Resolution order:
 * 0. `ARIQ_ANONYMOUS=1` skips all credential discovery, including file access.
 * 1. `ARIQ_NO_GH_TOKEN=1` skips `gh auth token` fallback (still honors explicit env/file).
 * 2. `ARIQ_GITHUB_TOKEN`
 * 3. `$XDG_CONFIG_HOME/ariq/token` or `$HOME/.config/ariq/token`
 * 4. `GITHUB_TOKEN`
 * 5. `gh auth token` (unless disabled)
 * 6. `null` (unauthenticated public GitHub REST mode)
 */

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ResolvedToken {
  value: string;
  source: string;
}

export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError';

  constructor(source: string) {
    super(`The GitHub token from ${source} contains invalid characters; check it (value redacted).`);
  }
}

export class TokenFileError extends Error {
  override name = 'TokenFileError';

  constructor(path: string) {
    super(`The GitHub token file ${path} exists but cannot be read; check permissions.`);
  }
}

// Printable ASCII without spaces (prevents header injection and echoed secrets in fetch errors).
const VALID_TOKEN = /^[\x21-\x7e]+$/; // pragma: allowlist secret

export function tokenFilePath(env: NodeJS.ProcessEnv): string | null {
  const configHome = env['XDG_CONFIG_HOME']?.trim() || (env['HOME']?.trim() ? join(env['HOME'], '.config') : '');
  return configHome ? join(configHome, 'ariq', 'token') : null;
}

export async function resolveOptionalToken(
  env: NodeJS.ProcessEnv = process.env,
  runGh: () => Promise<string | null> = ghAuthToken,
): Promise<ResolvedToken | null> {
  if (env['ARIQ_ANONYMOUS'] === '1') return null;
  const own = env['ARIQ_GITHUB_TOKEN']?.trim();
  if (own) {
    return validated(own, 'ARIQ_GITHUB_TOKEN');
  }

  const path = tokenFilePath(env);
  if (path !== null) {
    const fromFile = (await readTokenFile(path))?.trim();
    if (fromFile) {
      return validated(fromFile, path);
    }
  }

  const fromEnv = env['GITHUB_TOKEN']?.trim();
  if (fromEnv) {
    return validated(fromEnv, 'GITHUB_TOKEN');
  }

  if (env['ARIQ_NO_GH_TOKEN'] === '1') {
    return null;
  }

  const fromGh = (await runGh())?.trim();
  if (fromGh) {
    return validated(fromGh, 'gh auth token');
  }

  return null;
}

async function readTokenFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null;
    }
    throw new TokenFileError(path);
  }
}

function validated(token: string, source: string): ResolvedToken {
  if (!VALID_TOKEN.test(token)) {
    throw new InvalidTokenError(source);
  }
  return { value: token, source };
}

export async function ghAuthToken(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('gh', ['auth', 'token'], { timeout: 5_000 });
    return stdout;
  } catch {
    return null;
  }
}
