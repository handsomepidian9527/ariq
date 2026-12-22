import { describe, expect, it } from 'vitest';
import {
  assertAllowedGitHubApiUrl,
  assertAllowedGitHubUrl,
  DisallowedUrlError,
  InvalidRepoNameError,
  InvalidRepoPathError,
  isPrivateOrLocalHost,
  parseRepoName,
  sanitizeGitRef,
  sanitizeRepoPath,
} from '../../src/domain/repo-name.ts';

describe('repo-name and SSRF/path guards', () => {
  it('parses valid owner/name and GitHub URLs', () => {
    expect(parseRepoName('iDiagoValeta/mouseketool')).toBe('idiagovaleta/mouseketool');
    expect(parseRepoName('https://github.com/mksglu/context-mode.git')).toBe('mksglu/context-mode');
    expect(parseRepoName('https://github.com/mksglu/context-mode/blob/main/README.md#top')).toBe(
      'mksglu/context-mode',
    );
    expect(parseRepoName('github.com/ghspain/github-build-or-reuse')).toBe(
      'ghspain/github-build-or-reuse',
    );
  });

  it('rejects non-GitHub, non-HTTPS, localhost, and private IP URLs', () => {
    expect(() => parseRepoName('http://github.com/owner/repo')).toThrow(DisallowedUrlError);
    expect(() => parseRepoName('https://evil.example.com/owner/repo')).toThrow(DisallowedUrlError);
    expect(() => parseRepoName('http://127.0.0.1:8080/owner/repo')).toThrow(DisallowedUrlError);
    expect(() => assertAllowedGitHubUrl('https://localhost/owner/repo')).toThrow(DisallowedUrlError);
    expect(() => assertAllowedGitHubApiUrl('https://api.github.com.evil.com/repos/a/b')).toThrow(
      DisallowedUrlError,
    );
    expect(() => assertAllowedGitHubApiUrl('https://user:pass@api.github.com/repos/a/b')).toThrow(
      DisallowedUrlError,
    );
    expect(() => assertAllowedGitHubApiUrl('https://169.254.169.254/latest/meta-data')).toThrow(
      DisallowedUrlError,
    );
    expect(() => assertAllowedGitHubApiUrl('https://api.github.com:8443/repos/a/b')).toThrow(
      DisallowedUrlError,
    );
    expect(assertAllowedGitHubApiUrl('https://api.github.com/repos/a/b').hostname).toBe('api.github.com');
  });

  it('detects private/local hosts', () => {
    expect(isPrivateOrLocalHost('localhost')).toBe(true);
    expect(isPrivateOrLocalHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('10.0.0.5')).toBe(true);
    expect(isPrivateOrLocalHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrLocalHost('172.16.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('my-mac.local')).toBe(true);
    expect(isPrivateOrLocalHost('api.github.com')).toBe(false);
  });

  it('rejects malformed repo names', () => {
    expect(() => parseRepoName('only-one-segment')).toThrow(InvalidRepoNameError);
    expect(() => parseRepoName('owner/..')).toThrow(InvalidRepoNameError);
    expect(() => parseRepoName('a/b/c')).toThrow(InvalidRepoNameError);
    expect(() => parseRepoName('')).toThrow(InvalidRepoNameError);
  });

  it('sanitizes repo paths and blocks traversal/absolute paths', () => {
    expect(sanitizeRepoPath('src/index.ts')).toBe('src/index.ts');
    expect(sanitizeRepoPath('  docs/readme.md/ ')).toBe('docs/readme.md');
    expect(() => sanitizeRepoPath('../secret.txt')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeRepoPath('src/../../etc/passwd')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeRepoPath('/etc/passwd')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeRepoPath('~/id_rsa')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeRepoPath('C:\\Users\\me\\file')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeRepoPath('src/foo\0bar')).toThrow(InvalidRepoPathError);
  });

  it('validates git refs', () => {
    expect(sanitizeGitRef('main')).toBe('main');
    expect(sanitizeGitRef('1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d')).toBe(
      '1f9e9fe7f0eb4c97989083482d7d03ffc42c0a4d',
    );
    expect(() => sanitizeGitRef('main..dev')).toThrow(InvalidRepoPathError);
    expect(() => sanitizeGitRef('-flag')).toThrow(InvalidRepoPathError);
  });
});
