#!/usr/bin/env node
/**
 * Cross-platform ARIQ installer/uninstaller with source ownership tracking,
 * symbolic-link protection, explicit mode-switching semantics, and safe
 * opt-in migration from legacy Needle installs (`--migrate-needle`).
 * Supports: --host antigravity|claude|codex, --scope project|user,
 *           --manual-only, --migrate-needle, --uninstall, --dry-run, --force
 *
 * Safety guarantees:
 * - Writes `.ariq-managed.json` (per-file SHA-256 manifest) inside the installed `ariq` skill directory.
 * - Writes `.ariq-install.json` (host ownership receipt) in the parent config dir (never injects non-standard keys into .mcp.json).
 * - Never follows or deletes symbolic links (target dir or nested entries, including broken symlinks and symlinked markers/receipts) — even with `--force`.
 * - Never overwrites or deletes unmanaged user skill directories (including any other tool named `ariq` or `needle`) or unmanaged MCP entries — even with `--force`.
 * - `--force` applies ONLY to locally edited ARIQ-managed items (or locally edited Needle-managed items when `--migrate-needle` is passed).
 * - Safe legacy Needle detection & migration:
 *     * Without `--migrate-needle`: installs `ariq` safely, NEVER alters legacy Needle files or `"needle"` MCP entries, and reports detected legacy Needle artifacts with migration instructions.
 *     * With `--migrate-needle`: removes ONLY verified unmodified Needle-owned skills (`.needle-managed.json` with `managedBy: "needle-mcp"` or exact SHA-256 manifest match for v0.1.0/v0.1.1/v0.1.4/v0.2.0-alpha.1) and verified Needle-owned `"needle"` Claude MCP entries. Symlinks, unmanaged directories, and customized MCP entries are always preserved with warnings.
 * - Mode-switching semantics (Claude MCP config):
 *     * Normal install              -> manages `ariq` skill + Claude `"ariq"` MCP entry (`mcp.managed = true`).
 *     * `--manual-only` install     -> manages `ariq` skill ONLY; leaves MCP config untouched and releases prior ARIQ MCP ownership (`mcp.managed = false`).
 *     * `--manual-only --uninstall` -> removes unmodified ARIQ-owned skill ONLY; never reads or mutates MCP config (preserves prior `mcp.managed` record if present).
 *     * Normal `--uninstall`        -> removes unmodified ARIQ-owned skill and removes ARIQ-owned `"ariq"` MCP entry ONLY when `mcp.managed === true`.
 */

import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEGACY_NEEDLE_SKILL_NAMES,
  LEGACY_SKILL_MANIFESTS,
  LEGACY_VERSION_ORDER,
} from './legacy-manifests.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANAGED_BY = 'ariq';
const SKILL_MARKER = '.ariq-managed.json';
const RECEIPT_FILENAME = '.ariq-install.json';
const SCHEMA_VERSION = 1;

const LEGACY_MANAGED_BY = 'needle-mcp';
const LEGACY_SKILL_MARKER = '.needle-managed.json';
const LEGACY_RECEIPT_FILENAME = '.needle-install.json';

export const SKILL_NAMES = ['ariq'];
export { LEGACY_NEEDLE_SKILL_NAMES };

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function hashJsonValue(value) {
  return sha256(stableStringify(value));
}

async function readAriqVersion() {
  try {
    const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fallback handled below
  }
  return '0.0.0';
}

