import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
import type { RepositorySource } from '../../src/application/ports/repository-source.ts';
import { readFile as readRepoFile } from '../../src/application/read-file.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { DEFAULT_SESSION_TTL_MS, SessionStore } from '../../src/application/session-store.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { formatLineNumberedSlice } from '../../src/domain/evidence.ts';
// @ts-expect-error ESM helper script without generated .d.ts
import { inspectSkillDir, runInstall } from '../../scripts/install.mjs';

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

const silentIo = { log: () => {}, error: () => {} };

function makeTimedFakeSource(opts: {
  advance: (ms: number) => void;
  fileText?: string;
  fileTruncated?: boolean;
}): RepositorySource {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const text = opts.fileText ?? 'line 1\nline 2\nline 3\n';
  return {
    isAuthenticated: true,
    authMode: 'authenticated',
    search: async () => {
      opts.advance(500);
      return [
        {
          name: 'acme/demo',
          url: 'https://github.com/acme/demo',
          description: 'Demo',
          stars: 10,
          pushedAt: '2026-12-10T00:00:00Z',
          license: 'MIT',
          topics: [],
          archived: false,
          language: 'TypeScript',
          defaultBranch: 'main',
        },
      ];
    },
    repository: async () => {
      opts.advance(500);
      return {
        name: 'acme/demo',
        url: 'https://github.com/acme/demo',
        description: 'Demo',
        stars: 10,
        pushedAt: '2026-12-10T00:00:00Z',
        license: 'MIT',
        topics: [],
        archived: false,
        language: 'TypeScript',
        defaultBranch: 'main',
        openIssuesAndPrs: 0,
      };
    },
    resolveCommitSha: async () => sha,
    activity: async () => {
      opts.advance(300);
      return { commitsLast90Days: 5, latestRelease: null, openIssuesAndPrs: 0 };
    },
    readme: async () => null,
    tree: async () => ({ entries: [{ path: 'src/a.ts', type: 'blob', size: 100 }], truncated: false }),
    file: async () => {
      opts.advance(400);
      return {
        kind: 'text',
        text,
        sizeBytes: opts.fileTruncated ? 99_999 : Buffer.byteLength(text, 'utf8'),
        truncated: Boolean(opts.fileTruncated),
      };
    },
    ciRuns: async () => [],
    searchCode: async () => ({ mode: 'github_code_search', matches: [], totalCount: 0 }),
  };
}

