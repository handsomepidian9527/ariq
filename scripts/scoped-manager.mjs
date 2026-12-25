import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hash, inside, snapshot, stat, tree, Transaction } from './scoped-files.mjs';
import { probeRuntime } from './probe-runtime.mjs';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shipped = path.join(pkg, 'dist', 'server.mjs');
const parsersBundle = path.join(pkg, 'dist', 'config-parsers.mjs');
const sourceSkill = path.join(pkg, 'skills', 'ariq');
const body = (s) => ({ bytes: Buffer.from(s), mode: 0o600 });
const BEGIN = '# BEGIN ARIQ scoped manager v1';
const END = '# END ARIQ scoped manager v1';

const SUPPORTED_HOSTS = ['codex', 'claude', 'antigravity'];

let cachedParsers = null;
async function loadParsers() {
  if (cachedParsers) return cachedParsers;
  if (!fs.existsSync(parsersBundle)) {
    bad('Built runtime dist/server.mjs or dist/config-parsers.mjs not found; run "npm run build" first.');
  }
  cachedParsers = await import(pathToFileURL(parsersBundle).href);
  return cachedParsers;
}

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

function tomlEntry(parseTomlConfig, text) {
  try {
    return parseTomlConfig(text);
  } catch (err) {
    bad(`Cannot validate TOML (invalid config: ${err.message}); no mutation`);
  }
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

function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;]*m/g, '');
}

function unquoteCliToken(raw) {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1);
  }
  return raw;
}

function splitCliTokens(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      let end = i + 1;
      let closed = false;
      while (end < text.length) {
        if (ch === '"' && text[end] === '\\' && end + 1 < text.length) {
          end += 2;
          continue;
        }
        if (text[end] === ch) {
          closed = true;
          break;
        }
        end += 1;
      }
      if (!closed) return null;
      if (end + 1 < text.length && !/\s/.test(text[end + 1])) return null;
      tokens.push(unquoteCliToken(text.slice(i, end + 1)));
      i = end + 1;
    } else {
      let end = i;
      while (end < text.length && !/\s/.test(text[end])) {
        if (text[end] === '"' || text[end] === "'") return null;
        end += 1;
      }
      tokens.push(text.slice(i, end));
      i = end;
    }
  }
  return tokens;
}

/**
 * Matches CLI argument display strictly: accepts exact unquoted join (preserving
 * existing behavior) or properly tokenized quoted form (for paths with spaces).
 */
function matchesCliArgString(observed, expectedArgs) {
  const clean = stripAnsi(observed).trim();
  const expected = expectedArgs.join(' ');
  if (clean === expected) return true;
  if (!clean.includes('"') && !clean.includes("'")) return false;
  const tokens = splitCliTokens(clean);
  if (!tokens || tokens.length !== expectedArgs.length) return false;
  return tokens.every((tok, idx) => tok === expectedArgs[idx]);
}

/**
 * Parses `agy mcp list` tabular output strictly: succeeds ONLY when there is
 * exactly one `ariq` row and it matches `stdio`, `enabled`, and the exact
 * expected command string (or quoted form when paths contain spaces).
 * Duplicate, contradictory, ANSI-corrupted, or JSON/reformatted rows fail closed.
 */
export function parseAgyMcpListMatch(stdout, entry) {
  const expectedParts = [entry.command, ...entry.args];
  const ariqRows = [];
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const line = stripAnsi(rawLine).trim();
    if (!line || /^NAME\s+TYPE\s+STATUS\s+/i.test(line) || /^No MCP servers/i.test(line)) continue;
    const firstToken = line.split(/\s+/, 1)[0];
    if (firstToken !== 'ariq') continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (!m) return false;
    ariqRows.push({ type: m[2], status: m[3], command: m[4].trim() });
  }
  if (ariqRows.length !== 1) return false;
  const row = ariqRows[0];
  return row.type === 'stdio' && row.status === 'enabled' && matchesCliArgString(row.command, expectedParts);
}