export function parseArgs(argv) {
  const opts = {
    host: null,
    scope: 'project',
    targetDir: process.cwd(),
    manualOnly: false,
    migrateNeedle: false,
    uninstall: false,
    dryRun: false,
    force: false,
    homeDir: homedir(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['--host', '--scope', '--target'].includes(arg) &&
        (typeof argv[i + 1] !== 'string' || !argv[i + 1].trim() || argv[i + 1].startsWith('-'))) {
      throw new Error(`Missing value for ${arg}. No changes made.`);
    }
    if (arg === '--host') opts.host = argv[++i];
    else if (arg === '--scope') opts.scope = argv[++i];
    else if (arg === '--target') opts.targetDir = resolve(argv[++i]);
    else if (arg === '--manual-only') opts.manualOnly = true;
    else if (arg === '--migrate-needle') opts.migrateNeedle = true;
    else if (arg === '--uninstall') opts.uninstall = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--help' || arg === '-h') {
      return { ...opts, help: true };
    } else {
      throw new Error('Unknown installer argument. No changes made; use --help for supported options.');
    }
  }
  if (!['antigravity', 'claude', 'codex'].includes(opts.host)) {
    throw new Error('--host must be one of: antigravity, claude, codex');
  }
  if (!['project', 'user'].includes(opts.scope)) {
    throw new Error('--scope must be one of: project, user');
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node scripts/install.mjs --host <antigravity|claude|codex> [options]

Options:
  --scope <project|user>   Installation scope (default: project)
  --target <dir>           Project root directory for --scope project (default: cwd)
  --manual-only            Skills-only mode (never writes or alters MCP config)
  --migrate-needle         Safely remove verified legacy Needle skills (and verified Needle-owned
                           Claude "needle" MCP entry) while installing ARIQ
  --uninstall              Remove ARIQ-owned skill (and ARIQ-owned Claude MCP entry unless --manual-only)
  --force                  Override conflict protection for locally modified ARIQ-managed items
                           (or locally modified Needle-managed items when combined with --migrate-needle).
                           Never deletes/follows symlinks, unmanaged skill dirs, or unmanaged MCP entries.
  --dry-run                Print planned actions without writing files

Mode Switching & Ownership Semantics (Claude MCP config):
  normal install                   Installs/updates "ariq" skill and writes Claude "ariq" MCP entry (mcp.managed = true).
  --manual-only install            Installs/updates "ariq" skill ONLY; leaves MCP config untouched. If a prior
                                   normal install owned MCP, ownership is released (mcp.managed = false)
                                   and the existing "ariq" entry becomes user-managed.
  --manual-only --uninstall        Removes unmodified ARIQ-owned skill ONLY; never reads or modifies
                                   MCP config regardless of receipt state (preserves prior mcp.managed record).
  normal --uninstall               Removes unmodified ARIQ-owned skill and removes "ariq" MCP entry
                                   ONLY when mcp.managed === true (leaves user/released entries intact).

Legacy Needle Recognition & Migration:
  - Default installs detect legacy Needle artifacts (skills, .needle-install.json, Claude "needle" MCP entry)
    and leave them untouched, printing a migration hint.
  - Pass --migrate-needle --dry-run to preview safe cleanup before running --migrate-needle.
  - Unmodified legacy Needle v0.1.0 / v0.1.1 / v0.1.4 / v0.2.0-alpha.1 skills and .needle-managed.json
    skills are removed safely. Symlinks, unmanaged dirs, and customized MCP entries are always preserved.
`);
}

export function skillsTargetDir(opts) {
  const home = opts.homeDir ?? homedir();
  if (opts.host === 'claude') {
    return opts.scope === 'user' ? join(home, '.claude', 'skills') : join(opts.targetDir, '.claude', 'skills');
  }
  if (opts.host === 'codex') {
    return opts.scope === 'user' ? join(home, '.codex', 'skills') : join(opts.targetDir, '.agents', 'skills');
  }
  return opts.scope === 'user'
    ? join(home, '.gemini', 'config', 'skills')
    : join(opts.targetDir, '.agents', 'skills');
}

export function claudeMcpConfigPath(opts) {
  const home = opts.homeDir ?? homedir();
  return opts.scope === 'user' ? join(home, '.claude.json') : join(opts.targetDir, '.mcp.json');
}

export function receiptPathFor(opts) {
  return join(dirname(skillsTargetDir(opts)), RECEIPT_FILENAME);
}

export function legacyReceiptPathFor(opts) {
  return join(dirname(skillsTargetDir(opts)), LEGACY_RECEIPT_FILENAME);
}

/**
 * Recursively scans a skill directory WITHOUT following any symbolic links.
 * Parent directories above `baseDir` are intentionally not inspected so
 * OS-level symlinks (e.g. macOS `/var -> /private/var`) remain supported.
 */
async function scanSkillTree(baseDir, markerFilename = SKILL_MARKER, currentDir = baseDir, acc = null) {
  const state = acc ?? {
    files: [],
    symlinks: [],
    emptyDirs: [],
    otherEntries: [],
    hasMarkerFile: false,
  };
  const entries = await readdir(currentDir, { withFileTypes: true });
  if (currentDir !== baseDir && entries.length === 0) {
    state.emptyDirs.push(relative(baseDir, currentDir).split(sep).join('/'));
  }

  for (const entry of entries) {
    const full = join(currentDir, entry.name);
    const rel = relative(baseDir, full).split(sep).join('/');

    let isSymlink = entry.isSymbolicLink();
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (!isSymlink && !isDir && !isFile) {
      const st = await lstat(full);
      isSymlink = st.isSymbolicLink();
      isDir = st.isDirectory();
      isFile = st.isFile();
    }

    if (isSymlink) {
      state.symlinks.push(rel);
      continue;
    }
    if (isDir) {
      await scanSkillTree(baseDir, markerFilename, full, state);
      continue;
    }
    if (isFile) {
      if (rel === markerFilename) {
        state.hasMarkerFile = true;
      } else {
        state.files.push(rel);
      }
      continue;
    }
    state.otherEntries.push(rel);
  }

  if (!acc) {
    state.files.sort();
    state.symlinks.sort();
    state.emptyDirs.sort();
    state.otherEntries.sort();
  }
  return state;
}

async function hashFiles(baseDir, relFiles) {
  const map = {};
  for (const rel of relFiles) {
    const buf = await readFile(join(baseDir, rel));
    map[rel] = sha256(buf);
  }
  return map;
}

function mapsMatchExactly(actual, expected) {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (actualKeys.length !== expectedKeys.length) {
    return false;
  }
  for (let i = 0; i < actualKeys.length; i += 1) {
    const k = actualKeys[i];
    if (k !== expectedKeys[i] || actual[k] !== expected[k]) {
      return false;
    }
  }
  return true;
}

function matchLegacySkillManifest(skillName, actualFiles, legacyManifests = LEGACY_SKILL_MANIFESTS) {
  if (!skillName || !legacyManifests || typeof legacyManifests !== 'object') {
    return null;
  }
  const versions = Object.keys(legacyManifests).sort((a, b) => {
    const ia = LEGACY_VERSION_ORDER.indexOf(a);
    const ib = LEGACY_VERSION_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return b.localeCompare(a);
  });
  for (const version of versions) {
    const versionManifest = legacyManifests[version];
    const expectedFiles = versionManifest?.[skillName];
    if (expectedFiles && mapsMatchExactly(actualFiles, expectedFiles)) {
      return version;
    }
  }
  return null;
}

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

function baseInspection(overrides) {
  return {
    modifiedFiles: [],
    missingFiles: [],
    extraFiles: [],
    symlinks: [],
    emptyDirs: [],
    otherEntries: [],
    ...overrides,
  };
}

function diffMarkerFiles(marker, actualFiles, emptyDirs) {
  const recordedKeys = Object.keys(marker.files).sort();
  const actualKeys = Object.keys(actualFiles).sort();
  const modifiedFiles = [];
  const missingFiles = [];
  const extraFiles = [];
  for (const key of recordedKeys) {
    if (!(key in actualFiles)) {
      missingFiles.push(key);
    } else if (actualFiles[key] !== marker.files[key]) {
      modifiedFiles.push(key);
    }
  }
  for (const key of actualKeys) {
    if (!(key in marker.files)) {
      extraFiles.push(key);
    }
  }
  return {
    clean:
      modifiedFiles.length === 0 &&
      missingFiles.length === 0 &&
      extraFiles.length === 0 &&
      emptyDirs.length === 0,
    modifiedFiles,
    missingFiles,
    extraFiles,
  };
}

export async function inspectSkillDir(dest) {
  if (!(await exists(dest))) {
    return baseInspection({ state: 'absent' });
  }

  const stat = await lstat(dest);
  if (stat.isSymbolicLink()) {
    return baseInspection({
      state: 'symlink_protected',
      reason: 'target path itself is a symbolic link',
      symlinks: ['.'],
    });
  }
  if (!stat.isDirectory()) {
    return baseInspection({
      state: 'unmanaged',
      reason: 'target path is not a directory',
    });
  }

  const scan = await scanSkillTree(dest, SKILL_MARKER);
  if (scan.symlinks.length > 0) {
    return baseInspection({
      state: 'symlink_protected',
      reason: `contains symbolic link(s): ${scan.symlinks.join(', ')}`,
      symlinks: scan.symlinks,
      emptyDirs: scan.emptyDirs,
      otherEntries: scan.otherEntries,
    });
  }
  if (scan.otherEntries.length > 0) {
    return baseInspection({
      state: 'unmanaged',
      reason: `contains non-regular entry(ies): ${scan.otherEntries.join(', ')}`,
      emptyDirs: scan.emptyDirs,
      otherEntries: scan.otherEntries,
    });
  }

  if (!scan.hasMarkerFile) {
    return baseInspection({
      state: 'unmanaged',
      reason: `missing ${SKILL_MARKER} (may belong to another tool named "ariq")`,
      emptyDirs: scan.emptyDirs,
    });
  }

  const markerPath = join(dest, SKILL_MARKER);
  let marker;
  try {
    marker = JSON.parse(await readFile(markerPath, 'utf8'));
  } catch {
    return baseInspection({
      state: 'unmanaged',
      reason: `invalid ${SKILL_MARKER}`,
      emptyDirs: scan.emptyDirs,
    });
  }

  if (!marker || marker.managedBy !== MANAGED_BY || !marker.files || typeof marker.files !== 'object') {
    return baseInspection({
      state: 'unmanaged',
      reason: `${SKILL_MARKER} does not prove ${MANAGED_BY} ownership`,
      emptyDirs: scan.emptyDirs,
    });
  }

  const actualFiles = await hashFiles(dest, scan.files);
  const diff = diffMarkerFiles(marker, actualFiles, scan.emptyDirs);
  if (!diff.clean) {
    return baseInspection({
      state: 'managed_modified',
      marker,
      modifiedFiles: diff.modifiedFiles,
      missingFiles: diff.missingFiles,
      extraFiles: diff.extraFiles,
      emptyDirs: scan.emptyDirs,
    });
  }

  return baseInspection({
    state: 'managed_clean',
    marker,
  });
}

export async function inspectLegacyNeedleSkillDir(dest, skillName, opts = {}) {
  if (!(await exists(dest))) {
    return baseInspection({ state: 'absent' });
  }

  const stat = await lstat(dest);
  if (stat.isSymbolicLink()) {
    return baseInspection({
      state: 'symlink_protected',
      reason: 'target path itself is a symbolic link',
      symlinks: ['.'],
    });
  }
  if (!stat.isDirectory()) {
    return baseInspection({
      state: 'unmanaged',
      reason: 'target path is not a directory',
    });
  }

  const scan = await scanSkillTree(dest, LEGACY_SKILL_MARKER);
  if (scan.symlinks.length > 0) {
    return baseInspection({
      state: 'symlink_protected',
      reason: `contains symbolic link(s): ${scan.symlinks.join(', ')}`,
      symlinks: scan.symlinks,
      emptyDirs: scan.emptyDirs,
      otherEntries: scan.otherEntries,
    });
  }
  if (scan.otherEntries.length > 0) {
    return baseInspection({
      state: 'unmanaged',
      reason: `contains non-regular entry(ies): ${scan.otherEntries.join(', ')}`,
      emptyDirs: scan.emptyDirs,
      otherEntries: scan.otherEntries,
    });
  }

  if (!scan.hasMarkerFile) {
    const actualFiles = await hashFiles(dest, scan.files);
    if (skillName && scan.emptyDirs.length === 0) {
      const legacyVersion = matchLegacySkillManifest(
        skillName,
        actualFiles,
        opts.legacyManifests ?? LEGACY_SKILL_MANIFESTS,
      );
      if (legacyVersion) {
        return baseInspection({
          state: 'legacy_needle_manifest_clean',
          legacyVersion,
        });
      }
    }
    return baseInspection({
      state: 'unmanaged',
      reason: `missing ${LEGACY_SKILL_MARKER} and contents do not match unmodified legacy Needle (v0.1.0/v0.1.1/v0.1.4/v0.2.0-alpha.1)`,
      emptyDirs: scan.emptyDirs,
    });
  }

  const markerPath = join(dest, LEGACY_SKILL_MARKER);
  let marker;
  try {
    marker = JSON.parse(await readFile(markerPath, 'utf8'));
  } catch {
    return baseInspection({
      state: 'unmanaged',
      reason: `invalid ${LEGACY_SKILL_MARKER}`,
      emptyDirs: scan.emptyDirs,
    });
  }

  if (!marker || marker.managedBy !== LEGACY_MANAGED_BY || !marker.files || typeof marker.files !== 'object') {
    return baseInspection({
      state: 'unmanaged',
      reason: `${LEGACY_SKILL_MARKER} does not prove ${LEGACY_MANAGED_BY} ownership`,
      emptyDirs: scan.emptyDirs,
    });
  }

  const actualFiles = await hashFiles(dest, scan.files);
  const diff = diffMarkerFiles(marker, actualFiles, scan.emptyDirs);
  if (!diff.clean) {
    return baseInspection({
      state: 'legacy_needle_managed_modified',
      legacyVersion: marker.version ?? 'unknown',
      marker,
      modifiedFiles: diff.modifiedFiles,
      missingFiles: diff.missingFiles,
      extraFiles: diff.extraFiles,
      emptyDirs: scan.emptyDirs,
    });
  }

  return baseInspection({
    state: 'legacy_needle_managed_clean',
    legacyVersion: marker.version ?? 'unknown',
    marker,
  });
}

async function assertReceiptNotSymlink(path) {
  try {
    const st = await lstat(path);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to follow or overwrite symbolic link receipt file: ${path}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
}

async function readReceipt(path, managedBy = MANAGED_BY) {
  await assertReceiptNotSymlink(path);
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'));
    if (parsed && parsed.managedBy === managedBy && parsed.hosts && typeof parsed.hosts === 'object' && !Array.isArray(parsed.hosts)) {
      return { existed: true, data: parsed };
    }
    throw new Error('Unrecognized ownership receipt; not overwriting.');
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw new Error(`Cannot safely read/parse receipt ${path}: ${err.message}`);
    }
  }
  return { existed: false, data: { schemaVersion: SCHEMA_VERSION, managedBy, hosts: {} } };
}

async function writeReceipt(path, receipt) {
  await assertReceiptNotSymlink(path);
  if (Object.keys(receipt.hosts).length === 0) {
    await rm(path, { force: true });
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
}

async function readJsonConfig(configPath) {
  await assertReceiptNotSymlink(configPath);
  try {
    const existing = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(existing);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Expected JSON object in ${configPath}`);
    }
    if (parsed.mcpServers !== undefined && (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers))) {
      throw new Error(`Expected "mcpServers" to be an object in ${configPath}`);
    }
    return { existed: true, data: parsed };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { existed: false, data: { mcpServers: {} } };
    }
    throw new Error(`Cannot safely read/parse ${configPath}: ${err.message}`);
  }
}

