import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hash, inside, snapshot, stat, tree, Transaction } from './scoped-files.mjs';
import { probeRuntime } from './probe-runtime.mjs';
import { parseToml } from './toml-parse.mjs';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shipped = path.join(pkg, 'dist', 'server.mjs');
const sourceSkill = path.join(pkg, 'skills', 'ariq');
const body = (s) => ({ bytes: Buffer.from(s), mode: 0o600 });
const BEGIN = '# BEGIN ARIQ scoped manager v1';
const END = '# END ARIQ scoped manager v1';

const SUPPORTED_HOSTS = ['codex', 'claude', 'antigravity'];

function bad(m) {
  throw Error(m);
}

function sameEntry(a, b, allowDisabledFalse = false) {
  if (!a || !b || typeof a !== 'object' || Array.isArray(a)) return false;
  const keys = Object.keys(a).sort();
  if (allowDisabledFalse && Object.hasOwn(a, 'disabled')) {
    if (a.disabled !== false) return false;
    if (keys.join(',') !== 'args,command,disabled,env') return false;
  } else if (keys.join(',') !== 'args,command,env') {
    return false;
  }
  return (
    a.command === b.command &&
    JSON.stringify(a.args) === JSON.stringify(b.args) &&
    isPlainObject(a.env) &&
    a.env.ARIQ_ANONYMOUS === '1' &&
    Object.keys(a.env).length === 1
  );
}

function validUtf8(bytes) {
  const s = bytes.toString('utf8');
  if (!Buffer.from(s).equals(bytes)) bad('Config is not valid UTF-8; preserved');
  return s;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Pure-Node TOML 1.0 validator: extracts only mcp_servers.ariq while leaving all
// unrelated TOML text byte-for-byte intact. Zero Python dependency.
function tomlEntry(text) {
  let parsed;
  try {
    parsed = parseToml(text);
  } catch (err) {
    bad(`Cannot validate TOML (invalid config: ${err.message}); no mutation`);
  }
  const servers = Object.hasOwn(parsed, 'mcp_servers') ? parsed.mcp_servers : {};
  if (!isPlainObject(servers)) {
    bad('Cannot validate TOML (mcp_servers must be a table); no mutation');
  }
  return Object.hasOwn(servers, 'ariq') ? servers.ariq : null;
}

function block(entry) {
  return (
    '\n' +
    BEGIN +
    '\n[mcp_servers.ariq]\ncommand = ' +
    JSON.stringify(entry.command) +
    '\nargs = [' +
    JSON.stringify(entry.args[0]) +
    ']\n[mcp_servers.ariq.env]\nARIQ_ANONYMOUS = "1"\n' +
    END +
    '\n'
  );
}

function stripOwned(text, expected) {
  const a = text.indexOf('\n' + BEGIN + '\n');
  const b = text.indexOf('\n' + END + '\n');
  if (
    a < 0 ||
    b <= a ||
    text.indexOf(BEGIN) !== text.lastIndexOf(BEGIN) ||
    text.indexOf(END) !== text.lastIndexOf(END)
  ) {
    bad('Modified/missing ARIQ block; preserved');
  }
  const end = b + END.length + 2;
  const segment = text.slice(a, end);
  if (hash(segment) !== expected) bad('Edited ARIQ config block; preserved');
  return text.slice(0, a) + text.slice(end);
}

function layout(host, root) {
  if (host === 'antigravity') {
    return {
      dir: path.join(root, '.ariq-local', 'antigravity'),
      skill: path.join(root, '.gemini', 'config', 'skills', 'ariq'),
      config: path.join(root, '.gemini', 'config', 'mcp_config.json'),
    };
  }
  return {
    dir: path.join(root, '.ariq-local', host),
    skill: path.join(root, host === 'claude' ? '.claude' : '.agents', 'skills', 'ariq'),
    config: path.join(root, ...(host === 'codex' ? ['.codex', 'config.toml'] : ['.mcp.json'])),
  };
}

function parseAgyMcpListMatch(stdout, entry) {
  const expectedCmd = `${entry.command} ${entry.args[0]}`;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^NAME\s+TYPE\s+STATUS\s+/i.test(line) || /^No MCP servers/i.test(line)) continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (m && m[1] === 'ariq' && m[2] === 'stdio' && m[3] === 'enabled' && m[4].trim() === expectedCmd) {
      return true;
    }
  }
  return false;
}

