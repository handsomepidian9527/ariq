import { describe, expect, it } from 'vitest';
import { validateSearchQuery } from '../../src/domain/privacy.ts';

describe('outbound query privacy filter', () => {
  it('allows concise public technical search terms', () => {
    expect(validateSearchQuery('2d skeletal animation macos apple silicon').allowed).toBe(true);
    expect(validateSearchQuery('sqlite fts5 session handoff mcp').allowed).toBe(true);
  });

  it('blocks secrets, local paths, emails, private IPs, and long chat transcripts', () => {
    expect(validateSearchQuery('check /Users/alice/Desktop/secret').allowed).toBe(false);
    expect(validateSearchQuery('read ~/Documents/notes.md').allowed).toBe(false);
    expect(validateSearchQuery('C:\\Users\\alice\\repo').allowed).toBe(false);
    expect(validateSearchQuery('token ghp_1234567890abcdef1234567890').allowed).toBe(false);
    expect(validateSearchQuery('key sk-1234567890abcdef1234567890').allowed).toBe(false);
    expect(validateSearchQuery('contact dev@example.com').allowed).toBe(false);
    expect(validateSearchQuery('http://localhost:3000/api').allowed).toBe(false);
    expect(validateSearchQuery('192.168.1.10 server').allowed).toBe(false);
    expect(validateSearchQuery('line 1\nline 2\nline 3').allowed).toBe(false);
    expect(validateSearchQuery('x'.repeat(205)).allowed).toBe(false);
    expect(validateSearchQuery('   ').allowed).toBe(false);
  });
});