function buildAriqServerEntry(anonymous = true) {
  return {
    command: 'node',
    args: [resolve(rootDir, 'dist/server.mjs')],
    env: { ARIQ_DEFAULT_DEPTH: 'standard', ...(anonymous ? { ARIQ_ANONYMOUS: '1' } : {}) },
  };
}

function isLegacyNeedleServerShape(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  if (entry.command !== 'node') return false;
  if (!Array.isArray(entry.args) || entry.args.length !== 1) return false;
  if (typeof entry.args[0] !== 'string' || !entry.args[0].replaceAll('\\', '/').endsWith('/dist/server.mjs')) {
    return false;
  }
  if (entry.env !== undefined) {
    if (!entry.env || typeof entry.env !== 'object' || Array.isArray(entry.env)) return false;
    const allowedKeys = new Set(['NEEDLE_DEFAULT_DEPTH', 'NEEDLE_ANONYMOUS']);
    for (const k of Object.keys(entry.env)) {
      if (!allowedKeys.has(k)) return false;
    }
  }
  return true;
}

function emptyMcpReceipt() {
  return {
    managed: false,
    configPath: null,
    serverName: null,
    createdConfigFile: false,
    entrySha256: null,
  };
}

function anotherHostSharesSkillsDir(receipt, currentHost, skillsDir) {
  return Object.entries(receipt.hosts).some(
    ([hostName, info]) => hostName !== currentHost && info && info.skillsDir === skillsDir,
  );
}

