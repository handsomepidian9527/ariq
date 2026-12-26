import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { directoryLink } from './link-fixtures.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM helper script without generated .d.ts
import { detectLegacyNeedleInstall, inspectLegacyNeedleSkillDir, runInstall } from '../../scripts/install.mjs';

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

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(rec[k])}`).join(',')}}`;
}

function captureIo() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) } };
}

async function seedLegacyManagedNeedle(project: string, host: 'claude' | 'codex' = 'claude', extraModify = false) {
  const skillsRoot = join(project, host === 'claude' ? '.claude' : '.agents', 'skills');
  const needleDir = join(skillsRoot, 'needle');
  await mkdir(needleDir, { recursive: true });
  const originalContent = '# Legacy Needle\n';
  await writeFile(join(needleDir, 'SKILL.md'), extraModify ? '# Modified Needle\n' : originalContent, 'utf8');
  await writeFile(
    join(needleDir, '.needle-managed.json'),
    JSON.stringify({
      schemaVersion: 1,
      managedBy: 'needle-mcp',
      skill: 'needle',
      version: '0.2.0-alpha.1',
      files: { 'SKILL.md': sha256(originalContent) },
    }),
    'utf8',
  );

  const serverEntry = {
    command: 'node',
    args: ['/opt/needle/dist/server.mjs'],
    env: { NEEDLE_DEFAULT_DEPTH: 'standard', NEEDLE_ANONYMOUS: '1' },
  };
  const mcpPath = join(project, '.mcp.json');
  if (host === 'claude') {
    await writeFile(mcpPath, JSON.stringify({ mcpServers: { needle: serverEntry, keepMe: { command: 'stay' } } }), 'utf8');
    await writeFile(
      join(project, '.claude', '.needle-install.json'),
      JSON.stringify({
        schemaVersion: 1,
        managedBy: 'needle-mcp',
        hosts: {
          claude: {
            scope: 'project',
            version: '0.2.0-alpha.1',
            manualOnly: false,
            skillsDir: skillsRoot,
            installedSkills: ['needle'],
            mcp: {
              managed: true,
              configPath: mcpPath,
              serverName: 'needle',
              createdConfigFile: false,
              entrySha256: sha256(stableStringify(serverEntry)),
            },
          },
        },
      }),
      'utf8',
    );
  }
  return { skillsRoot, needleDir, mcpPath };
}

