import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error JS CLI
import { inspectDoctorGithubAuth, manage } from '../../scripts/scoped-manager.mjs';

const roots: string[] = [];
function makeHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariq-doctor-auth-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe('doctor GitHub auth inspection (zero secret leakage)', () => {
  const CANARY_A = 'ghp_CANARYSECRETVALUE111111111111';
  const CANARY_B = 'github_pat_CANARYSECRETVALUE22222222';
  const CANARY_C = 'ghp_CANARYSECRETVALUE333333333333';

  it('reports ARIQ_ANONYMOUS=1 shadowing env and file tokens without leaking values or home path', () => {
    const homeDir = makeHome();
    const tokenDir = path.join(homeDir, '.config', 'ariq');
    fs.mkdirSync(tokenDir, { recursive: true });
    fs.writeFileSync(path.join(tokenDir, 'token'), CANARY_B + '\n', { mode: 0o600 });

    const info = inspectDoctorGithubAuth({
      configEnv: { ARIQ_ANONYMOUS: '1' },
      processEnv: { ARIQ_GITHUB_TOKEN: CANARY_A, GITHUB_TOKEN: CANARY_C },
      homeDir,
    });

    expect(info.mode).toBe('anonymous');
    expect(info.anonymous).toBe(true);
    expect(info.forcedAnonymousBy).toBe('mcp_config');
    expect(info.credentialSource).toBe('none');
    expect(info.tokenFilePresent).toBe(true);
    expect(info.shadowedCredentialSources).toEqual([
      'env:ARIQ_GITHUB_TOKEN',
      'file:~/.config/ariq/token',
      'env:GITHUB_TOKEN',
    ]);
    const serialized = JSON.stringify(info);
    expect(serialized).not.toContain(CANARY_A);
    expect(serialized).not.toContain(CANARY_B);
    expect(serialized).not.toContain(CANARY_C);
    expect(serialized).not.toContain(homeDir);
  });

  it('follows exact token.ts precedence when ARIQ_ANONYMOUS=1 is absent', () => {
    const homeDir = makeHome();
    const tokenDir = path.join(homeDir, '.config', 'ariq');
    fs.mkdirSync(tokenDir, { recursive: true });
    fs.writeFileSync(path.join(tokenDir, 'token'), CANARY_B, { mode: 0o600 });

    expect(inspectDoctorGithubAuth({ processEnv: { ARIQ_GITHUB_TOKEN: CANARY_A, GITHUB_TOKEN: CANARY_C }, homeDir }).credentialSource)
      .toBe('env:ARIQ_GITHUB_TOKEN');
    expect(inspectDoctorGithubAuth({ processEnv: { GITHUB_TOKEN: CANARY_C }, homeDir }).credentialSource)
      .toBe('file:~/.config/ariq/token');

    fs.rmSync(path.join(tokenDir, 'token'));
    expect(inspectDoctorGithubAuth({ processEnv: { GITHUB_TOKEN: CANARY_C }, homeDir }).credentialSource)
      .toBe('env:GITHUB_TOKEN');
    expect(inspectDoctorGithubAuth({ processEnv: { ARIQ_NO_GH_TOKEN: '1' }, homeDir }))
      .toMatchObject({ mode: 'anonymous', anonymous: true, credentialSource: 'none', ghFallbackDisabled: true });
    expect(inspectDoctorGithubAuth({ processEnv: {}, homeDir }))
      .toMatchObject({ mode: 'unauthenticated_or_gh_fallback', anonymous: false, credentialSource: 'gh_cli_fallback_unchecked' });
  });

  it('refuses symlinked token files without reading their target', () => {
    const homeDir = makeHome();
    const outside = makeHome();
    const secretFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(secretFile, CANARY_B);
    const tokenDir = path.join(homeDir, '.config', 'ariq');
    fs.mkdirSync(tokenDir, { recursive: true });
    fs.symlinkSync(secretFile, path.join(tokenDir, 'token'));

    const info = inspectDoctorGithubAuth({ processEnv: {}, homeDir });
    expect(info.mode).toBe('unverified');
    expect(info.credentialSource).toBe('file_symlink_or_non_regular');
    expect(info.tokenFilePresent).toBe(false);
    expect(JSON.stringify(info)).not.toContain(CANARY_B);
    expect(JSON.stringify(info)).not.toContain(outside);
  });

  it('includes non-secret githubAuth in doctor output for a managed install', async () => {
    const root = makeHome();
    await manage({ action: 'install', host: 'codex', scope: 'project', root });
    const d = await manage({ action: 'doctor', host: 'codex', scope: 'project', root });
    expect(d.githubAuth).toMatchObject({
      mode: 'anonymous',
      anonymous: true,
      forcedAnonymousBy: 'mcp_config',
      credentialSource: 'none',
    });
  });
});
