/**
 * Bundled configuration parsers and lossless JSON editor for ARIQ's scoped manager.
 *
 * Uses mature, zero-transitive-dependency libraries bundled via esbuild into
 * `dist/config-parsers.mjs` so unpacked release tarballs require zero `npm install`
 * and zero Python installation:
 * - `smol-toml` (BSD-3-Clause): full TOML 1.0/1.1 parsing with BigInt support for 64-bit integers.
 * - `jsonc-parser` (MIT): strict validation, duplicate-key detection, and surgical text edits
 *   that preserve unrelated fields (including integers beyond Number.MAX_SAFE_INTEGER) verbatim.
 */

import {
  applyEdits,
  createScanner,
  modify,
  parseTree,
  printParseErrorCode,
  visit,
  type FormattingOptions,
  type Node,
  type ParseError,
} from 'jsonc-parser';
import { parse as parseTomlRaw } from 'smol-toml';

const MAX_CONFIG_BYTES = 8 * 1024 * 1024;
const MAX_NESTING_DEPTH = 64;

export class JsonConfigError extends SyntaxError {
  constructor(message: string) {
    super(message);
    this.name = 'JsonConfigError';
  }
}

export class TomlConfigError extends SyntaxError {
  constructor(message: string) {
    super(message);
    this.name = 'TomlConfigError';
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
}

function assertSizeLimit(text: string, ErrorCtor: new (msg: string) => Error, label: string): void {
  if (typeof text !== 'string') {
    throw new ErrorCtor(`${label} input must be a string`);
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) {
    throw new ErrorCtor(`${label} input exceeds maximum size limit`);
  }
}

export interface TomlAriqInspection {
  hasAriqKey: boolean;
  ariqValue: unknown;
}

/**
 * Parses a TOML config file using `smol-toml` with BigInt precision preservation
 * (`integersAsBigInt: 'asNeeded'`) and extracts only `mcp_servers.ariq`, explicitly
 * distinguishing key absence from present falsy/invalid values (`false`, `""`, `0`, `[]`, `{}`).
 */
export function parseTomlConfig(text: string): TomlAriqInspection {
  assertSizeLimit(text, TomlConfigError, 'TOML');
  let parsed: Record<string, unknown>;
  try {
    parsed = parseTomlRaw(text, {
      integersAsBigInt: 'asNeeded',
      maxDepth: MAX_NESTING_DEPTH,
    }) as Record<string, unknown>;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new TomlConfigError(msg);
  }
  if (!isPlainObject(parsed)) {
    throw new TomlConfigError('Root TOML document must be a table');
  }
  const hasServers = Object.hasOwn(parsed, 'mcp_servers');
  const servers = hasServers ? parsed.mcp_servers : {};
  if (hasServers && !isPlainObject(servers)) {
    throw new TomlConfigError('mcp_servers must be a table');
  }
  const serversObj = servers as Record<string, unknown>;
  const hasAriqKey = Object.hasOwn(serversObj, 'ariq');
  return {
    hasAriqKey,
    ariqValue: hasAriqKey ? serversObj.ariq : undefined,
  };
}

export interface JsonConfigInspection {
  parsed: Record<string, unknown>;
  hasMcpServers: boolean;
  hasAriqKey: boolean;
  ariqValue: unknown;
  topKeys: string[];
  mcpServerKeys: string[];
}

/**
 * Validates strict RFC 8259 JSON (no comments, no trailing commas) AND rejects
 * duplicate object keys at every nesting depth using `jsonc-parser`'s streaming visitor.
 * Never re-serializes unrelated fields.
 */
export function inspectJsonConfig(text: string): JsonConfigInspection {
  assertSizeLimit(text, JsonConfigError, 'JSON');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new JsonConfigError(`Invalid JSON syntax: ${msg}`);
  }

  const keyStacks: Array<Set<string>> = [];
  let visitorError: string | null = null;
  let duplicateKey: string | null = null;
  let commentFound = false;