/**
 * Reads `claude mcp get ariq` (human-readable; no JSON mode in Claude Code 2.1.355).
 * Fails closed: anything other than the exact expected project entry with an
 * explicit Connected status is reported as a non-verified state.
 */
export function parseClaudeMcpGet(stdout, entry) {
  const cleanStdout = stripAnsi(stdout);
  const fields = {};
  for (const rawLine of cleanStdout.split(/\r?\n/)) {
    const m = rawLine.match(/^ {2}(Scope|Status|Type|Command|Args): ?(.*)$/);
    if (!m) continue;
    if (m[1] in fields) return 'not_verified';
    fields[m[1]] = m[2].trim();
  }
  if (Object.keys(fields).length === 0) {
    const trimmed = cleanStdout.trim();
    if (!trimmed || /\bno mcp server\b|\bnot found\b|\bunknown server\b/i.test(trimmed)) {
      return 'other_scope_or_missing';
    }
    return 'not_verified';
  }
  if (!/^Project config\b/.test(fields.Scope || '')) return 'other_scope_or_missing';
  const expectedArgs = Array.isArray(entry.args) ? entry.args : [];
  if (
    fields.Type !== 'stdio' ||
    !matchesCliArgString(fields.Command || '', [entry.command]) ||
    !matchesCliArgString(fields.Args || '', expectedArgs)
  ) {
    return 'different_entry';
  }
  const label = (fields.Status || '').replace(/^[^A-Za-z]+/, '');
  if (/^Connected$/.test(label)) return 'verified';
  if (/^Pending approval\b/.test(label)) return 'pending_approval';
  if (/^Rejected\b/.test(label)) return 'rejected_by_user';
  if (/^Failed\b/.test(label)) return 'failed_to_connect';
  return 'not_verified';
}

/**
 * Parses `codex mcp get ariq --json` strictly and fail-closed.
 * Returns 'verified' only when the JSON shape matches the expected enabled stdio entry
 * with no extra env_vars, cwd, or unexpected env keys.
 */
export function parseCodexMcpGetJson(stdout, entry) {
  let v;
  try {
    v = JSON.parse(String(stdout));
  } catch {
    return 'not_verified';
  }
  if (!isPlainObject(v) || v.enabled !== true || !isPlainObject(v.transport)) {
    return 'not_verified';
  }
  const t = v.transport;
  if (
    t.type === 'stdio' &&
    sameEntry({ command: t.command, args: t.args, env: t.env }, entry) &&
    (t.env_vars === undefined || t.env_vars === null || (Array.isArray(t.env_vars) && t.env_vars.length === 0)) &&
    !t.cwd
  ) {
    return 'verified';
  }
  return 'not_verified';
}

/**
 * Static check only. The receipt and host config live in a project directory that
 * may come from someone else, so doctor never executes the command they name.
 */
function classifyRegisteredCommand(command) {
  if (typeof command !== 'string' || !path.isAbsolute(command)) return 'unsupported';
  try {
    if (!fs.statSync(command).isFile()) return 'missing';
    fs.accessSync(command, fs.constants.X_OK);
    const left = fs.realpathSync(command);
    const right = fs.realpathSync(process.execPath);
    const same = process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
    return same ? 'same_node_as_doctor' : 'present_not_executed';
  } catch {
    return 'missing';
  }
}

const CLAUDE_NEXT_STEP = {
  pending_approval: 'Run `claude` in this project once and approve the "ariq" MCP server; until then its tools are unavailable.',
  rejected_by_user: 'The "ariq" MCP server was rejected in this project; re-enable it with /mcp inside Claude Code.',
  failed_to_connect: 'Claude Code could not start the registered command; run "update" to re-register the current Node.js.',
};

const HOST_VIEW_STAGES = {
  verified: ['approved', 'connected'],
  pending_approval: ['pending', 'not_connected'],
  rejected_by_user: ['rejected', 'not_connected'],
  failed_to_connect: ['approved', 'not_connected'],
};