const help =
  'ariq install|update|uninstall|doctor --host codex|claude|antigravity --scope project|user [--target PROJECT] [doctor: --host-cli /absolute/path/to/codex|agy]\n' +
  'Codex managed registration: project or user scope, pure-Node TOML validation (no Python required).\n' +
  'Claude managed registration: project-only, new or wholly-owned .mcp.json.\n' +
  'Antigravity managed registration: user-only (~/.gemini/config/mcp_config.json, surgical merge preserving other servers).\n' +
  'Unqualified ariq remains the stdio MCP server; use --version for package version.';

export function parseManage(args) {
  const [action, ...rest] = args;
  const opts = {};
  if (!['install', 'update', 'uninstall', 'doctor'].includes(action)) bad(help);
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i];
    const v = rest[i + 1];
    if (!['--scope', '--host', '--target', '--host-cli'].includes(k) || !v || v.startsWith('-') || k in opts) {
      bad(help);
    }
    opts[k] = v;
  }
  if (!SUPPORTED_HOSTS.includes(opts['--host']) || !['project', 'user'].includes(opts['--scope'])) {
    bad(help);
  }
  if (opts['--host'] === 'claude' && opts['--scope'] === 'user') {
    bad('Claude user auto-registration not implemented; no changes. Choose project scope explicitly or use manual setup.');
  }
  if (opts['--host'] === 'antigravity' && opts['--scope'] === 'project') {
    bad(
      'Antigravity MCP configuration is user-scoped (~/.gemini/config/mcp_config.json); project-scoped MCP auto-registration is not supported and will not silently promote to user scope. Use --host antigravity --scope user explicitly, or install project skills only via "npm run install:agy".',
    );
  }
  if (opts['--scope'] === 'user' && opts['--target']) bad('--target is project-only');
  if (
    opts['--host'] === 'codex' &&
    opts['--scope'] === 'user' &&
    process.env.CODEX_HOME &&
    path.resolve(process.env.CODEX_HOME) !== path.join(os.homedir(), '.codex')
  ) {
    bad('Non-default CODEX_HOME is not managed; no changes');
  }
  const hostCli = opts['--host-cli'];
  if (hostCli) {
    if (action !== 'doctor' || !['codex', 'antigravity'].includes(opts['--host']) || !path.isAbsolute(hostCli)) {
      bad('Only doctor --host codex|antigravity accepts an explicit absolute --host-cli');
    }
  }
  return {
    action,
    host: opts['--host'],
    scope: opts['--scope'],
    hostCli,
    root: path.resolve(opts['--scope'] === 'user' ? os.homedir() : opts['--target'] || process.cwd()),
  };
}

function classifyRuntime(stamp, rt, shippedBytes) {
  if (!rt) return 'missing';
  if (!stamp || !stamp.runtimeHash) return 'unverified';
  const rtHash = hash(rt.bytes);
  if (rtHash !== stamp.runtimeHash) return 'modified';
  if (!shippedBytes) return 'unverified';
  return rtHash === hash(shippedBytes) ? 'current' : 'outdated';
}