describe('ARIQ v0.1.2 regressions', () => {
  it('P0-1: refuses to overwrite/delete unmanaged or modified skill directories without --force', async () => {
    const project = await makeTempDir('ariq-p0-skill-');
    const customSkillDir = join(project, '.agents', 'skills', 'ariq');
    await mkdir(customSkillDir, { recursive: true });
    const customFile = join(customSkillDir, 'CUSTOM.md');
    await writeFile(customFile, 'user-owned content', 'utf8');

    // Install must abort cleanly without touching user files.
    const installAttempt = await runInstall(
      { host: 'codex', scope: 'project', targetDir: project },
      silentIo,
    );
    expect(installAttempt.ok).toBe(false);
    expect(await readFile(customFile, 'utf8')).toBe('user-owned content');
    expect(existsSync(join(project, '.agents', '.ariq-install.json'))).toBe(false);
    expect(existsSync(join(customSkillDir, '.ariq-managed.json'))).toBe(false);

    // Uninstall must also preserve unmanaged skill dir.
    const uninstallUnmanaged = await runInstall(
      { host: 'codex', scope: 'project', targetDir: project, uninstall: true },
      silentIo,
    );
    expect(uninstallUnmanaged.ok).toBe(true);
    expect(uninstallUnmanaged.preservedSkills).toContain('ariq');
    expect(await readFile(customFile, 'utf8')).toBe('user-owned content');

    // Clean install in a fresh directory writes markers & supports clean update.
    const cleanProject = await makeTempDir('ariq-p0-clean-');
    const first = await runInstall(
      { host: 'codex', scope: 'project', targetDir: cleanProject },
      silentIo,
    );
    expect(first.ok).toBe(true);
    const installedDir = join(cleanProject, '.agents', 'skills', 'ariq');
    expect((await inspectSkillDir(installedDir)).state).toBe('managed_clean');

    const update = await runInstall(
      { host: 'codex', scope: 'project', targetDir: cleanProject },
      silentIo,
    );
    expect(update.ok).toBe(true);

    // User edits a managed skill file -> both update and uninstall must protect it.
    const skillMd = join(installedDir, 'SKILL.md');
    await writeFile(skillMd, `${await readFile(skillMd, 'utf8')}\n# User custom note\n`, 'utf8');
    expect((await inspectSkillDir(installedDir)).state).toBe('managed_modified');

    const blockedUpdate = await runInstall(
      { host: 'codex', scope: 'project', targetDir: cleanProject },
      silentIo,
    );
    expect(blockedUpdate.ok).toBe(false);
    expect(await readFile(skillMd, 'utf8')).toContain('# User custom note');

    const blockedUninstall = await runInstall(
      { host: 'codex', scope: 'project', targetDir: cleanProject, uninstall: true },
      silentIo,
    );
    expect(blockedUninstall.ok).toBe(true);
    expect(blockedUninstall.preservedSkills).toContain('ariq');
    expect(await readFile(skillMd, 'utf8')).toContain('# User custom note');
    expect(blockedUninstall.removedSkills).toEqual([]);
    expect(existsSync(join(cleanProject, '.agents', '.ariq-install.json'))).toBe(true);
  });

  it('P0-2: Claude --manual-only install/uninstall never touches pre-existing user MCP config', async () => {
    const project = await makeTempDir('ariq-p0-claude-manual-');
    const mcpPath = join(project, '.mcp.json');
    const userMcp = {
      mcpServers: {
        ariq: { command: 'custom-user-ariq', args: ['--keep-me'] },
        other: { command: 'other-server', args: [] },
      },
    };
    await writeFile(mcpPath, `${JSON.stringify(userMcp, null, 2)}\n`, 'utf8');

    // Manual-only install must succeed without touching .mcp.json.
    const installRes = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, manualOnly: true },
      silentIo,
    );
    expect(installRes.ok).toBe(true);
    expect(installRes.mcpManaged).toBe(false);
    expect(JSON.parse(await readFile(mcpPath, 'utf8'))).toEqual(userMcp);

    // Uninstall after --manual-only must remove ARIQ skills and KEEP user's "ariq" MCP entry!
    const uninstallRes = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, uninstall: true },
      silentIo,
    );
    expect(uninstallRes.ok).toBe(true);
    expect(uninstallRes.mcpRemoved).toBe(false);
    expect(JSON.parse(await readFile(mcpPath, 'utf8'))).toEqual(userMcp);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(false);

    // Non-manual install must REFUSE to overwrite pre-existing user "ariq" MCP entry.
    const conflictInstall = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project },
      silentIo,
    );
    expect(conflictInstall.ok).toBe(false);
    expect(JSON.parse(await readFile(mcpPath, 'utf8'))).toEqual(userMcp);
    expect(existsSync(join(project, '.claude', 'skills', 'ariq'))).toBe(false);
  });

  it('P0-2b: Claude managed MCP entry is removed cleanly when untouched and preserved when user-edited', async () => {
    const project = await makeTempDir('ariq-p0-claude-owned-');
    const mcpPath = join(project, '.mcp.json');
    await writeFile(mcpPath, `${JSON.stringify({ mcpServers: { keep: { command: 'keep' } } }, null, 2)}\n`, 'utf8');

    const inst = await runInstall({ host: 'claude', scope: 'project', targetDir: project }, silentIo);
    expect(inst.ok).toBe(true);
    expect(inst.mcpManaged).toBe(true);
    expect('ariq' in JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toBe(true);

    // Untouched managed entry gets removed, leaving "keep" intact.
    const uninst = await runInstall({ host: 'claude', scope: 'project', targetDir: project, uninstall: true }, silentIo);
    expect(uninst.mcpRemoved).toBe(true);
    expect(JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers).toEqual({ keep: { command: 'keep' } });

    // Re-install, then user edits "ariq" entry -> uninstall preserves user edit!
    await runInstall({ host: 'claude', scope: 'project', targetDir: project }, silentIo);
    const edited = JSON.parse(await readFile(mcpPath, 'utf8'));
    edited.mcpServers.ariq.env = { ARIQ_DEFAULT_DEPTH: 'deep', CUSTOM: '1' };
    await writeFile(mcpPath, `${JSON.stringify(edited, null, 2)}\n`, 'utf8');

    const uninstEdited = await runInstall(
      { host: 'claude', scope: 'project', targetDir: project, uninstall: true },
      silentIo,
    );
    expect(uninstEdited.mcpPreserved).toBe(true);
    expect(JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers.ariq.env.CUSTOM).toBe('1');
  });

  it('P1-3: separates active research time from user wait time and respects session TTL (fake clock)', async () => {
    let now = 1_000_000;
    const advance = (ms: number) => {
      now += ms;
    };
    const store = new SessionStore(() => now, DEFAULT_SESSION_TTL_MS);
    const source = makeTimedFakeSource({ advance });

    // Turn 1: active research runs for 500ms.
    const b1 = store.getOrCreate({ sessionId: 'interview-1', depth: 'standard' });
    const t1 = await searchRepos({ source, budget: b1 }, { queries: ['ai game'] });
    expect(t1.budget.used.activeResearchMs).toBe(500);
    expect(t1.budget.used.requestsMade).toBe(1);

    // Simulate user thinking / waiting 2 minutes (120s >> 45s maxDurationMs, < 30m TTL).
    advance(120_000);

    // Turn 2: MUST succeed (not falsely time out!), keep accumulated requests, and count only active time.
    const b2 = store.getOrCreate({ sessionId: 'interview-1', depth: 'standard' });
    expect(b2).toBe(b1);
    const t2 = await inspectRepo({ source, budget: b2 }, { repo: 'acme/demo' });
    expect(t2.status).toBe('ok');
    expect(t2.budget.used.requestsMade).toBe(6); // 1 (search) + 5 (repo + resolveSha + activity + tree + ciRuns)
    expect(t2.budget.used.deepInspects).toBe(1);
    expect(t2.budget.used.activeResearchMs).toBe(1_300); // 500 + 500 + 300 active ms
    expect(t2.budget.used.sessionAgeMs).toBe(121_300);
    expect(t2.budget.exceededReasons).not.toContain('maxDurationMs');

    // Active execution exceeding maxDurationMs (45s) MUST still trigger maxDurationMs!
    const slowTracker = new BudgetTracker('standard', DEPTH_PRESETS.standard, () => now);
    await slowTracker.withActiveSpan(async () => {
      advance(46_000);
    });
    expect(slowTracker.isTimeExceeded()).toBe(true);
    expect(slowTracker.snapshot().exceededReasons).toContain('maxDurationMs');

    // Idle wait past SESSION_TTL_MS (30m + 1m) MUST expire the session and issue a fresh tracker.
    advance(DEFAULT_SESSION_TTL_MS + 60_000);
    const fresh = store.getOrCreate({ sessionId: 'interview-1', depth: 'standard' });
    expect(fresh).not.toBe(b1);
    expect(fresh.snapshot().used.requestsMade).toBe(0);
    expect(fresh.snapshot().used.deepInspects).toBe(0);
  });

  it('P1-4: formatLineNumberedSlice and readFile explicitly report out-of-range instead of clamping to last line', async () => {
    const sample = 'alpha\nbeta\ngamma\n';
    const beyond = formatLineNumberedSlice(sample, 10, 20);
    expect(beyond.ok).toBe(false);
    expect(beyond.outOfRange).toBe(true);
    if (!beyond.ok) {
      expect(beyond.totalLines).toBe(3);
      expect(beyond.reason).toMatch(/out of range/i);
    }

    const reversed = formatLineNumberedSlice(sample, 3, 2);
    expect(reversed.ok).toBe(false);
    expect(reversed.outOfRange).toBe(true);

    const zeroStart = formatLineNumberedSlice(sample, 0, 2);
    expect(zeroStart.ok).toBe(false);
    expect(zeroStart.outOfRange).toBe(true);

    const emptyReq = formatLineNumberedSlice('', 1, 5);
    expect(emptyReq.ok).toBe(false);
    expect(emptyReq.outOfRange).toBe(true);

    const clampedEnd = formatLineNumberedSlice(sample, 2, 10);
    expect(clampedEnd.ok).toBe(true);
    if (clampedEnd.ok) {
      expect(clampedEnd.startLine).toBe(2);
      expect(clampedEnd.endLine).toBe(3);
      expect(clampedEnd.clampedEndLine).toBe(true);
      expect(clampedEnd.numberedText).toBe('2 | beta\n3 | gamma');
    }

    // End-to-end readFile verification (no misleading content or permalink on out_of_range)
    const source = makeTimedFakeSource({ advance: () => {}, fileText: sample, fileTruncated: true });
    const budget = new BudgetTracker('standard', DEPTH_PRESETS.standard);
    const res = await readRepoFile({ source, budget }, { repo: 'acme/demo', path: 'src/a.ts', startLine: 50, endLine: 60 });
    expect(res.status).toBe('out_of_range');
    expect(res.outOfRange).toBe(true);
    expect(res.content).toBeNull();
    expect(res.permalink).toBeNull();
    expect(res.evidenceType).toBe('unknown');
    expect(res.note).toMatch(/truncated/i);
    expect(res.gaps.some((g) => /out of range/i.test(g))).toBe(true);
  });

  it('P1-5 & P1-6: clean check order builds before tests, and package/lockfile/manifest versions match 0.1.2', async () => {
    const root = resolve(process.cwd());
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
      version: string;
      scripts: { check: string };
    };
    const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')) as {
      version: string;
      packages: Record<string, { version?: string }>;
    };
    const plugin = JSON.parse(await readFile(join(root, 'plugin.json'), 'utf8')) as { version: string };
    const claudePlugin = JSON.parse(await readFile(join(root, '.claude-plugin/plugin.json'), 'utf8')) as {
      version: string;
    };
    const codexPlugin = JSON.parse(await readFile(join(root, '.codex-plugin/plugin.json'), 'utf8')) as {
      version: string;
    };
    const agyPlugin = JSON.parse(
      await readFile(join(root, 'integrations/antigravity/ariq/plugin.json'), 'utf8'),
    ) as { version: string };
    const mainTs = await readFile(join(root, 'src/main.ts'), 'utf8');

    const checkCmd = pkg.scripts.check;
    expect(checkCmd.indexOf('npm run build')).toBeGreaterThan(-1);
    expect(checkCmd.indexOf('npm test')).toBeGreaterThan(checkCmd.indexOf('npm run build'));

    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages['']?.version).toBe(pkg.version);
    expect(plugin.version).toBe(pkg.version);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(codexPlugin.version).toBe(pkg.version);
    expect(agyPlugin.version).toBe(pkg.version);
    expect(mainTs).toContain(`const VERSION = '${pkg.version}';`);
  });
});