/**
 * Read-only, zero-secret inspection of effective GitHub credential resolution
 * matching `src/infrastructure/github/token.ts` precedence.
 * Never returns token values, never follows symlinks, never exposes absolute home paths,
 * and does not execute `gh auth token`.
 */
export function inspectDoctorGithubAuth({
  configEnv = null,
  processEnv = process.env,
  homeDir = os.homedir(),
} = {}) {
  const VALID_TOKEN = /^[\x21-\x7e]+$/;
  const cfg = isPlainObject(configEnv) ? configEnv : {};
  const proc = processEnv && typeof processEnv === 'object' ? processEnv : {};
  const readVal = (key) => {
    const raw = Object.hasOwn(cfg, key) ? cfg[key] : proc[key];
    return typeof raw === 'string' ? raw.trim() : '';
  };

  const hasCfgAnon = Object.hasOwn(cfg, 'ARIQ_ANONYMOUS');
  const cfgAnon = cfg.ARIQ_ANONYMOUS === '1';
  const procAnon = proc.ARIQ_ANONYMOUS === '1';
  const forcedAnonymousBy = hasCfgAnon
    ? cfgAnon
      ? procAnon
        ? 'both'
        : 'mcp_config'
      : null
    : procAnon
      ? 'process_env'
      : null;

  const ownToken = readVal('ARIQ_GITHUB_TOKEN');
  const githubToken = readVal('GITHUB_TOKEN');
  const hasOwnToken = Boolean(ownToken);
  const hasGithubToken = Boolean(githubToken);
  const ghFallbackDisabled = readVal('ARIQ_NO_GH_TOKEN') === '1';

  const xdgHome = readVal('XDG_CONFIG_HOME');
  const hasExplicitHome = Object.hasOwn(cfg, 'HOME') || Object.hasOwn(proc, 'HOME');
  const effectiveHome = hasExplicitHome ? readVal('HOME') : homeDir;
  const tokenPath = xdgHome
    ? path.join(xdgHome, 'ariq', 'token')
    : effectiveHome
      ? path.join(effectiveHome, '.config', 'ariq', 'token')
      : null;
  const tokenLabel = xdgHome ? 'file:$XDG_CONFIG_HOME/ariq/token' : 'file:~/.config/ariq/token';

  let tokenFileStatus = 'absent';
  let tokenFileValid = false;
  if (tokenPath) {
    try {
      const st = fs.lstatSync(tokenPath);
      if (st.isSymbolicLink() || !st.isFile()) {
        tokenFileStatus = 'symlink_or_non_regular';
      } else {
        const content = fs.readFileSync(tokenPath, 'utf8').trim();
        if (!content) {
          tokenFileStatus = 'present_empty';
        } else {
          tokenFileStatus = 'present_non_empty';
          tokenFileValid = VALID_TOKEN.test(content);
        }
      }
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined;
      tokenFileStatus = code === 'ENOENT' || code === 'ENOTDIR' ? 'absent' : 'unreadable';
    }
  }

  const presentSources = [];
  if (hasOwnToken) presentSources.push('env:ARIQ_GITHUB_TOKEN');
  if (tokenFileStatus === 'present_non_empty') presentSources.push(tokenLabel);
  else if (tokenFileStatus === 'unreadable') presentSources.push('file_unreadable');
  else if (tokenFileStatus === 'symlink_or_non_regular') presentSources.push('file_symlink_or_non_regular');
  if (hasGithubToken) presentSources.push('env:GITHUB_TOKEN');

  const envVarsPresent = {
    ARIQ_ANONYMOUS: forcedAnonymousBy !== null,
    ARIQ_NO_GH_TOKEN: ghFallbackDisabled,
    ARIQ_GITHUB_TOKEN: hasOwnToken,
    GITHUB_TOKEN: hasGithubToken,
  };

  if (forcedAnonymousBy !== null) {
    return {
      mode: 'anonymous',
      anonymous: true,
      forcedAnonymousBy,
      credentialSource: 'none',
      ghFallbackDisabled,
      envVarsPresent,
      tokenFilePresent: tokenFileStatus === 'present_non_empty',
      shadowedCredentialSources: presentSources,
      note:
        presentSources.length > 0
          ? 'ARIQ_ANONYMOUS=1 skips all credential discovery, shadowing configured token source(s). Remove ARIQ_ANONYMOUS=1 and restart the host to use a token.'
          : 'ARIQ_ANONYMOUS=1 forces anonymous mode (60 core req/hr per IP, 10 search req/min).',
    };
  }

  let mode = 'unauthenticated_or_gh_fallback';
  let credentialSource = 'gh_cli_fallback_unchecked';
  let note =
    'No env/file token detected; ARIQ may fall back to `gh auth token` at runtime (not executed by doctor). Prefer a public-only read-only Fine-grained PAT or set ARIQ_ANONYMOUS=1.';
  if (hasOwnToken) {
    if (VALID_TOKEN.test(ownToken)) {
      mode = 'authenticated';
      credentialSource = 'env:ARIQ_GITHUB_TOKEN';
      note = 'Configured via ARIQ_GITHUB_TOKEN (value not inspected or logged). Restart the host after changing credentials.';
    } else {
      mode = 'error';
      credentialSource = 'invalid:env:ARIQ_GITHUB_TOKEN';
      note = 'ARIQ_GITHUB_TOKEN contains invalid characters (spaces or non-ASCII); ARIQ will reject it at runtime (value redacted).';
    }
  } else if (tokenFileStatus === 'present_non_empty') {
    if (tokenFileValid) {
      mode = 'authenticated';
      credentialSource = tokenLabel;
      note = `Configured via ${tokenLabel} (value not inspected or logged). Restart the host after changing credentials.`;
    } else {
      mode = 'error';
      credentialSource = `invalid:${tokenLabel}`;
      note = `Token file (${tokenLabel}) contains invalid characters (spaces or non-ASCII); ARIQ will reject it at runtime (value redacted).`;
    }
  } else if (tokenFileStatus === 'unreadable') {
    mode = 'error';
    credentialSource = 'file_unreadable';
    note = `Token file (${tokenLabel}) exists but cannot be read; check permissions.`;
  } else if (tokenFileStatus === 'symlink_or_non_regular') {
    mode = 'unverified';
    credentialSource = 'file_symlink_or_non_regular';
    note = `Token file (${tokenLabel}) is a symlink or non-regular file; doctor did not read it.`;
  } else if (hasGithubToken) {
    if (VALID_TOKEN.test(githubToken)) {
      mode = 'authenticated';
      credentialSource = 'env:GITHUB_TOKEN';
      note = 'Configured via GITHUB_TOKEN (value not inspected or logged). Restart the host after changing credentials.';
    } else {
      mode = 'error';
      credentialSource = 'invalid:env:GITHUB_TOKEN';
      note = 'GITHUB_TOKEN contains invalid characters (spaces or non-ASCII); ARIQ will reject it at runtime (value redacted).';
    }
  } else if (ghFallbackDisabled) {
    mode = 'anonymous';
    credentialSource = 'none';
    note = 'No env/file token detected and ARIQ_NO_GH_TOKEN=1 disables gh fallback; running anonymously.';
  }

  return {
    mode,
    anonymous: credentialSource === 'none',
    forcedAnonymousBy: null,
    credentialSource,
    ghFallbackDisabled,
    envVarsPresent,
    tokenFilePresent: tokenFileStatus === 'present_non_empty',
    shadowedCredentialSources: [],
    note,
  };
}