  visit(
    text,
    {
      onObjectBegin() {
        keyStacks.push(new Set<string>());
      },
      onObjectEnd() {
        keyStacks.pop();
      },
      onObjectProperty(property) {
        const current = keyStacks[keyStacks.length - 1];
        if (!current) return;
        if (current.has(property)) {
          duplicateKey ??= property;
        } else {
          current.add(property);
        }
      },
      onComment() {
        commentFound = true;
      },
      onError(error) {
        visitorError ??= printParseErrorCode(error);
      },
    },
    { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false },
  );

  if (commentFound) {
    throw new JsonConfigError('Comments are not permitted in strict JSON config');
  }
  if (visitorError) {
    throw new JsonConfigError(`JSON validation error: ${visitorError}`);
  }
  if (duplicateKey !== null) {
    throw new JsonConfigError(`Duplicate JSON key "${duplicateKey}"; refusing ambiguous config`);
  }

  if (!isPlainObject(parsed)) {
    throw new JsonConfigError('Expected top-level JSON object');
  }
  const hasMcpServers = Object.hasOwn(parsed, 'mcpServers');
  let mcpServersObj: Record<string, unknown> | null = null;
  if (hasMcpServers) {
    if (!isPlainObject(parsed.mcpServers)) {
      throw new JsonConfigError('Expected "mcpServers" to be an object');
    }
    mcpServersObj = parsed.mcpServers;
  }

  const hasAriqKey = mcpServersObj !== null && Object.hasOwn(mcpServersObj, 'ariq');
  return {
    parsed,
    hasMcpServers,
    hasAriqKey,
    ariqValue: hasAriqKey ? mcpServersObj!.ariq : undefined,
    topKeys: Object.keys(parsed),
    mcpServerKeys: mcpServersObj ? Object.keys(mcpServersObj) : [],
  };
}

function getPropertyValueSlices(text: string, objectNode: Node): Map<string, string> {
  const slices = new Map<string, string>();
  if (objectNode.type !== 'object' || !objectNode.children) return slices;
  for (const prop of objectNode.children) {
    if (prop.type === 'property' && prop.children && prop.children.length === 2) {
      const keyNode = prop.children[0];
      const valNode = prop.children[1];
      if (!keyNode || !valNode) continue;
      slices.set(String(keyNode.value), text.slice(valNode.offset, valNode.offset + valNode.length));
    }
  }
  return slices;
}

function parseStrictTree(text: string): Node {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, {
    disallowComments: true,
    allowTrailingComma: false,
    allowEmptyContent: false,
  });
  if (errors.length > 0 || !root || root.type !== 'object') {
    throw new JsonConfigError('Cannot construct lossless JSON syntax tree for config');
  }
  return root;
}

function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const match = text.match(/\n([ \t]+)"/);
  const indent = match?.[1];
  if (indent) {
    if (indent.startsWith('\t')) {
      return { insertSpaces: false, tabSize: 2, eol };
    }
    return { insertSpaces: true, tabSize: Math.min(8, Math.max(2, indent.length)), eol };
  }
  return { insertSpaces: true, tabSize: 2, eol };
}

const JSON_EOF = 17; // jsonc-parser SyntaxKind.EOF (const enum; safe under isolatedModules)

function jsonTokensEqual(a: string, b: string): boolean {
  if (a === b) return true;
  const sa = createScanner(a, true);
  const sb = createScanner(b, true);
  while (true) {
    const ka = sa.scan();
    const kb = sb.scan();
    if (ka !== kb) return false;
    if (ka === JSON_EOF) return true;
    // Compare exact raw token text so large integers (e.g. 9007199254740993 vs 9007199254740992),
    // decimals (1.0 vs 1), and escaped strings must match verbatim.
    if (
      a.slice(sa.getTokenOffset(), sa.getTokenOffset() + sa.getTokenLength()) !==
      b.slice(sb.getTokenOffset(), sb.getTokenOffset() + sb.getTokenLength())
    ) {
      return false;
    }
  }
}

export interface JsonEditResult {
  deleteFile: boolean;
  text: string;
  mcpServersCreated: boolean;
}

/**
 * Surgically inserts, updates, or removes `mcpServers.ariq` in shared MCP JSON configs
 * (Claude Code `.mcp.json` and Antigravity `mcp_config.json`) without re-serializing
 * unrelated fields. Verifies post-edit byte-for-byte equality of the raw JSON slice for
 * every unrelated top-level key and every unrelated `mcpServers.*` entry (fail-closed
 * against precision loss).
 */