describe('ARIQ safe legacy Needle detection & migration', () => {
  it('detects legacy Needle without mutating it on default install', async () => {
    const project = await makeTempDir('ariq-detect-legacy-');
    const { needleDir, mcpPath } = await seedLegacyManagedNeedle(project, 'claude');

    const detected = await detectLegacyNeedleInstall({ host: 'claude', scope: 'project', targetDir: project });
    expect(detected.detected).toBe(true);
    expect(detected.skills.map((s: { name: string }) => s.name)).toEqual(['needle']);
    expect(detected.hasLegacyMcpEntry).toBe(true);

    const cap = captureIo();
    const res = await runInstall({ host: 'claude', scope: 'project', targetDir: project }, cap.io);
    expect(res.ok).toBe(true);
    expect(res.legacyNeedleDetected).toBe(true);
    expect(res.migratedFromNeedle).toBe(false);
    expect(existsSync(needleDir)).toBe(true);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(true);
    const mcp = JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers;
    expect('needle' in mcp).toBe(true);
    expect('ariq' in mcp).toBe(true);
    expect('keepMe' in mcp).toBe(true);
    expect(cap.logs.join('\n')).toContain('--migrate-needle --dry-run');
  });

  it('previews safe cleanup on --migrate-needle --dry-run without modifying files', async () => {
    const project = await makeTempDir('ariq-migrate-dry-');
    const { needleDir, mcpPath } = await seedLegacyManagedNeedle(project, 'claude');

    const cap = captureIo();
    const res = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true, dryRun: true },
      cap.io,
    );
    expect(res.ok).toBe(true);
    expect(res.removedLegacyNeedleSkills).toEqual(['needle']);
    expect(res.removedLegacyNeedleMcp).toBe(true);
    expect(existsSync(needleDir)).toBe(true);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(false);
    expect('needle' in JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toBe(true);
    expect(cap.logs.join('\n')).toContain('[dry-run] remove verified legacy Needle');
  });

  it('migrates verified unmodified .needle-managed.json skills and Needle-owned MCP entry cleanly', async () => {
    const project = await makeTempDir('ariq-migrate-clean-');
    const { needleDir, mcpPath } = await seedLegacyManagedNeedle(project, 'claude');

    const res = await runInstall({ host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true }, captureIo().io);
    expect(res.ok).toBe(true);
    expect(res.migratedFromNeedle).toBe(true);
    expect(res.removedLegacyNeedleSkills).toEqual(['needle']);
    expect(res.removedLegacyNeedleMcp).toBe(true);
    expect(existsSync(needleDir)).toBe(false);
    expect(existsSync(join(project, '.claude', '.needle-install.json'))).toBe(false);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(true);
    const mcp = JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers;
    expect('needle' in mcp).toBe(false);
    expect('ariq' in mcp).toBe(true);
    expect('keepMe' in mcp).toBe(true);
  });

  it('migrates unmodified manifest-only legacy Needle skill and matching default MCP entry without receipt', async () => {
    const project = await makeTempDir('ariq-migrate-manifest-');
    const skillsRoot = join(project, '.claude', 'skills');
    const needleDir = join(skillsRoot, 'needle');
    await mkdir(needleDir, { recursive: true });
    const body = '# Legacy Needle v0.1.0\n';
    await writeFile(join(needleDir, 'SKILL.md'), body, 'utf8');
    const mcpPath = join(project, '.mcp.json');
    await writeFile(
      mcpPath,
      JSON.stringify({
        mcpServers: {
          needle: { command: 'node', args: ['/opt/old/dist/server.mjs'], env: { NEEDLE_DEFAULT_DEPTH: 'standard' } },
          other: { command: 'keep' },
        },
      }),
      'utf8',
    );
    const fakeManifests = { '0.1.0': { needle: { 'SKILL.md': sha256(body) } } };
    expect((await inspectLegacyNeedleSkillDir(needleDir, 'needle', { legacyManifests: fakeManifests })).state).toBe(
      'legacy_needle_manifest_clean',
    );

    const res = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true, legacyManifests: fakeManifests },
      captureIo().io,
    );
    expect(res.ok).toBe(true);
    expect(res.removedLegacyNeedleSkills).toEqual(['needle']);
    expect(res.removedLegacyNeedleMcp).toBe(true);
    expect(existsSync(needleDir)).toBe(false);
    const mcp = JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers;
    expect('needle' in mcp).toBe(false);
    expect('other' in mcp).toBe(true);
    expect('ariq' in mcp).toBe(true);
  });

  it('preserves modified Needle-managed skill without --force, and removes it with --force', async () => {
    const project = await makeTempDir('ariq-migrate-mod-');
    const { needleDir } = await seedLegacyManagedNeedle(project, 'claude', true);

    const r1 = await runInstall({ host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true }, captureIo().io);
    expect(r1.ok).toBe(true);
    expect(r1.preservedLegacyNeedleSkills).toEqual(['needle']);
    expect(existsSync(needleDir)).toBe(true);

    const r2 = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true, force: true },
      captureIo().io,
    );
    expect(r2.ok).toBe(true);
    expect(r2.removedLegacyNeedleSkills).toEqual(['needle']);
    expect(existsSync(needleDir)).toBe(false);
  });

  it('never deletes symlinked, unmanaged needle dirs, or customized MCP entries even with --force', async () => {
    const project = await makeTempDir('ariq-migrate-protect-');
    const outside = await makeTempDir('ariq-migrate-outside-');
    const sentinel = join(outside, 'keep.txt');
    await writeFile(sentinel, 'do-not-delete', 'utf8');

    const skillsRoot = join(project, '.claude', 'skills');
    await mkdir(skillsRoot, { recursive: true });
    directoryLink(outside, join(skillsRoot, 'needle'));
    const unmanaged = join(skillsRoot, 'needle-search');
    await mkdir(unmanaged, { recursive: true });
    await writeFile(join(unmanaged, 'SKILL.md'), '# Unrelated tool\n', 'utf8');

    const mcpPath = join(project, '.mcp.json');
    await writeFile(
      mcpPath,
      JSON.stringify({ mcpServers: { needle: { command: 'custom-binary', args: ['--stay'] } } }),
      'utf8',
    );

    const res = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, migrateNeedle: true, force: true },
      captureIo().io,
    );
    expect(res.ok).toBe(true);
    expect(res.preservedLegacyNeedleSkills).toEqual(['needle', 'needle-search']);
    expect(res.preservedLegacyNeedleMcp).toBe(true);
    expect((await lstat(join(skillsRoot, 'needle'))).isSymbolicLink()).toBe(true);
    expect(await readFile(sentinel, 'utf8')).toBe('do-not-delete');
    expect(await readFile(join(unmanaged, 'SKILL.md'), 'utf8')).toBe('# Unrelated tool\n');
    expect(JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers.needle.command).toBe('custom-binary');
  });
});