/**
 * Separates what each check can prove. A later stage is never inferred from an earlier one,
 * and doctor's own bundle probe (`localBundleProbe`) says nothing about the host.
 */
export function doctorStages(status, host, hostChecked) {
  const [userApproval, hostConnected] = !hostChecked
    ? ['not_checked', 'not_checked']
    : host === 'claude'
      ? (HOST_VIEW_STAGES[status.effectiveHostView] ?? ['unknown', 'unknown'])
      : ['not_reported_by_host_cli', 'not_reported_by_host_cli'];
  const stages = {
    installed: status.skillInstalled === 'verified' && status.runtimeStatus === 'current' ? 'verified' : 'not_verified',
    registered: status.scopeConfig === 'configured_matching_scope' ? 'verified' : status.mcpRegistered,
    userApproval,
    hostConnected,
    hostToolsUsable: 'not_verified',
  };
  let verifiedUpTo = 'none';
  for (const [name, good] of [['installed', 'verified'], ['registered', 'verified'], ['userApproval', 'approved'], ['hostConnected', 'connected']]) {
    if (stages[name] !== good) break;
    verifiedUpTo = name;
  }
  return { stages, verifiedUpTo };
}

const help =
  'ariq install|update|uninstall|doctor --host codex|claude|antigravity --scope project|user [--target PROJECT] [doctor: --host-cli /absolute/path/to/codex|agy|claude]\n' +
  'Codex managed registration: project or user scope, bundled smol-toml validation (no Python required).\n' +
  'Claude managed registration: project-only, lossless merge of mcpServers.ariq into .mcp.json (other servers preserved).\n' +
  'Antigravity managed registration: user-only (~/.gemini/config/mcp_config.json, lossless surgical merge via bundled jsonc-parser).\n' +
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
    if (action !== 'doctor' || !path.isAbsolute(hostCli)) {
      bad('Only doctor accepts an explicit absolute --host-cli');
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

function normalizeReceiptFiles(files) {
  if (!isPlainObject(files)) return null;
  const out = Object.create(null);
  for (const [k, v] of Object.entries(files)) {
    const norm = k.replace(/\\/g, '/');
    if (norm in out) return null;
    out[norm] = v;
  }
  return out;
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
  const { parseTomlConfig, inspectJsonConfig, editMcpJsonConfig } = await loadParsers();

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
  let hasAriqKey = false;
  let oldEntry = undefined;
  let hasMcpServers = false;
  let configState = 'missing';
  let configInvalid = textInvalid;

  if (!configInvalid) {
    if (host === 'codex') {
      try {
        const info = tomlEntry(parseTomlConfig, text);
        hasAriqKey = info.hasAriqKey;
        oldEntry = info.ariqValue;
        if (stamp && action !== 'doctor') {
          remaining = stripOwned(text, stamp.configHash);
          if (tomlEntry(parseTomlConfig, remaining).hasAriqKey) {
            bad('Conflicting external registration; preserved');
          }
        } else if (!stamp && action !== 'doctor' && (text.includes(BEGIN) || text.includes(END))) {
          bad('Unowned manager markers; preserved');
        }
      } catch (err) {
        if (action !== 'doctor') throw err;
        configInvalid = true;
      }
    } else if (cs) {
      try {
        const info = inspectJsonConfig(text);
        hasMcpServers = info.hasMcpServers;
        hasAriqKey = info.hasAriqKey;
        oldEntry = info.ariqValue;
      } catch (err) {
        if (action !== 'doctor') bad(`Invalid JSON config (${err.message}); preserved`);
        configInvalid = true;
      }
    }
  }

  const allowDisabledFalse = host === 'antigravity';
  const expectedRef = stamp?.node ? { command: stamp.node, args: [runtime], env: { ARIQ_ANONYMOUS: '1' } } : entry;
  if (configInvalid) {
    configState = 'invalid_config';
  } else if (!hasAriqKey) {
    configState = 'missing';
  } else if (sameEntry(oldEntry, entry, allowDisabledFalse) || sameEntry(oldEntry, expectedRef, allowDisabledFalse)) {
    configState = 'configured_matching_scope';
  } else {
    configState = 'configured_other';
  }

  const presentHashes = Object.fromEntries([...installed].map(([rel, p]) => [rel, hash(snapshot(root, p).bytes)]));
  const normalizedReceiptFiles = stamp ? normalizeReceiptFiles(stamp.files) : null;
  const skillOk =
    !!normalizedReceiptFiles &&
    !!presentHashes['SKILL.md'] &&
    Object.keys(presentHashes).length === Object.keys(normalizedReceiptFiles).length &&
    Object.entries(normalizedReceiptFiles).every(([k, v]) => presentHashes[k] === v);

  const shippedExists = fs.existsSync(shipped);
  const shippedBytes = shippedExists ? fs.readFileSync(shipped) : null;
  const runtimeStatus = classifyRuntime(stamp, rt, shippedBytes);
  const runtimeOwned = !!(stamp && rt && hash(rt.bytes) === stamp.runtimeHash);
  const runtimeCurrent = runtimeStatus === 'current';

  if (action === 'doctor') {
    const mcpRegistered = configInvalid
      ? 'invalid_config'
      : !hasAriqKey
        ? 'missing_in_selected_scope'
        : configState === 'configured_other'
          ? 'conflict_or_other_entry'
          : 'declared_not_host_verified';

    const status = {
      host,
      scope,
      skillInstalled: skillOk ? 'verified' : installed.size ? 'present_unverified' : 'absent',
      runtimeStatus,
      ...(receiptCorrupt ? { receiptStatus: 'corrupt' } : {}),
      scopeConfig: configState,
      mcpRegistered,
      registeredCommand: configState === 'configured_matching_scope' ? classifyRegisteredCommand(oldEntry.command) : 'not_checked',
      serverReachable: 'not_probed',
      toolsAvailable: 'not_probed',
      hostConversationVerified: 'not_tested',
      effectiveHostView: 'not_tested',
      configSource: 'selected scope only',
      githubAuth: inspectDoctorGithubAuth({
        configEnv: isPlainObject(oldEntry) ? oldEntry.env : null,
        processEnv: process.env,
        homeDir: scope === 'user' ? root : os.homedir(),
      }),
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
      if (!path.isAbsolute(hostCli)) bad('Explicit absolute host CLI path required');
      if (host === 'codex') {
        const r = spawnSync(hostCli, ['mcp', 'get', 'ariq', '--json'], {
          cwd: root,
          encoding: 'utf8',
          timeout: 8000,
          maxBuffer: 128 * 1024,
        });
        status.effectiveHostView =
          r.status === 0 && configState === 'configured_matching_scope'
            ? parseCodexMcpGetJson(r.stdout || '', oldEntry)
            : 'not_verified';
        if (status.effectiveHostView === 'verified') status.mcpRegistered = 'verified_effective_host_view';
      } else if (host === 'claude') {
        // Approval state lives in the user's own Claude config, so the CLI needs the normal environment.
        const r = spawnSync(hostCli, ['mcp', 'get', 'ariq'], {
          cwd: root,
          encoding: 'utf8',
          timeout: 30000,
          maxBuffer: 128 * 1024,
        });
        status.effectiveHostView =
          r.status === 0 && configState === 'configured_matching_scope'
            ? parseClaudeMcpGet(r.stdout || '', oldEntry)
            : 'not_verified';
        if (status.effectiveHostView === 'verified') status.mcpRegistered = 'verified_effective_host_view';
        if (CLAUDE_NEXT_STEP[status.effectiveHostView]) status.nextStep = CLAUDE_NEXT_STEP[status.effectiveHostView];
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
      if (status.effectiveHostView === 'not_verified' && !status.nextStep) {
        status.nextStep =
          'Host CLI check could not verify the "ariq" entry (CLI exited non-zero, timed out, or returned an unrecognized output format). Inspect the registration directly with your host CLI.';
      }
    }
    const commandOK = ['same_node_as_doctor', 'present_not_executed'].includes(status.registeredCommand);
    if (status.registeredCommand === 'missing') {
      status.nextStep = 'The registered Node.js executable no longer exists; run "update" with the Node.js you want to use.';
    } else if (status.runtimeStatus === 'outdated') {
      status.nextStep = 'The installed ARIQ is a different build; run "update" first.';
    } else if (host === 'claude' && !hostCli && commandOK) {
      status.nextStep =
        'Claude Code asks for approval before starting project MCP servers: run `claude` here and approve "ariq", or re-run doctor with --host-cli to check.';
    }
    const localChecksOK =
      !receiptCorrupt &&
      commandOK &&
      status.skillInstalled === 'verified' &&
      status.runtimeStatus === 'current' &&
      status.toolsAvailable === 'verified';
    const hostChecked = !!hostCli;
    return {
      ...status,
      ...doctorStages(status, host, hostChecked),
      localBundleProbe: status.toolsAvailable,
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
    bad('Built runtime dist/server.mjs or dist/config-parsers.mjs not found; run "npm run build" first.');
  }

  if (!stamp) {
    if (action !== 'install') bad('No ownership receipt: refusing to modify');
    if (stat(dir) || stat(skill) || hasAriqKey) {
      bad('Existing runtime, skill, or host registration/config is not ours: preserved');
    }
  } else {
    // `claude mcp remove ariq` deletes only the registration; still let uninstall clean up the files ARIQ owns.
    const detached = remove && host !== 'codex' && !hasAriqKey;
    if (!runtimeOwned || !skillOk || (!hasAriqKey && !detached)) bad('Owned files or registration modified/missing; preserved');
    const expectedOld = { command: stamp.node, args: [runtime], env: { ARIQ_ANONYMOUS: '1' } };
    if (!detached && !sameEntry(oldEntry, expectedOld, allowDisabledFalse)) {
      bad('Effective scoped entry modified; preserved');
    }
  }

  const txn = new Transaction(root);
  const newFiles = {};
  for (const [rel, p] of desired) {
    const bytes = fs.readFileSync(p);
    newFiles[rel] = hash(bytes);
    if (!remove) txn.plan(path.join(skill, ...rel.split('/')), body(bytes));
  }
  for (const [rel, p] of installed) {
    if (remove || !desired.has(rel)) txn.plan(p, null);
  }
  const bundle = remove ? null : shippedBytes;
  txn.plan(runtime, remove ? null : body(bundle), rt);

  const configCreated = stamp ? stamp.configCreated : !cs;
  // Claude receipts written before merge support only ever described a file ARIQ created itself.
  const mcpServersCreated = stamp ? Boolean(stamp.mcpServersCreated ?? stamp.configCreated) : !hasMcpServers;
  let nextConfig = '';
  let deleteConfig = false;
  let newConfigHash;
  let nextMcpServersCreated = mcpServersCreated;

  if (host === 'codex') {
    nextConfig = remove ? remaining : remaining + expectedBlock;
    const postInfo = tomlEntry(parseTomlConfig, nextConfig);
    if (!remove ? !postInfo.hasAriqKey || !sameEntry(postInfo.ariqValue, entry) : postInfo.hasAriqKey) {
      bad('Planned TOML entry not equivalent; preserved');
    }
    deleteConfig = remove && configCreated && nextConfig === '';
    newConfigHash = hash(expectedBlock);
  } else {
    // Claude .mcp.json and Antigravity mcp_config.json: lossless surgical edit via jsonc-parser,
    // preserving raw slices of all unrelated fields (including integers beyond MAX_SAFE_INTEGER).
    const editResult = editMcpJsonConfig(
      cs ? text : null,
      remove ? undefined : entry,
      { configCreated, mcpServersCreated },
    );
    deleteConfig = editResult.deleteFile;
    nextConfig = editResult.text;
    // An update sees the mcpServers key ARIQ added at install time; keep the original ownership fact.
    nextMcpServersCreated = stamp ? mcpServersCreated : editResult.mcpServersCreated;
    newConfigHash = hash(JSON.stringify(entry));
  }

  if (cs || !remove) txn.plan(config, deleteConfig ? null : { bytes: Buffer.from(nextConfig), mode: cs?.mode ?? 0o600 }, cs);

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
    ...(host !== 'codex' ? { entryHash: hash(JSON.stringify(entry)), mcpServersCreated: nextMcpServersCreated } : {}),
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