function formatSkillConflict(name, dest, inspection) {
  if (inspection.state === 'symlink_protected') {
    return `skill "${name}" at ${dest} is protected because it contains or is a symbolic link (${inspection.reason})`;
  }
  if (inspection.state === 'unmanaged') {
    return `skill "${name}" at ${dest} already exists and ownership cannot be proven (${inspection.reason})`;
  }
  const details = [];
  if (inspection.modifiedFiles.length) details.push(`modified: ${inspection.modifiedFiles.join(', ')}`);
  if (inspection.missingFiles.length) details.push(`missing: ${inspection.missingFiles.join(', ')}`);
  if (inspection.extraFiles.length) details.push(`extra: ${inspection.extraFiles.join(', ')}`);
  if (inspection.emptyDirs.length) details.push(`extra dirs: ${inspection.emptyDirs.join(', ')}`);
  return `skill "${name}" at ${dest} was modified locally (${details.join('; ')})`;
}

export async function detectLegacyNeedleInstall(rawOpts) {
  const opts = {
    scope: 'project',
    targetDir: process.cwd(),
    homeDir: homedir(),
    legacyManifests: LEGACY_SKILL_MANIFESTS,
    ...rawOpts,
  };
  const destRoot = skillsTargetDir(opts);
  const legacyReceiptPath = legacyReceiptPathFor(opts);
  let receiptExists = false;
  let receiptIsSymlink = false;
  try {
    const st = await lstat(legacyReceiptPath);
    receiptExists = true;
    receiptIsSymlink = st.isSymbolicLink();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const skills = [];
  for (const name of LEGACY_NEEDLE_SKILL_NAMES) {
    const dest = join(destRoot, name);
    const inspection = await inspectLegacyNeedleSkillDir(dest, name, {
      legacyManifests: opts.legacyManifests,
    });
    if (inspection.state !== 'absent') {
      skills.push({ name, path: dest, inspection });
    }
  }

  let hasLegacyMcpEntry = false;
  let mcpConfigPath = null;
  if (opts.host === 'claude') {
    mcpConfigPath = claudeMcpConfigPath(opts);
    try {
      const cfg = await readJsonConfig(mcpConfigPath);
      hasLegacyMcpEntry = Boolean(cfg.existed && cfg.data.mcpServers && 'needle' in cfg.data.mcpServers);
    } catch {
      // Leave detection non-fatal on unreadable user config
    }
  }

  return {
    detected: skills.length > 0 || receiptExists || hasLegacyMcpEntry,
    skills,
    receiptPath: legacyReceiptPath,
    receiptExists,
    receiptIsSymlink,
    hasLegacyMcpEntry,
    mcpConfigPath,
  };
}

async function installSkillSafe(src, dest, name, version, dryRun, log) {
  const srcScan = await scanSkillTree(src, SKILL_MARKER);
  if (srcScan.symlinks.length > 0) {
    throw new Error(`Refusing to install source skill "${name}" containing symbolic links: ${srcScan.symlinks.join(', ')}`);
  }

  if (dryRun) {
    log(`[dry-run] install/update managed skill ${name} -> ${dest}`);
    return;
  }

  const srcHashes = await hashFiles(src, srcScan.files);
  await mkdir(dirname(dest), { recursive: true });
  await rm(dest, { recursive: true, force: true });
  await cp(src, dest, { recursive: true, verbatimSymlinks: true });
  const marker = {
    schemaVersion: SCHEMA_VERSION,
    managedBy: MANAGED_BY,
    skill: name,
    version,
    files: srcHashes,
  };
  await writeFile(join(dest, SKILL_MARKER), `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
  log(`Installed skill: ${dest}`);
}

export async function runInstall(rawOpts, io = { log: console.log, error: console.error }) {
  const opts = {
    scope: 'project',
    targetDir: process.cwd(),
    manualOnly: false,
    migrateNeedle: false,
    uninstall: false,
    dryRun: false,
    force: false,
    homeDir: homedir(),
    legacyManifests: LEGACY_SKILL_MANIFESTS,
    ...rawOpts,
  };

  if (!['antigravity', 'claude', 'codex'].includes(opts.host)) {
    throw new Error('--host must be one of: antigravity, claude, codex');
  }
  if (!['project', 'user'].includes(opts.scope)) {
    throw new Error('--scope must be one of: project, user');
  }

  const version = await readAriqVersion();
  const destRoot = skillsTargetDir(opts);
  const receiptPath = receiptPathFor(opts);
  const legacyReceiptPath = legacyReceiptPathFor(opts);
  // Refuse symlinked host-owned ancestors below the explicit workspace/home
  // anchor. Keep OS-level symlinks above that anchor supported.
  const anchor = resolve(opts.scope === 'user' ? opts.homeDir : opts.targetDir);
  const assertAncestorsNotSymlink = async (targetPath, includeLeaf = false) => {
    const relPath = relative(anchor, targetPath);
    if (relPath.startsWith('..' + sep) || relPath === '..') {
      throw new Error(`Target path escapes selected installation anchor: ${targetPath}`);
    }
    const parts = relPath.split(sep).filter(Boolean);
    const limit = includeLeaf ? parts.length : Math.max(0, parts.length - 1);
    let ancestor = anchor;
    for (let i = 0; i < limit; i++) {
      ancestor = join(ancestor, parts[i]);
      try {
        const st = await lstat(ancestor);
        if (st.isSymbolicLink() || !st.isDirectory()) {
          throw new Error(`Refusing symbolic link or non-directory inside installation anchor: ${ancestor}`);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  };
  await assertAncestorsNotSymlink(destRoot, true);
  await assertAncestorsNotSymlink(receiptPath, false);
  await assertAncestorsNotSymlink(legacyReceiptPath, false);
  if (opts.host === 'claude') {
    await assertAncestorsNotSymlink(claudeMcpConfigPath(opts), false);
  }
  const srcRoot = resolve(rootDir, 'skills');
  const receiptState = await readReceipt(receiptPath, MANAGED_BY);
  const receipt = receiptState.data;
  const hostReceipt = receipt.hosts[opts.host] ?? null;

  if (opts.uninstall) {
    const warnings = [];
    const preservedSkills = [];
    const removedSkills = [];
    const sharedSkillsDir = anotherHostSharesSkillsDir(receipt, opts.host, destRoot);

    if (sharedSkillsDir) {
      warnings.push(`Skills in ${destRoot} are still referenced by another installed host in ${receiptPath}; keeping shared skill directories.`);
    } else {
      for (const name of SKILL_NAMES) {
        const dest = join(destRoot, name);
        const inspection = await inspectSkillDir(dest);
        if (inspection.state === 'absent') {
          continue;
        }
        if (inspection.state === 'symlink_protected') {
          warnings.push(`Skipped symbolic-link-protected skill directory (never followed or deleted, even with --force): ${formatSkillConflict(name, dest, inspection)}`);
          preservedSkills.push(name);
          continue;
        }
        if (inspection.state === 'unmanaged') {
          warnings.push(`Skipped unmanaged skill directory (preserved user files, even with --force): ${dest}`);
          preservedSkills.push(name);
          continue;
        }
        if (inspection.state === 'managed_modified' && !opts.force) {
          warnings.push(`Skipped modified managed skill directory (preserved user edits; pass --force to delete): ${formatSkillConflict(name, dest, inspection)}`);
          preservedSkills.push(name);
          continue;
        }
        if (opts.dryRun) {
          io.log(`[dry-run] remove managed skill ${dest}`);
        } else {
          await rm(dest, { recursive: true, force: true });
          io.log(`Removed skill: ${dest}`);
        }
        removedSkills.push(name);
      }
    }

    let mcpRemoved = false;
    let mcpPreserved = false;
    let retainMcpReceipt = false;

    if (opts.manualOnly) {
      if (opts.host === 'claude' && hostReceipt?.mcp?.managed === true) {
        io.log(`Manual-only uninstall: skipped MCP config (skills only). Existing ARIQ-managed MCP entry at ${hostReceipt.mcp.configPath} was left untouched.`);
        retainMcpReceipt = true;
        mcpPreserved = true;
      } else {
        io.log('Manual-only uninstall: skills only (MCP config was not read or modified).');
      }
    } else if (opts.host === 'claude') {
      const cfgPath = claudeMcpConfigPath(opts);
      const mcpInfo = hostReceipt?.mcp;
      if (mcpInfo && mcpInfo.managed === true && mcpInfo.configPath === cfgPath) {
        const cfg = await readJsonConfig(cfgPath);
        const servers = cfg.data.mcpServers;
        if (cfg.existed && servers && 'ariq' in servers) {
          const currentHash = hashJsonValue(servers.ariq);
          if (currentHash !== mcpInfo.entrySha256 && !opts.force) {
            warnings.push(`Skipped removing "ariq" MCP entry in ${cfgPath} because it was modified after install (pass --force to remove).`);
            mcpPreserved = true;
            retainMcpReceipt = true;
          } else if (opts.dryRun) {
            io.log(`[dry-run] remove ARIQ-owned "ariq" MCP entry from ${cfgPath}`);
            mcpRemoved = true;
          } else {
            delete servers.ariq;
            const remainingServers = Object.keys(servers).length;
            const remainingTopKeys = Object.keys(cfg.data).filter((k) => k !== 'mcpServers').length;
            if (mcpInfo.createdConfigFile && remainingServers === 0 && remainingTopKeys === 0) {
              await rm(cfgPath, { force: true });
              io.log(`Removed empty ARIQ-created MCP config: ${cfgPath}`);
            } else {
              await assertReceiptNotSymlink(cfgPath);
              await writeFile(cfgPath, `${JSON.stringify(cfg.data, null, 2)}\n`, 'utf8');
              io.log(`Removed ARIQ-owned "ariq" MCP entry from ${cfgPath}`);
            }
            mcpRemoved = true;
          }
        }
      } else {
        io.log(`MCP config untouched (no ARIQ-managed MCP ownership recorded for host "claude" at ${cfgPath}).`);
      }
    } else if (opts.host === 'antigravity' && opts.scope === 'user') {
      io.log('To remove the Antigravity MCP server (if registered), run: agy mcp remove ariq');
    } else if (opts.host === 'codex') {
      io.log('To remove the Codex MCP server (if registered), remove [mcp_servers.ariq] from config.toml (or run: codex mcp remove ariq).');
    }

    if (!opts.dryRun) {
      if (preservedSkills.length === 0 && !retainMcpReceipt) {
        delete receipt.hosts[opts.host];
        await writeReceipt(receiptPath, receipt);
      } else if (hostReceipt) {
        receipt.hosts[opts.host] = {
          ...hostReceipt,
          installedSkills: preservedSkills,
          mcp: retainMcpReceipt && hostReceipt.mcp ? hostReceipt.mcp : emptyMcpReceipt(),
        };
        await writeReceipt(receiptPath, receipt);
      }
    }

    for (const w of warnings) {
      io.error(`[ariq uninstall] Warning: ${w}`);
    }
    return { ok: true, removedSkills, preservedSkills, mcpRemoved, mcpPreserved, warnings, receiptPath };
  }

  // Preflight conflict checks for ARIQ install BEFORE mutating ANY file.
  const conflicts = [];
  const forceEligibleConflicts = [];
  const nonForceableGuidance = new Set();
  const skillPlans = [];

  for (const name of SKILL_NAMES) {
    const src = join(srcRoot, name);
    const dest = join(destRoot, name);
    const inspection = await inspectSkillDir(dest);
    if (inspection.state === 'symlink_protected') {
      conflicts.push(formatSkillConflict(name, dest, inspection));
      nonForceableGuidance.add('Inspect, relocate, or remove symbolic links manually before retrying (symbolic links are never followed or deleted, even with --force).');
    } else if (inspection.state === 'unmanaged') {
      conflicts.push(formatSkillConflict(name, dest, inspection));
      nonForceableGuidance.add('An existing "ariq" skill directory has no valid .ariq-managed.json marker. Existing files were preserved (it may belong to another tool); move or back it up manually before retrying.');
    } else if (inspection.state === 'managed_modified' && !opts.force) {
      const msg = formatSkillConflict(name, dest, inspection);
      conflicts.push(msg);
      forceEligibleConflicts.push(msg);
    }
    skillPlans.push({ name, src, dest, inspection });
  }

  let mcpPlan = null;
  if (!opts.manualOnly && opts.host === 'claude') {
    const cfgPath = claudeMcpConfigPath(opts);
    const cfg = await readJsonConfig(cfgPath);
    const servers = cfg.data.mcpServers ?? {};
    const hasExistingAriq = 'ariq' in servers;
    const legacyDefault = buildAriqServerEntry(false);
    const legacyHash = hashJsonValue(legacyDefault);
    const prevMcp = hostReceipt?.mcp;
    const ownsExisting =
      Boolean(prevMcp) &&
      prevMcp.managed === true &&
      prevMcp.configPath === cfgPath &&
      hasExistingAriq &&
      hashJsonValue(servers.ariq) === prevMcp.entrySha256;
    const priorNonAnon = ownsExisting && hashJsonValue(servers.ariq) === legacyHash;
    const serverEntry = buildAriqServerEntry(!priorNonAnon);
    const editedManagedMcp =
      Boolean(prevMcp) &&
      prevMcp.managed === true &&
      prevMcp.configPath === cfgPath &&
      hasExistingAriq &&
      !ownsExisting;

    if (editedManagedMcp && !opts.force) {
      const msg = `MCP entry "ariq" in ${cfgPath} is managed by ARIQ but was edited locally`;
      conflicts.push(msg);
      forceEligibleConflicts.push(msg);
    } else if (hasExistingAriq && !ownsExisting && !editedManagedMcp) {
      conflicts.push(`MCP entry "ariq" already exists in ${cfgPath} and is not managed by ARIQ (may belong to another tool or ownership was released by --manual-only)`);
      nonForceableGuidance.add(`For MCP conflicts, run with --manual-only to install/update skills without touching ${cfgPath}, or back up and reconcile/remove the "ariq" entry in ${cfgPath} manually.`);
    }

    mcpPlan = {
      cfgPath,
      cfg,
      serverEntry,
      createdConfigFile:
        !cfg.existed ||
        Boolean(prevMcp?.createdConfigFile && prevMcp?.configPath === cfgPath),
    };
  }

  // Preflight legacy Needle receipt symlink protection when --migrate-needle is requested.
  let legacyReceiptState = null;
  if (opts.migrateNeedle) {
    const legacyReceiptPath = legacyReceiptPathFor(opts);
    try {
      legacyReceiptState = await readReceipt(legacyReceiptPath, LEGACY_MANAGED_BY);
    } catch (err) {
      conflicts.push(`Legacy Needle receipt check failed: ${err.message}`);
      nonForceableGuidance.add('Inspect or remove the legacy .needle-install.json receipt manually before running --migrate-needle.');
    }
  }

  if (conflicts.length > 0) {
    io.error('[ariq install] Aborted due to conflicts (no files were modified):');
    for (const c of conflicts) {
      io.error(`  - ${c}`);
    }
    for (const g of nonForceableGuidance) {
      io.error(`Guidance: ${g}`);
    }
    if (forceEligibleConflicts.length > 0 && nonForceableGuidance.size === 0) {
      io.error('Re-run with --force only if you intend to overwrite locally modified ARIQ-managed items.');
    } else if (forceEligibleConflicts.length > 0) {
      io.error('Note: --force applies ONLY to locally modified ARIQ-managed items and will NOT override symlink, unmanaged skill, or unmanaged MCP conflicts.');
    }
    return { ok: false, conflicts, exitCode: 1 };
  }

  // Install ARIQ skill.
  for (const plan of skillPlans) {
    await installSkillSafe(plan.src, plan.dest, plan.name, version, opts.dryRun, io.log);
  }

  // Optional, explicit safe migration from legacy Needle.
  const warnings = [];
  const removedLegacyNeedleSkills = [];
  const preservedLegacyNeedleSkills = [];
  let removedLegacyNeedleMcp = false;
  let preservedLegacyNeedleMcp = false;
  let migratedFromNeedle = false;
  let legacyNeedleDetected = false;

  if (opts.migrateNeedle && legacyReceiptState) {
    const legacyReceiptPath = legacyReceiptPathFor(opts);
    const legacyReceipt = legacyReceiptState.data;
    const legacyHostReceipt = legacyReceipt.hosts[opts.host] ?? null;
    const sharedLegacyDir = anotherHostSharesSkillsDir(legacyReceipt, opts.host, destRoot);

    const legacyInspections = [];
    for (const name of LEGACY_NEEDLE_SKILL_NAMES) {
      const dest = join(destRoot, name);
      const inspection = await inspectLegacyNeedleSkillDir(dest, name, {
        legacyManifests: opts.legacyManifests,
      });
      if (inspection.state !== 'absent') {
        legacyInspections.push({ name, dest, inspection });
      }
    }

    const allPresentLegacySkillsClean =
      legacyInspections.length > 0 &&
      legacyInspections.every(
        (x) =>
          x.inspection.state === 'legacy_needle_managed_clean' ||
          x.inspection.state === 'legacy_needle_manifest_clean',
      );

    if (sharedLegacyDir) {
      warnings.push(
        `Legacy Needle skills in ${destRoot} are still referenced by another host in ${legacyReceiptPath}; preserving legacy skill directories until that host migrates.`,
      );
      for (const item of legacyInspections) {
        preservedLegacyNeedleSkills.push(item.name);
      }
    } else {
      for (const { name, dest, inspection } of legacyInspections) {
        if (inspection.state === 'symlink_protected') {
          warnings.push(
            `Preserved symlink-protected legacy path (never followed or deleted, even with --force): ${formatSkillConflict(name, dest, inspection)}`,
          );
          preservedLegacyNeedleSkills.push(name);
          continue;
        }
        if (inspection.state === 'unmanaged') {
          warnings.push(
            `Preserved unmanaged directory "${name}" at ${dest} (may belong to another tool or modified legacy Needle; never deleted, even with --force).`,
          );
          preservedLegacyNeedleSkills.push(name);
          continue;
        }
        if (inspection.state === 'legacy_needle_managed_modified' && !opts.force) {
          warnings.push(
            `Preserved locally modified Needle-managed skill "${name}" at ${dest} (pass --force with --migrate-needle to remove).`,
          );
          preservedLegacyNeedleSkills.push(name);
          continue;
        }
        if (opts.dryRun) {
          io.log(`[dry-run] remove verified legacy Needle skill (${inspection.state}${inspection.legacyVersion ? ` v${inspection.legacyVersion}` : ''}): ${dest}`);
        } else {
          await rm(dest, { recursive: true, force: true });
          io.log(`Removed verified legacy Needle skill: ${dest}`);
        }
        removedLegacyNeedleSkills.push(name);
        migratedFromNeedle = true;
      }
    }

    let retainLegacyMcpReceipt = false;
    if (opts.host === 'claude') {
      const cfgPath = claudeMcpConfigPath(opts);
      const cfg = mcpPlan ? mcpPlan.cfg : await readJsonConfig(cfgPath);
      const servers = cfg.data.mcpServers ?? {};
      const hasNeedleMcp = 'needle' in servers;
      if (opts.manualOnly) {
        if (hasNeedleMcp || legacyHostReceipt?.mcp?.managed === true) {
          warnings.push(`--manual-only with --migrate-needle left Claude "needle" MCP entry untouched in ${cfgPath}.`);
          preservedLegacyNeedleMcp = hasNeedleMcp;
          retainLegacyMcpReceipt = Boolean(legacyHostReceipt?.mcp?.managed);
        }
      } else if (hasNeedleMcp) {
        const prevNeedleMcp = legacyHostReceipt?.mcp;
        const receiptMatches =
          Boolean(prevNeedleMcp) &&
          prevNeedleMcp.managed === true &&
          prevNeedleMcp.configPath === cfgPath &&
          hashJsonValue(servers.needle) === prevNeedleMcp.entrySha256;
        const manifestMatchesNoReceipt =
          !legacyReceiptState.existed &&
          isLegacyNeedleServerShape(servers.needle) &&
          allPresentLegacySkillsClean;

        if (receiptMatches || manifestMatchesNoReceipt) {
          if (opts.dryRun) {
            io.log(`[dry-run] remove verified legacy Needle "needle" MCP entry from ${cfgPath}`);
          } else {
            delete servers.needle;
            cfg.data.mcpServers = servers;
            if (!mcpPlan) {
              const remainingServers = Object.keys(servers).length;
              const remainingTopKeys = Object.keys(cfg.data).filter((k) => k !== 'mcpServers').length;
              if (prevNeedleMcp?.createdConfigFile && remainingServers === 0 && remainingTopKeys === 0) {
                await rm(cfgPath, { force: true });
              } else {
                await assertReceiptNotSymlink(cfgPath);
              await writeFile(cfgPath, `${JSON.stringify(cfg.data, null, 2)}\n`, 'utf8');
              }
            }
            io.log(`Removed verified legacy Needle "needle" MCP entry from ${cfgPath}.`);
          }
          removedLegacyNeedleMcp = true;
          migratedFromNeedle = true;
        } else {
          warnings.push(
            `Preserved "needle" MCP entry in ${cfgPath} because Needle ownership could not be proven (customized entry or unrelated tool). Remove it manually if no longer needed.`,
          );
          preservedLegacyNeedleMcp = true;
          retainLegacyMcpReceipt = Boolean(prevNeedleMcp?.managed);
        }
      }
    } else if (opts.host === 'antigravity') {
      io.log('If a legacy Needle MCP server was registered in Antigravity, remove it manually: agy mcp remove needle');
    } else if (opts.host === 'codex') {
      io.log('If a legacy Needle MCP server was registered in Codex, remove [mcp_servers.needle] (or run: codex mcp remove needle).');
    }

    if (!opts.dryRun && legacyReceiptState.existed) {
      if (preservedLegacyNeedleSkills.length === 0 && !retainLegacyMcpReceipt) {
        delete legacyReceipt.hosts[opts.host];
        await writeReceipt(legacyReceiptPath, legacyReceipt);
      } else if (legacyHostReceipt) {
        legacyReceipt.hosts[opts.host] = {
          ...legacyHostReceipt,
          installedSkills: preservedLegacyNeedleSkills,
          mcp: retainLegacyMcpReceipt && legacyHostReceipt.mcp ? legacyHostReceipt.mcp : emptyMcpReceipt(),
        };
        await writeReceipt(legacyReceiptPath, legacyReceipt);
      }
    }

    for (const w of warnings) {
      io.error(`[ariq migrate] Warning: ${w}`);
    }
    legacyNeedleDetected =
      legacyInspections.length > 0 ||
      legacyReceiptState.existed ||
      removedLegacyNeedleMcp ||
      preservedLegacyNeedleMcp;
  } else {
    const detected = await detectLegacyNeedleInstall(opts);
    legacyNeedleDetected = detected.detected;
    if (detected.detected) {
      const parts = [];
      if (detected.skills.length > 0) {
        parts.push(`${detected.skills.length} skill dir(s): ${detected.skills.map((s) => s.name).join(', ')}`);
      }
      if (detected.receiptExists) parts.push(LEGACY_RECEIPT_FILENAME);
      if (detected.hasLegacyMcpEntry) parts.push(`Claude "needle" MCP entry in ${detected.mcpConfigPath}`);
      io.log(`Detected legacy Needle installation (${parts.join('; ')}). Left untouched.`);
      io.log(`Preview safe cleanup: node scripts/install.mjs --host ${opts.host} --scope ${opts.scope}${opts.scope === 'project' ? ` --target "${opts.targetDir}"` : ''} --migrate-needle --dry-run`);
    }
  }

  let mcpReceipt = emptyMcpReceipt();
  let mcpOwnershipReleased = false;

  if (opts.manualOnly) {
    if (hostReceipt?.mcp?.managed === true) {
      mcpOwnershipReleased = true;
      io.log(
        `Mode switched to --manual-only: released ARIQ MCP ownership for ${hostReceipt.mcp.configPath}. Existing "ariq" MCP entry was left untouched and is now user-managed (will not be removed by --uninstall).`,
      );
    } else {
      io.log('Manual-only mode: skills installed without altering MCP configuration.');
    }
  } else if (opts.host === 'claude' && mcpPlan) {
    const nextData = { ...mcpPlan.cfg.data };
    nextData.mcpServers = { ...(mcpPlan.cfg.data.mcpServers ?? {}), ariq: mcpPlan.serverEntry };
    if (opts.dryRun) {
      io.log(`[dry-run] write ARIQ-owned "ariq" MCP entry in ${mcpPlan.cfgPath}`);
    } else {
      await mkdir(dirname(mcpPlan.cfgPath), { recursive: true });
      await assertReceiptNotSymlink(mcpPlan.cfgPath);
      await writeFile(mcpPlan.cfgPath, `${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
      io.log(`Updated MCP config: ${mcpPlan.cfgPath}`);
    }
    mcpReceipt = {
      managed: true,
      configPath: mcpPlan.cfgPath,
      serverName: 'ariq',
      createdConfigFile: mcpPlan.createdConfigFile,
      entrySha256: hashJsonValue(mcpPlan.serverEntry),
    };
  } else if (opts.host === 'antigravity') {
    const serverPath = resolve(rootDir, 'dist/server.mjs');
    io.log('Skill-only outcome: this legacy installer did not register or verify Antigravity MCP.');
    io.log(`Next step for Antigravity MCP:\n  agy mcp add --env ARIQ_ANONYMOUS=1 ariq "$(command -v node)" "${serverPath}"`);
    io.log('(Or validate & install plugin bundle: agy plugin validate integrations/antigravity/ariq --strict)');
  } else if (opts.host === 'codex') {
    const serverPath = resolve(rootDir, 'dist/server.mjs');
    io.log('Skill-only outcome: this legacy installer did not register or verify Codex MCP.');
    io.log(`Next step for Codex MCP:\n  codex mcp add ariq --env ARIQ_ANONYMOUS=1 -- "$(command -v node)" "${serverPath}"`);
    io.log('Or copy configs/codex-config.toml.example into ~/.codex/config.toml (or .codex/config.toml).');
  }

  if (!opts.dryRun) {
    receipt.schemaVersion = SCHEMA_VERSION;
    receipt.managedBy = MANAGED_BY;
    receipt.hosts[opts.host] = {
      scope: opts.scope,
      version,
      manualOnly: opts.manualOnly,
      skillsDir: destRoot,
      installedSkills: [...SKILL_NAMES],
      mcp: mcpReceipt,
    };
    await writeReceipt(receiptPath, receipt);
  }

  return {
    ok: true,
    installedSkills: [...SKILL_NAMES],
    mcpManaged: mcpReceipt.managed,
    mcpOwnershipReleased,
    legacyNeedleDetected,
    migratedFromNeedle,
    removedLegacyNeedleSkills,
    preservedLegacyNeedleSkills,
    removedLegacyNeedleMcp,
    preservedLegacyNeedleMcp,
    warnings,
    receiptPath,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    const result = await runInstall(opts);
    if (!result.ok) {
      process.exit(result.exitCode ?? 1);
    }
  } catch (err) {
    console.error(`[ariq install] ${err.message}`);
    process.exit(1);
  }
}