export function editMcpJsonConfig(
  beforeText: string | null,
  entryOrUndefined: unknown,
  opts: { configCreated: boolean; mcpServersCreated: boolean },
): JsonEditResult {
  if (beforeText === null) {
    if (entryOrUndefined === undefined) {
      return { deleteFile: true, text: '', mcpServersCreated: false };
    }
    return {
      deleteFile: false,
      text: JSON.stringify({ mcpServers: { ariq: entryOrUndefined } }, null, 2) + '\n',
      mcpServersCreated: true,
    };
  }

  const beforeInfo = inspectJsonConfig(beforeText);
  const beforeTree = parseStrictTree(beforeText);
  const beforeTopSlices = getPropertyValueSlices(beforeText, beforeTree);
  const beforeMcpNode = beforeTree.children?.find(
    (p) => p.type === 'property' && p.children?.[0]?.value === 'mcpServers',
  )?.children?.[1];
  const beforeServerSlices = beforeMcpNode
    ? getPropertyValueSlices(beforeText, beforeMcpNode)
    : new Map<string, string>();

  const formattingOptions = detectFormatting(beforeText);
  const eol = formattingOptions.eol ?? '\n';
  const removing = entryOrUndefined === undefined;

  if (removing) {
    const otherTopKeys = beforeInfo.topKeys.filter((k) => k !== 'mcpServers');
    const otherServerKeys = beforeInfo.mcpServerKeys.filter((k) => k !== 'ariq');
    if (opts.configCreated && otherTopKeys.length === 0 && otherServerKeys.length === 0) {
      return { deleteFile: true, text: '', mcpServersCreated: false };
    }
  }

  let nextText: string;
  if (removing && opts.mcpServersCreated && beforeInfo.mcpServerKeys.every((k) => k === 'ariq')) {
    const edits = modify(beforeText, ['mcpServers'], undefined, { formattingOptions });
    nextText = applyEdits(beforeText, edits);
  } else {
    const edits = modify(beforeText, ['mcpServers', 'ariq'], entryOrUndefined, { formattingOptions });
    nextText = applyEdits(beforeText, edits);
  }

  if (beforeText.endsWith(eol) && !nextText.endsWith(eol)) {
    nextText += eol;
  }

  // Fail-closed post-edit integrity check: unrelated raw value slices MUST be identical.
  let afterInfo: JsonConfigInspection;
  let afterTree: Node;
  try {
    afterInfo = inspectJsonConfig(nextText);
    afterTree = parseStrictTree(nextText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new JsonConfigError(`Post-edit JSON verification failed (${msg}); no mutation`);
  }

  const afterTopSlices = getPropertyValueSlices(nextText, afterTree);
  for (const [key, slice] of beforeTopSlices.entries()) {
    if (key === 'mcpServers') continue;
    if (afterTopSlices.get(key) !== slice) {
      throw new JsonConfigError(`Cannot safely preserve unrelated JSON config key "${key}"; no mutation`);
    }
  }

  const afterMcpNode = afterTree.children?.find(
    (p) => p.type === 'property' && p.children?.[0]?.value === 'mcpServers',
  )?.children?.[1];
  const afterServerSlices = afterMcpNode
    ? getPropertyValueSlices(nextText, afterMcpNode)
    : new Map<string, string>();
  for (const [key, slice] of beforeServerSlices.entries()) {
    if (key === 'ariq') continue;
    const nextSlice = afterServerSlices.get(key);
    if (nextSlice === undefined || !jsonTokensEqual(slice, nextSlice)) {
      throw new JsonConfigError(`Cannot safely preserve unrelated mcpServers entry "${key}"; no mutation`);
    }
  }

  const expectedHasAriq = !removing;
  if (afterInfo.hasAriqKey !== expectedHasAriq) {
    throw new JsonConfigError('Post-edit mcpServers.ariq presence check failed; no mutation');
  }

  return {
    deleteFile: false,
    text: nextText,
    mcpServersCreated: removing ? false : !beforeInfo.hasMcpServers,
  };
}

/** Backwards-compatible alias for callers using the previous helper name. */
export const editAntigravityJsonConfig = editMcpJsonConfig;