export async function manage({ action, host, scope, root, hostCli }, hooks = {}) {
  if (
    !SUPPORTED_HOSTS.includes(host) ||
    !['project', 'user'].includes(scope) ||
    (scope === 'user' && host === 'claude') ||
    (scope === 'project' && host === 'antigravity')
  ) {
    bad(help);
  }
  const { dir, skill, config } = layout(host, root);
  const runtime = path.join(dir, 'server.mjs');
  const receipt = path.join(dir, 'receipt.json');
  for (const p of [dir, skill]) inside(root, p, 'dir');
  inside(root, config, 'file');

  const cs = snapshot(root, config);
  const rs = snapshot(root, receipt);
  const rt = snapshot(root, runtime);
  const installed = tree(skill);
  const desired = tree(sourceSkill);
  const entry = { command: process.execPath, args: [runtime], env: { ARIQ_ANONYMOUS: '1' } };

  let stamp = null;
  let receiptCorrupt = false;
  if (rs) {
    try {
      const parsed = JSON.parse(validUtf8(rs.bytes));
      if (
        !parsed ||
        parsed.type !== 'ariq-scoped-v1' ||
        parsed.scope !== scope ||
        parsed.host !== host ||
        !isPlainObject(parsed.files)
      ) {
        receiptCorrupt = true;
      } else {
        stamp = parsed;
      }
    } catch {
      receiptCorrupt = true;
    }
  }
  if (receiptCorrupt && action !== 'doctor') {
    bad('Unrecognized receipt; preserved');
  }

  let text = '';
  let textInvalid = false;
  if (cs) {
    try {
      text = validUtf8(cs.bytes);
    } catch {
      textInvalid = true;
    }
  }
  if (textInvalid && action !== 'doctor') {
    bad('Config is not valid UTF-8; preserved');
  }

  const expectedBlock = block(entry);
  let remaining = text;
  let parsedJson = null;
  let oldEntry = null;
  let configState = 'missing';
  let configInvalid = textInvalid;

  if (!configInvalid) {
    if (host === 'codex') {
      try {
        oldEntry = tomlEntry(text);
        if (stamp && action !== 'doctor') {
          remaining = stripOwned(text, stamp.configHash);
          if (tomlEntry(remaining) !== null) bad('Conflicting external registration; preserved');
        } else if (!stamp && action !== 'doctor' && (text.includes(BEGIN) || text.includes(END))) {
          bad('Unowned manager markers; preserved');
        }
      } catch (err) {
        if (action !== 'doctor') throw err;
        configInvalid = true;
      }
    } else if (cs) {
      try {
        parsedJson = JSON.parse(text);
        if (!isPlainObject(parsedJson) || (parsedJson.mcpServers !== undefined && !isPlainObject(parsedJson.mcpServers))) {
          throw new SyntaxError('Expected object with optional mcpServers object');
        }
        oldEntry = Object.hasOwn(parsedJson?.mcpServers ?? {}, 'ariq') ? parsedJson.mcpServers.ariq : null;
      } catch (err) {
        if (action !== 'doctor') bad(`Invalid JSON config (${err.message}); preserved`);
        configInvalid = true;
      }
      if (!configInvalid && host === 'claude' && stamp && action !== 'doctor' && hash(cs.bytes) !== stamp.configHash) {
        bad('Claude config edited; preserved. Use manual reconciliation.');
      }
    }
  }

  const allowDisabledFalse = host === 'antigravity';
  const expectedRef = stamp?.node ? { command: stamp.node, args: [runtime], env: { ARIQ_ANONYMOUS: '1' } } : entry;
  if (configInvalid) {
    configState = 'invalid_config';
  } else if (oldEntry) {
    configState =
      sameEntry(oldEntry, entry, allowDisabledFalse) || sameEntry(oldEntry, expectedRef, allowDisabledFalse)
        ? 'configured_matching_scope'
        : 'configured_other';
  }

  const presentHashes = Object.fromEntries([...installed].map(([rel, p]) => [rel, hash(snapshot(root, p).bytes)]));
  const skillOk =
    !!stamp &&
    !!presentHashes['SKILL.md'] &&
    Object.keys(presentHashes).length === Object.keys(stamp.files).length &&
    Object.entries(stamp.files).every(([k, v]) => presentHashes[k] === v);

  const shippedExists = fs.existsSync(shipped);
  const shippedBytes = shippedExists ? fs.readFileSync(shipped) : null;
  const runtimeStatus = classifyRuntime(stamp, rt, shippedBytes);
  const runtimeOwned = !!(stamp && rt && hash(rt.bytes) === stamp.runtimeHash);
  const runtimeCurrent = runtimeStatus === 'current';

  if (action === 'doctor') {
    const status = {
      host,
      scope,
      skillInstalled: skillOk ? 'verified' : installed.size ? 'present_unverified' : 'absent',
      runtimeStatus,
      ...(receiptCorrupt ? { receiptStatus: 'corrupt' } : {}),
      scopeConfig: configState,
      mcpRegistered: configInvalid
        ? 'invalid_config'
        : oldEntry
          ? 'declared_not_host_verified'
          : 'missing_in_selected_scope',
      serverReachable: 'not_probed',
      toolsAvailable: 'not_probed',
      hostConversationVerified: 'not_tested',
      effectiveHostView: 'not_tested',
      configSource: 'selected scope only',
      smoke: null,
    };
    // Never execute an unverified, outdated, or foreign runtime just because config points at it.
    if (!receiptCorrupt && configState === 'configured_matching_scope' && runtimeOwned && runtimeCurrent) {
      try {
        status.smoke = await probeRuntime(runtime);
        status.serverReachable = 'verified';
        status.toolsAvailable = 'verified';
      } catch {
        status.serverReachable = 'not_verified';
        status.toolsAvailable = 'not_verified';
      }
    }
    if (hostCli) {
      if (!['codex', 'antigravity'].includes(host) || !path.isAbsolute(hostCli)) {
        bad('Explicit absolute Codex or Antigravity CLI required');
      }
      if (host === 'codex') {
        const r = spawnSync(hostCli, ['mcp', 'get', 'ariq', '--json'], {
          cwd: root,
          encoding: 'utf8',
          timeout: 8000,
          maxBuffer: 128 * 1024,
        });
        status.effectiveHostView = 'not_verified';
        if (r.status === 0) {
          let v;
          try {
            v = JSON.parse(r.stdout);
          } catch {
            // Do not leak raw host stdout in diagnostics.
          }
          const t = v?.transport;
          if (
            v?.enabled === true &&
            t?.type === 'stdio' &&
            sameEntry({ command: t.command, args: t.args, env: t.env }, entry) &&
            !(t.env_vars?.length) &&
            !t.cwd
          ) {
            status.effectiveHostView = 'verified';
            status.mcpRegistered = 'verified_effective_host_view';
          }
        }
      } else {
        const r = spawnSync(hostCli, ['mcp', 'list'], {
          cwd: root,
          env: { PATH: process.env.PATH, HOME: root },
          encoding: 'utf8',
          timeout: 8000,
          maxBuffer: 128 * 1024,
        });
        status.effectiveHostView = 'not_verified';
        if (r.status === 0 && parseAgyMcpListMatch(r.stdout || '', entry)) {
          status.effectiveHostView = 'verified';
          status.mcpRegistered = 'verified_effective_host_view';
        }
      }
    }
    const localChecksOK =
      !receiptCorrupt &&
      status.skillInstalled === 'verified' &&
      status.runtimeStatus === 'current' &&
      status.toolsAvailable === 'verified';
    const hostChecked = !!hostCli;
    return {
      ...status,
      localChecksOK,
      status: !localChecksOK
        ? 'local_checks_incomplete'
        : !hostChecked
          ? 'local_ready_host_unverified'
          : status.effectiveHostView === 'verified'
            ? 'effective_registry_verified'
            : 'host_not_verified',
      ok: localChecksOK && (!hostChecked || status.effectiveHostView === 'verified'),
    };
  }

  if (!['install', 'update', 'uninstall'].includes(action)) bad(help);
  const remove = action === 'uninstall';
  if (!remove && !shippedBytes) {
    bad('Built runtime dist/server.mjs not found; run "npm run build" first.');
  }

  if (!stamp) {
    if (action !== 'install') bad('No ownership receipt: refusing to modify');
    if (stat(dir) || stat(skill) || oldEntry !== null || (host === 'claude' && cs)) {
      bad('Existing runtime, skill, or host registration/config is not ours: preserved');
    }
  } else {
    if (!runtimeOwned || !skillOk || !oldEntry) bad('Owned files or registration modified/missing; preserved');
    const expectedOld = { command: stamp.node, args: [runtime], env: { ARIQ_ANONYMOUS: '1' } };
    if (!sameEntry(oldEntry, expectedOld, allowDisabledFalse)) {
      bad('Effective scoped entry modified; preserved');
    }
  }

  const txn = new Transaction(root);
  const newFiles = {};
  for (const [rel, p] of desired) {
    const bytes = fs.readFileSync(p);
    newFiles[rel] = hash(bytes);
    if (!remove) txn.plan(path.join(skill, rel), body(bytes));
  }
  for (const [rel, p] of installed) {
    if (remove || !desired.has(rel)) txn.plan(p, null);
  }
  const bundle = remove ? null : shippedBytes;
  txn.plan(runtime, remove ? null : body(bundle), rt);

  const configCreated = stamp ? stamp.configCreated : !cs;
  let nextConfig = '';
  let deleteConfig = false;
  let newConfigHash;

  if (host === 'codex') {
    nextConfig = remove ? remaining : remaining + expectedBlock;
    if (!remove ? !sameEntry(tomlEntry(nextConfig), entry) : tomlEntry(nextConfig) !== null) {
      bad('Planned TOML entry not equivalent; preserved');
    }
    deleteConfig = remove && configCreated && nextConfig === '';
    newConfigHash = hash(expectedBlock);
  } else if (host === 'claude') {
    const jsonText = JSON.stringify({ mcpServers: { ariq: entry } }, null, 2) + '\n';
    nextConfig = remove ? '' : jsonText;
    deleteConfig = remove && configCreated && nextConfig === '';
    newConfigHash = hash(jsonText);
  } else {
    // Antigravity user-scope: surgical merge preserving all unrelated keys & servers.
    const nextDoc = parsedJson ? structuredClone(parsedJson) : {};
    const nextServers = isPlainObject(nextDoc.mcpServers) ? { ...nextDoc.mcpServers } : {};
    if (remove) {
      delete nextServers.ariq;
      nextDoc.mcpServers = nextServers;
      const otherTopKeys = Object.keys(nextDoc).filter((k) => k !== 'mcpServers');
      if (configCreated && Object.keys(nextServers).length === 0 && otherTopKeys.length === 0) {
        deleteConfig = true;
      } else {
        nextConfig = JSON.stringify(nextDoc, null, 2) + '\n';
      }
    } else {
      nextServers.ariq = entry;
      nextDoc.mcpServers = nextServers;
      nextConfig = JSON.stringify(nextDoc, null, 2) + '\n';
    }
    newConfigHash = hash(JSON.stringify(entry));
  }

  txn.plan(config, deleteConfig ? null : { bytes: Buffer.from(nextConfig), mode: cs?.mode ?? 0o600 }, cs);

  const allowedDirs = new Set();
  for (const p of [...txn.ops.map((o) => o.p), receipt]) {
    for (let d = path.dirname(p); d !== root; d = path.dirname(d)) {
      inside(root, d, 'dir');
      allowedDirs.add(path.relative(root, d));
    }
  }
  const earlier = stamp?.createdDirs ?? [];
  if (!Array.isArray(earlier) || earlier.some((d) => typeof d !== 'string')) {
    bad('Invalid created-directory receipt; preserved');
  }
  const createdDirs = [
    ...new Set([...earlier.filter((d) => allowedDirs.has(d)), ...[...allowedDirs].filter((d) => !stat(path.join(root, d)))]),
  ].sort();
  const newStamp = {
    type: 'ariq-scoped-v1',
    createdDirs,
    host,
    scope,
    node: process.execPath,
    files: newFiles,
    runtimeHash: remove ? null : hash(bundle),
    configHash: newConfigHash,
    ...(host === 'antigravity' ? { entryHash: hash(JSON.stringify(entry)) } : {}),
    configCreated,
  };
  txn.plan(receipt, remove ? null : body(JSON.stringify(newStamp) + '\n'), rs);

  const lock = path.join(root, '.ariq-scoped-manager.lock');
  const fd = fs.openSync(lock, 'wx', 0o600);
  try {
    const res = await txn.commit(async () => {
      if (hooks.afterWrite) await hooks.afterWrite();
      if (remove) {
        if (snapshot(root, receipt) || snapshot(root, runtime) || tree(skill).size) {
          bad('Uninstall verification failed');
        }
        return { ok: true, removed: 'owned skill, runtime, scope entry and receipt', host, scope };
      }
      const check = await manage({ action: 'doctor', host, scope, root });
      if (!check.ok) bad('Post-install local verification failed');
      return check;
    });
    if (remove) {
      for (const rel of earlier.filter((d) => allowedDirs.has(d)).sort((a, b) => b.length - a.length)) {
        const d = path.join(root, rel);
        try {
          inside(root, d, 'dir');
          fs.rmdirSync(d);
        } catch {
          // Not empty, not owned, or unsafe.
        }
      }
    }
    return res;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

export { help };
