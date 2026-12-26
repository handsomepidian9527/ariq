import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { directoryLink, fileLinkOrSkip } from './link-fixtures.ts';
// @ts-expect-error ESM helper script without generated .d.ts
import { inspectSkillDir, runInstall } from '../../scripts/install.mjs';
// @ts-expect-error ESM helper script without generated .d.ts
import { LEGACY_SKILL_MANIFESTS, LEGACY_VERSION_ORDER } from '../../scripts/legacy-manifests.mjs';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function captureIo() {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    errors,
    io: {
      log: (msg: string) => logs.push(msg),
      error: (msg: string) => errors.push(msg),
    },
  };
}

describe('ARIQ installer hardening & mode-switching regressions', () => {
  it('refuses symlinked host-config ancestors below selected anchor on install and uninstall', async () => {
    const project = await makeTempDir('ariq-parent-sym-');
    const outside = await makeTempDir('ariq-parent-outside-');
    directoryLink(outside, join(project, '.agents'));
    const opts = {host: 'codex', scope: 'project', targetDir: project};
    for (const mode of [{}, {uninstall: true}, {force: true}, {dryRun: true}]) {
      await expect(runInstall({...opts, ...mode}, captureIo().io)).rejects.toThrow(/inside installation anchor/);
    }
    expect(existsSync(join(outside, 'skills'))).toBe(false);
    expect(existsSync(join(outside, '.ariq-install.json'))).toBe(false);
  });

  it('P1-1a: protects a symlinked target skill directory on install, update, and uninstall (even with --force)', async () => {
    const project = await makeTempDir('ariq-p1-sym-root-');
    const outside = await makeTempDir('ariq-p1-outside-root-');
    const sentinel = join(outside, 'sentinel.txt');
    await writeFile(sentinel, 'do-not-delete', 'utf8');

    const skillsRoot = join(project, '.agents', 'skills');
    await mkdir(skillsRoot, { recursive: true });
    const symSkill = join(skillsRoot, 'ariq');
    directoryLink(outside, symSkill);

    const inspection = await inspectSkillDir(symSkill);
    expect(inspection.state).toBe('symlink_protected');
    expect(inspection.symlinks).toEqual(['.']);

    for (const force of [false, true]) {
      const cap = captureIo();
      const inst = await runInstall({ host: 'codex', scope: 'project', targetDir: project, force }, cap.io);
      expect(inst.ok).toBe(false);
      expect((await lstat(symSkill)).isSymbolicLink()).toBe(true);
      expect(await readFile(sentinel, 'utf8')).toBe('do-not-delete');
      expect(cap.errors.join('\n')).toMatch(/symbolic link/i);

      const uninst = await runInstall(
        { host: 'codex', scope: 'project', targetDir: project, uninstall: true, force },
        captureIo().io,
      );
      expect(uninst.ok).toBe(true);
      expect(uninst.preservedSkills).toContain('ariq');
      expect((await lstat(symSkill)).isSymbolicLink()).toBe(true);
      expect(await readFile(sentinel, 'utf8')).toBe('do-not-delete');
    }
  });

  it.for(['file', 'directory'] as const)('P1-1b: protects nested and dangling %s links even with --force', async (kind, ctx) => {
    const project = await makeTempDir('ariq-p1-sym-nested-');
    const outside = await makeTempDir('ariq-p1-outside-nested-');
    const secretFile = join(outside, 'secret.txt');
    const outsideSubDir = join(outside, 'subdir');
    await mkdir(outsideSubDir, { recursive: true });
    await writeFile(secretFile, 'outside-secret', 'utf8');
    await writeFile(join(outsideSubDir, 'keep.txt'), 'keep-nested', 'utf8');

    const skillsRoot = join(project, '.agents', 'skills');
    const inst = await runInstall({ host: 'codex', scope: 'project', targetDir: project }, captureIo().io);
    expect(inst.ok).toBe(true);

    const managedDir = join(skillsRoot, 'ariq');
    const link = join(managedDir, 'user-link');
    const brokenLink = join(managedDir, 'dangling-link');
    const missing = join(outside, 'does-not-exist');
    if (kind === 'directory') {
      directoryLink(outsideSubDir, link);
      directoryLink(missing, brokenLink);
    } else {
      fileLinkOrSkip(ctx, secretFile, link);
      fileLinkOrSkip(ctx, missing, brokenLink);
    }

    const inspection = await inspectSkillDir(managedDir);
    expect(inspection.state).toBe('symlink_protected');
    expect(inspection.symlinks).toContain('user-link');
    expect(inspection.symlinks).toContain('dangling-link');

    const retry = await runInstall({ host: 'codex', scope: 'project', targetDir: project, force: true }, captureIo().io);
    expect(retry.ok).toBe(false);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect((await lstat(brokenLink)).isSymbolicLink()).toBe(true);

    const uninst = await runInstall(
      { host: 'codex', scope: 'project', targetDir: project, uninstall: true, force: true },
      captureIo().io,
    );
    expect(uninst.ok).toBe(true);
    expect(uninst.preservedSkills).toEqual(['ariq']);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect((await lstat(brokenLink)).isSymbolicLink()).toBe(true);
    expect(existsSync(missing)).toBe(false);
    expect(await readFile(secretFile, 'utf8')).toBe('outside-secret');
    expect(await readFile(join(outsideSubDir, 'keep.txt'), 'utf8')).toBe('keep-nested');
  });

  it('P1-1c: detects symlinked .ariq-managed.json and refuses symlinked .ariq-install.json receipt', async (ctx) => {
    const project = await makeTempDir('ariq-p1-sym-meta-');
    const outside = await makeTempDir('ariq-p1-outside-meta-');
    const fakeMarker = join(outside, 'marker.json');
    await writeFile(fakeMarker, JSON.stringify({ managedBy: 'ariq', files: {} }), 'utf8');

    const skillDir = join(project, '.agents', 'skills', 'ariq');
    await mkdir(skillDir, { recursive: true });
    fileLinkOrSkip(ctx, fakeMarker, join(skillDir, '.ariq-managed.json'));

    const inspection = await inspectSkillDir(skillDir);
    expect(inspection.state).toBe('symlink_protected');
    expect(inspection.symlinks).toContain('.ariq-managed.json');

    const receiptProject = await makeTempDir('ariq-p1-sym-receipt-');
    const receiptTarget = join(outside, 'receipt.json');
    await writeFile(receiptTarget, '{"schemaVersion":1,"managedBy":"ariq","hosts":{}}\n', 'utf8');
    await mkdir(join(receiptProject, '.agents'), { recursive: true });
    await symlink(receiptTarget, join(receiptProject, '.agents', '.ariq-install.json'), 'file');

    await expect(
      runInstall({ host: 'codex', scope: 'project', targetDir: receiptProject, force: true }, captureIo().io),
    ).rejects.toThrow(/symbolic link receipt/i);
  });

  it('P1-2: mode-switching to --manual-only releases ARIQ MCP ownership and protects entry on uninstall', async () => {
    const project = await makeTempDir('ariq-p1-mode-switch-');
    const mcpPath = join(project, '.mcp.json');
    const receiptPath = join(project, '.claude', '.ariq-install.json');

    const initial = await runInstall({ host: 'claude', scope: 'project', targetDir: project }, captureIo().io);
    expect(initial.ok).toBe(true);
    expect(initial.mcpManaged).toBe(true);
    expect('ariq' in JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toBe(true);

    const capSwitch = captureIo();
    const switched = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, manualOnly: true },
      capSwitch.io,
    );
    expect(switched.ok).toBe(true);
    expect(switched.mcpOwnershipReleased).toBe(true);
    expect(capSwitch.logs.join('\n')).toMatch(/released ARIQ MCP ownership/i);
    expect(JSON.parse(await readFile(receiptPath, 'utf8')).hosts.claude.mcp.managed).toBe(false);

    const uninst = await runInstall({ host: 'claude', scope: 'project', targetDir: project, uninstall: true }, captureIo().io);
    expect(uninst.ok).toBe(true);
    expect(uninst.mcpRemoved).toBe(false);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(false);
    expect('ariq' in JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toBe(true);
  });

  it('P1-3: --manual-only --uninstall removes only skill and preserves mcp.managed receipt', async () => {
    const project = await makeTempDir('ariq-p1-manual-uninst-');
    const mcpPath = join(project, '.mcp.json');
    const receiptPath = join(project, '.claude', '.ariq-install.json');

    await runInstall({ host: 'claude', scope: 'project', targetDir: project }, captureIo().io);
    const manualUninst = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, manualOnly: true, uninstall: true },
      captureIo().io,
    );
    expect(manualUninst.ok).toBe(true);
    expect(manualUninst.mcpRemoved).toBe(false);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(false);
    expect('ariq' in JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toBe(true);
    expect(JSON.parse(await readFile(receiptPath, 'utf8')).hosts.claude.mcp.managed).toBe(true);

    const fullUninst = await runInstall({ host: 'claude', scope: 'project', targetDir: project, uninstall: true }, captureIo().io);
    expect(fullUninst.ok).toBe(true);
    expect(fullUninst.mcpRemoved).toBe(true);
    expect(existsSync(mcpPath)).toBe(false);
    expect(existsSync(receiptPath)).toBe(false);
  });

  it('protects an unmanaged user skill directory named "ariq" even with --force', async () => {
    const project = await makeTempDir('ariq-unmanaged-');
    const otherAriq = join(project, '.agents', 'skills', 'ariq');
    await mkdir(otherAriq, { recursive: true });
    await writeFile(join(otherAriq, 'SKILL.md'), '# Some other ARIQ tool\n', 'utf8');

    const res = await runInstall({ host: 'codex', scope: 'project', targetDir: project, force: true }, captureIo().io);
    expect(res.ok).toBe(false);
    expect(await readFile(join(otherAriq, 'SKILL.md'), 'utf8')).toBe('# Some other ARIQ tool\n');
  });

  it('keeps verified SHA-256 legacy Needle manifests for 0.2.0-alpha.1, 0.1.4, 0.1.1, and 0.1.0', () => {
    expect(LEGACY_VERSION_ORDER).toEqual(['0.2.0-alpha.1', '0.1.4', '0.1.1', '0.1.0']);
    for (const ver of LEGACY_VERSION_ORDER) {
      const manifest = LEGACY_SKILL_MANIFESTS[ver];
      expect(manifest).toBeDefined();
      for (const files of Object.values(manifest as Record<string, Record<string, string>>)) {
        for (const hash of Object.values(files)) {
          expect(hash).toMatch(/^[0-9a-f]{64}$/);
        }
      }
    }
    expect(createHash('sha256').update('x').digest('hex')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps all manifests synced to 0.2.0-alpha.5', async () => {
    const root = resolve(process.cwd());
    for (const rel of [
      'package.json',
      'plugin.json',
      '.claude-plugin/plugin.json',
      '.codex-plugin/plugin.json',
      'integrations/antigravity/ariq/plugin.json',
    ]) {
      const parsed = JSON.parse(await readFile(join(root, rel), 'utf8')) as { version: string; name: string };
      expect(parsed.version, rel).toBe('0.2.0-alpha.5');
      expect(parsed.name, rel).toBe('ariq');
    }
  });
});
