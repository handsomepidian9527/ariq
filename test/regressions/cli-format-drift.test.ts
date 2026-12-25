import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error JS CLI
import { manage, parseAgyMcpListMatch, parseClaudeMcpGet, parseCodexMcpGetJson } from '../../scripts/scoped-manager.mjs';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe('host CLI output format-drift safe degradation', () => {
  describe('parseClaudeMcpGet', () => {
    const entry = { command: '/opt/node', args: ['/Users/First Last/proj/.ariq-local/claude/server.mjs'] };
    const fmt = (lines: string[]) => lines.join('\n') + '\n';

    it('accepts ANSI-colored status and quoted paths with spaces', () => {
      const out = fmt([
        '\x1b[1mariq:\x1b[0m',
        '  Scope: Project config (shared via .mcp.json)',
        '  Status: \x1b[32m✔ Connected\x1b[0m',
        '  Type: stdio',
        '  Command: /opt/node',
        `  Args: "${entry.args[0]}"`,
      ]);
      expect(parseClaudeMcpGet(out, entry)).toBe('verified');
    });

    it('fails closed to not_verified on future JSON output or renamed headers', () => {
      expect(parseClaudeMcpGet(JSON.stringify({ name: 'ariq', status: 'connected' }), entry)).toBe('not_verified');
      expect(parseClaudeMcpGet('NAME   STATUS\nariq   connected\n', entry)).toBe('not_verified');
      expect(parseClaudeMcpGet('Unexpected CLI output banner', entry)).toBe('not_verified');
    });

    it('reports other_scope_or_missing for empty or explicit not-found output', () => {
      expect(parseClaudeMcpGet('', entry)).toBe('other_scope_or_missing');
      expect(parseClaudeMcpGet('No MCP server named "ariq" found', entry)).toBe('other_scope_or_missing');
    });

    it('rejects extra arguments, unclosed quotes, and mismatched paths', () => {
      const withExtra = fmt([
        'ariq:',
        '  Scope: Project config (shared via .mcp.json)',
        '  Status: ✔ Connected',
        '  Type: stdio',
        '  Command: /opt/node',
        `  Args: "${entry.args[0]}" --evil`,
      ]);
      expect(parseClaudeMcpGet(withExtra, entry)).toBe('different_entry');

      const unclosed = fmt([
        'ariq:',
        '  Scope: Project config (shared via .mcp.json)',
        '  Status: ✔ Connected',
        '  Type: stdio',
        '  Command: /opt/node',
        `  Args: "${entry.args[0]}`,
      ]);
      expect(parseClaudeMcpGet(unclosed, entry)).toBe('different_entry');

      const adjacent = fmt([
        'ariq:',
        '  Scope: Project config (shared via .mcp.json)',
        '  Status: ✔ Connected',
        '  Type: stdio',
        '  Command: "/opt"/node',
        `  Args: "${entry.args[0]}"`,
      ]);
      expect(parseClaudeMcpGet(adjacent, entry)).toBe('different_entry');

      const trailingQuote = fmt([
        'ariq:',
        '  Scope: Project config (shared via .mcp.json)',
        '  Status: ✔ Connected',
        '  Type: stdio',
        '  Command: /opt/"node"',
        `  Args: "${entry.args[0]}"`,
      ]);
      expect(parseClaudeMcpGet(trailingQuote, entry)).toBe('different_entry');
    });
  });

  describe('parseAgyMcpListMatch', () => {
    const entry = { command: '/usr/bin/node', args: ['/dir with spaces/ariq/server.mjs'] };
    const header = 'NAME  TYPE   STATUS   COMMAND/URL\n';

    it('accepts ANSI codes and quoted paths with spaces', () => {
      expect(parseAgyMcpListMatch(header + `\x1b[32mariq\x1b[0m  stdio  \x1b[32menabled\x1b[0m  /usr/bin/node "${entry.args[0]}"\n`, entry)).toBe(true);
    });

    it('fails closed on JSON output, swapped columns, or malformed rows', () => {
      expect(parseAgyMcpListMatch(JSON.stringify([{ name: 'ariq', type: 'stdio', status: 'enabled' }]), entry)).toBe(false);
      expect(parseAgyMcpListMatch(header + `ariq  enabled  stdio  /usr/bin/node "${entry.args[0]}"\n`, entry)).toBe(false);
      expect(parseAgyMcpListMatch(header + `ariq  stdio  enabled  /usr/bin/node "${entry.args[0]}" --extra\n`, entry)).toBe(false);
      expect(parseAgyMcpListMatch(header + `ariq  stdio  enabled  "/usr/bin"/node "${entry.args[0]}"\n`, entry)).toBe(false);
      expect(parseAgyMcpListMatch(header + `ariq  stdio  enabled  /usr/bin/"node" "${entry.args[0]}"\n`, entry)).toBe(false);
    });
  });

  describe('parseCodexMcpGetJson', () => {
    const entry = { command: '/opt/node', args: ['/proj/.ariq-local/codex/server.mjs'], env: { ARIQ_ANONYMOUS: '1' } };

    it('verifies exact matching enabled stdio JSON payload', () => {
      for (const extra of [{}, { env_vars: null }, { env_vars: [] }]) {
        const ok = JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env, ...extra } });
        expect(parseCodexMcpGetJson(ok, entry)).toBe('verified');
      }
    });

    it('fails closed on malformed JSON, schema drift, or extra transport settings', () => {
      const badPayloads = [
        '',
        'not json',
        'null',
        '[]',
        JSON.stringify({ enabled: false, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env } }),
        JSON.stringify({ enabled: true, config: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env } }),
        JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env, cwd: '/tmp' } }),
        JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env, env_vars: ['TOKEN'] } }),
        JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env, env_vars: 'TOKEN' } }),
        JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: entry.env, env_vars: {} } }),
        JSON.stringify({ enabled: true, transport: { type: 'stdio', command: entry.command, args: entry.args, env: { ARIQ_ANONYMOUS: '1', EXTRA: '1' } } }),
      ];
      for (const payload of badPayloads) {
        expect(parseCodexMcpGetJson(payload, entry)).toBe('not_verified');
      }
    });
  });

  it.skipIf(process.platform === 'win32')('doctor degrades safely with nextStep and never leaks raw garbled CLI stdout', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ariq-drift-'));
    roots.push(root);
    await manage({ action: 'install', host: 'claude', scope: 'project', root });
    const fakeCli = path.join(root, 'fake-claude');
    const canary = 'CANARY-RAW-CLI-OUTPUT-991';
    fs.writeFileSync(fakeCli, `#!/bin/sh\necho '${canary} completely redesigned format'\n`, { mode: 0o755 });
    const d = await manage({ action: 'doctor', host: 'claude', scope: 'project', root, hostCli: fakeCli });
    expect(d.ok).toBe(false);
    expect(d.effectiveHostView).toBe('not_verified');
    expect(d.nextStep).toMatch(/unrecognized output format/i);
    expect(JSON.stringify(d)).not.toContain(canary);
  });

  it('accepts legacy Windows backslash receipt keys across doctor, update, and uninstall, and rejects colliding keys', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ariq-legacy-win-receipt-'));
    roots.push(root);
    await manage({ action: 'install', host: 'codex', scope: 'project', root });

    const receiptPath = path.join(root, '.ariq-local', 'codex', 'receipt.json');
    const original = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const nestedKey = Object.keys(original.files).find((k) => k.includes('/'));
    expect(nestedKey).toBeDefined();

    // Rewrite nested POSIX key to legacy Windows backslash key
    const legacyFiles: Record<string, string> = {};
    for (const [k, v] of Object.entries(original.files as Record<string, string>)) {
      legacyFiles[k.replace(/\//g, '\\')] = v;
    }
    fs.writeFileSync(receiptPath, JSON.stringify({ ...original, files: legacyFiles }) + '\n');

    const doc = await manage({ action: 'doctor', host: 'codex', scope: 'project', root });
    expect(doc.skillInstalled).toBe('verified');
    expect(doc.localChecksOK).toBe(true);

    // Colliding duplicate key (both POSIX and backslash forms) must fail closed
    const collidingFiles = { ...legacyFiles, [nestedKey!]: original.files[nestedKey!] };
    fs.writeFileSync(receiptPath, JSON.stringify({ ...original, files: collidingFiles }) + '\n');
    const docCollide = await manage({ action: 'doctor', host: 'codex', scope: 'project', root });
    expect(docCollide.skillInstalled).not.toBe('verified');
    expect(docCollide.localChecksOK).toBe(false);

    // Unexpected __proto__ key in receipt must not be silently dropped
    const protoReceiptText = `{"type":"ariq-scoped-v1","createdDirs":[],"host":"codex","scope":"project","node":${JSON.stringify(original.node)},"files":{${Object.entries(legacyFiles).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',')},"__proto__":"bogus"},"runtimeHash":${JSON.stringify(original.runtimeHash)},"configHash":${JSON.stringify(original.configHash)},"configCreated":${JSON.stringify(original.configCreated)}}\n`;
    fs.writeFileSync(receiptPath, protoReceiptText);
    const docProto = await manage({ action: 'doctor', host: 'codex', scope: 'project', root });
    expect(docProto.skillInstalled).not.toBe('verified');
    expect(docProto.localChecksOK).toBe(false);

    // Restore non-colliding legacy backslash keys, verify update and uninstall succeed
    fs.writeFileSync(receiptPath, JSON.stringify({ ...original, files: legacyFiles }) + '\n');
    const upd = await manage({ action: 'update', host: 'codex', scope: 'project', root });
    expect(upd.ok).toBe(true);
    const updatedReceipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    expect(Object.keys(updatedReceipt.files).some((k) => k.includes('\\'))).toBe(false);

    fs.writeFileSync(receiptPath, JSON.stringify({ ...updatedReceipt, files: legacyFiles }) + '\n');
    const un = await manage({ action: 'uninstall', host: 'codex', scope: 'project', root });
    expect(un.ok).toBe(true);
  });
});
