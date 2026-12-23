// Zero-dependency, fail-closed TOML 1.0 read-only parser for scoped config validation.
// Supports the full TOML 1.0 grammar used in host configs (including multiline strings,
// quoted/dotted keys, standard & array tables, inline tables, arrays, numbers, booleans,
// and RFC 3339 date/time literals). Rejects invalid/ambiguous syntax and duplicate keys.

const MAX_TOML_BYTES = 8 * 1024 * 1024;
const MAX_NESTING_DEPTH = 64;

const isBareKeyChar = (ch) =>
  (ch >= 'a' && ch <= 'z') ||
  (ch >= 'A' && ch <= 'Z') ||
  (ch >= '0' && ch <= '9') ||
  ch === '_' ||
  ch === '-';

const isHex = (ch) =>
  (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');

const isDisallowedControl = (code, allowTab = false) =>
  (code >= 0x00 && code <= 0x08) ||
  (code === 0x09 && !allowTab) ||
  code === 0x0b ||
  code === 0x0c ||
  (code >= 0x0e && code <= 0x1f) ||
  code === 0x7f;

const makeTable = () => Object.create(null);

export class TomlParseError extends SyntaxError {
  constructor(message) {
    super(message);
    this.name = 'TomlParseError';
  }
}

export function parseToml(input) {
  if (typeof input !== 'string') throw new TomlParseError('TOML input must be a string');
  if (Buffer.byteLength(input, 'utf8') > MAX_TOML_BYTES) {
    throw new TomlParseError('TOML input exceeds maximum size limit');
  }

  const len = input.length;
  let pos = 0;

  // Track definition kinds via WeakSets so arbitrary keys (__proto__, constructor,
  // toString) never collide with metadata or pollute Object.prototype.
  const explicitTables = new WeakSet();
  const implicitlyDefined = new WeakSet();
  const inlineTables = new WeakSet();
  const dottedTables = new WeakSet();
  const staticArrays = new WeakSet();

  const root = makeTable();
  let current = root;

  function fail(msg) {
    const line = input.slice(0, pos).split('\n').length;
    throw new TomlParseError(`TOML line ${line}: ${msg}`);
  }

  function skipWs() {
    while (pos < len && (input[pos] === ' ' || input[pos] === '\t')) pos++;
  }

  function skipComment() {
    if (input[pos] !== '#') return;
    pos++;
    while (pos < len) {
      const code = input.charCodeAt(pos);
      if (code === 0x0a) break;
      if (code === 0x0d) {
        if (input[pos + 1] === '\n') break;
        fail('bare carriage return in comment');
      }
      if (isDisallowedControl(code, true)) fail('invalid control character in comment');
      pos++;
    }
  }

  function skipNewline() {
    if (input[pos] === '\n') {
      pos++;
      return true;
    }
    if (input[pos] === '\r') {
      if (input[pos + 1] === '\n') {
        pos += 2;
        return true;
      }
      fail('bare carriage return');
    }
    return false;
  }

  function skipWsCommentsAndNewlines() {
    while (pos < len) {
      skipWs();
      if (input[pos] === '#') skipComment();
      if (!skipNewline()) break;
    }
  }

  function parseUnicodeEscape(digits) {
    if (pos + digits > len) fail('truncated unicode escape');
    const hex = input.slice(pos, pos + digits);
    for (const ch of hex) if (!isHex(ch)) fail('invalid unicode escape');
    pos += digits;
    const cp = parseInt(hex, 16);
    if ((cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) {
      fail('invalid unicode scalar value');
    }
    return String.fromCodePoint(cp);
  }

  function parseBasicEscape() {
    if (pos >= len) fail('truncated escape sequence');
    const ch = input[pos++];
    switch (ch) {
      case 'b': return '\b';
      case 't': return '\t';
      case 'n': return '\n';
      case 'f': return '\f';
      case 'r': return '\r';
      case '"': return '"';
      case '\\': return '\\';
      case 'u': return parseUnicodeEscape(4);
      case 'U': return parseUnicodeEscape(8);
      default: fail(`invalid escape sequence \\${ch}`);
    }
  }

  function parseBasicString() {
    pos++; // consume opening "
    let out = '';
    while (pos < len) {
      const ch = input[pos];
      if (ch === '"') {
        pos++;
        return out;
      }
      if (ch === '\\') {
        pos++;
        out += parseBasicEscape();
        continue;
      }
      const code = input.charCodeAt(pos);
      if (code === 0x0a || code === 0x0d || isDisallowedControl(code, true)) {
        fail('invalid character in basic string');
      }
      out += ch;
      pos++;
    }
    fail('unterminated basic string');
  }

  function parseMultilineBasicString() {
    pos += 3; // consume """
    skipNewline();
    let out = '';
    while (pos < len) {
      if (input.startsWith('"""', pos)) {
        let quotes = 0;
        while (input[pos + quotes] === '"') quotes++;
        if (quotes > 5) fail('too many consecutive quotes closing multiline basic string');
        out += '"'.repeat(quotes - 3);
        pos += quotes;
        return out;
      }
      const ch = input[pos];
      if (ch === '\\') {
        pos++;
        let look = pos;
        while (look < len && (input[look] === ' ' || input[look] === '\t')) look++;
        if (input[look] === '\n' || (input[look] === '\r' && input[look + 1] === '\n')) {
          pos = look;
          while (pos < len && (input[pos] === ' ' || input[pos] === '\t' || input[pos] === '\n' || input[pos] === '\r')) {
            if (input[pos] === '\r' && input[pos + 1] !== '\n') {
              fail('bare carriage return in multiline basic string');
            }
            pos++;
          }
          continue;
        }
        out += parseBasicEscape();
        continue;
      }
      const code = input.charCodeAt(pos);
      if (code === 0x0d) {
        if (input[pos + 1] !== '\n') fail('bare carriage return in multiline basic string');
        out += '\n';
        pos += 2;
        continue;
      }
      if (code === 0x0a) {
        out += '\n';
        pos++;
        continue;
      }
      if (isDisallowedControl(code, true)) {
        fail('invalid control character in multiline basic string');
      }
      out += ch;
      pos++;
    }
    fail('unterminated multiline basic string');
  }

  function parseLiteralString() {
    pos++; // consume opening '
    let out = '';
    while (pos < len) {
      const ch = input[pos];
      if (ch === "'") {
        pos++;
        return out;
      }
      const code = input.charCodeAt(pos);
      if (code === 0x0a || code === 0x0d || isDisallowedControl(code, true)) {
        fail('invalid character in literal string');
      }
      out += ch;
      pos++;
    }
    fail('unterminated literal string');
  }

  function parseMultilineLiteralString() {
    pos += 3; // consume '''
    skipNewline();
    let out = '';
    while (pos < len) {
      if (input.startsWith("'''", pos)) {
        let quotes = 0;
        while (input[pos + quotes] === "'") quotes++;
        if (quotes > 5) fail('too many consecutive quotes closing multiline literal string');
        out += "'".repeat(quotes - 3);
        pos += quotes;
        return out;
      }
      const code = input.charCodeAt(pos);
      if (code === 0x0d) {
        if (input[pos + 1] !== '\n') fail('bare carriage return in multiline literal string');
        out += '\n';
        pos += 2;
        continue;
      }
      if (code === 0x0a) {
        out += '\n';
        pos++;
        continue;
      }
      if (isDisallowedControl(code, true)) {
        fail('invalid control character in multiline literal string');
      }
      out += input[pos++];
    }
    fail('unterminated multiline literal string');
  }

  function parseSimpleKey() {
    if (pos >= len) fail('expected key');
    const ch = input[pos];
    if (ch === '"') {
      if (input.startsWith('"""', pos)) fail('multiline basic string cannot be a key');
      return parseBasicString();
    }
    if (ch === "'") {
      if (input.startsWith("'''", pos)) fail('multiline literal string cannot be a key');
      return parseLiteralString();
    }
    const start = pos;
    while (pos < len && isBareKeyChar(input[pos])) pos++;
    if (pos === start) fail(`invalid key character "${ch}"`);
    return input.slice(start, pos);
  }

  function parseKeyPath() {
    const parts = [parseSimpleKey()];
    while (true) {
      skipWs();
      if (input[pos] !== '.') break;
      pos++;
      skipWs();
      parts.push(parseSimpleKey());
    }
    return parts;
  }

  function isPlainTable(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  function assignKey(table, parts, value) {
    let target = table;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (Object.hasOwn(target, key)) {
        const next = target[key];
        if (!isPlainTable(next)) fail(`cannot extend non-table key "${key}"`);
        if (inlineTables.has(next)) fail(`cannot modify inline table "${key}"`);
        if (explicitTables.has(next)) fail(`cannot extend explicitly defined table "${key}" via dotted key`);
        target = next;
      } else {
        const next = makeTable();
        dottedTables.add(next);
        target[key] = next;
        target = next;
      }
    }
    const leaf = parts[parts.length - 1];
    if (Object.hasOwn(target, leaf)) {
      fail(`duplicate key "${leaf}"`);
    }
    target[leaf] = value;
  }

  function resolveTableHeader(parts, isArray) {
    let target = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (Object.hasOwn(target, key)) {
        let next = target[key];
        if (Array.isArray(next)) {
          if (staticArrays.has(next) || next.length === 0) {
            fail(`cannot navigate into static array "${key}"`);
          }
          next = next[next.length - 1];
        }
        if (!isPlainTable(next)) fail(`cannot define subtable under non-table key "${key}"`);
        if (inlineTables.has(next)) fail(`cannot define subtable under inline table "${key}"`);
        target = next;
      } else {
        const next = makeTable();
        implicitlyDefined.add(next);
        target[key] = next;
        target = next;
      }
    }
    const leaf = parts[parts.length - 1];
    if (isArray) {
      if (Object.hasOwn(target, leaf)) {
        const existing = target[leaf];
        if (!Array.isArray(existing) || staticArrays.has(existing)) {
          fail(`cannot redefine "${leaf}" as array of tables`);
        }
        const entry = makeTable();
        explicitTables.add(entry);
        existing.push(entry);
        return entry;
      }
      const arr = [];
      const entry = makeTable();
      explicitTables.add(entry);
      arr.push(entry);
      target[leaf] = arr;
      return entry;
    }

    if (Object.hasOwn(target, leaf)) {
      const existing = target[leaf];
      if (!isPlainTable(existing)) fail(`cannot redefine non-table key "${leaf}" as table`);
      if (inlineTables.has(existing)) fail(`cannot reopen inline table "${leaf}"`);
      if (dottedTables.has(existing)) fail(`cannot reopen dotted table "${leaf}"`);
      if (explicitTables.has(existing)) fail(`duplicate table "${parts.join('.')}"`);
      explicitTables.add(existing);
      implicitlyDefined.delete(existing);
      return existing;
    }
    const next = makeTable();
    explicitTables.add(next);
    target[leaf] = next;
    return next;
  }

  function isValidDate(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function parseNumberOrDateOrBool() {
    const start = pos;
    while (pos < len) {
      const ch = input[pos];
      if (
        ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' ||
        ch === ',' || ch === ']' || ch === '}' || ch === '#'
      ) {
        break;
      }
      pos++;
    }
    let token = input.slice(start, pos);
    if (!token) fail('expected value');

    // RFC 3339 allows a single space between date and time (e.g. 1979-05-27 07:32:00Z).
    if (/^\d{4}-\d{2}-\d{2}$/.test(token) && input[pos] === ' ' && /^\d{2}:\d{2}/.test(input.slice(pos + 1))) {
      pos++;
      const tStart = pos;
      while (pos < len) {
        const ch = input[pos];
        if (
          ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' ||
          ch === ',' || ch === ']' || ch === '}' || ch === '#'
        ) {
          break;
        }
        pos++;
      }
      token += ' ' + input.slice(tStart, pos);
    }

    if (token === 'true') return true;
    if (token === 'false') return false;
    if (token === 'inf' || token === '+inf') return Infinity;
    if (token === '-inf') return -Infinity;
    if (token === 'nan' || token === '+nan' || token === '-nan') return NaN;

    const dtMatch = token.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:[Zz]|([+-])(\d{2}):(\d{2}))?)?$/,
    );
    if (dtMatch) {
      const y = Number(dtMatch[1]), mo = Number(dtMatch[2]), d = Number(dtMatch[3]);
      if (!isValidDate(y, mo, d)) fail(`invalid date literal "${token}"`);
      if (dtMatch[4] !== undefined) {
        const hh = Number(dtMatch[4]), mm = Number(dtMatch[5]), ss = Number(dtMatch[6]);
        if (hh > 23 || mm > 59 || ss > 60) fail(`invalid time literal "${token}"`);
        if (dtMatch[9] !== undefined && (Number(dtMatch[9]) > 23 || Number(dtMatch[10]) > 59)) {
          fail(`invalid timezone offset in "${token}"`);
        }
      }
      return token;
    }

    const timeMatch = token.match(/^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
    if (timeMatch) {
      const hh = Number(timeMatch[1]), mm = Number(timeMatch[2]), ss = Number(timeMatch[3]);
      if (hh > 23 || mm > 59 || ss > 60) fail(`invalid local time "${token}"`);
      return token;
    }

    if (/^0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*$/.test(token)) {
      return Number.parseInt(token.slice(2).replaceAll('_', ''), 16);
    }
    if (/^0o[0-7](?:_?[0-7])*$/.test(token)) {
      return Number.parseInt(token.slice(2).replaceAll('_', ''), 8);
    }
    if (/^0b[01](?:_?[01])*$/.test(token)) {
      return Number.parseInt(token.slice(2).replaceAll('_', ''), 2);
    }

    if (/^[+-]?(?:0|[1-9](?:_?[0-9])*)$/.test(token)) {
      return Number(token.replaceAll('_', ''));
    }

    if (/^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*(?:[eE][+-]?[0-9](?:_?[0-9])*)?|[eE][+-]?[0-9](?:_?[0-9])*)$/.test(token)) {
      return Number(token.replaceAll('_', ''));
    }

    fail(`invalid value "${token}"`);
  }

  function parseArray(depth) {
    if (depth > MAX_NESTING_DEPTH) fail('maximum nesting depth exceeded');
    pos++; // consume [
    const arr = [];
    staticArrays.add(arr);
    while (true) {
      skipWsCommentsAndNewlines();
      if (pos >= len) fail('unterminated array');
      if (input[pos] === ']') {
        pos++;
        return arr;
      }
      arr.push(parseValue(depth + 1));
      skipWsCommentsAndNewlines();
      if (input[pos] === ',') {
        pos++;
        continue;
      }
      if (input[pos] === ']') {
        pos++;
        return arr;
      }
      fail('expected "," or "]" in array');
    }
  }

  function parseInlineTable(depth) {
    if (depth > MAX_NESTING_DEPTH) fail('maximum nesting depth exceeded');
    pos++; // consume {
    const tbl = makeTable();
    inlineTables.add(tbl);
    skipWs();
    if (input[pos] === '}') {
      pos++;
      return tbl;
    }
    while (true) {
      skipWs();
      const parts = parseKeyPath();
      skipWs();
      if (input[pos] !== '=') fail('expected "=" in inline table');
      pos++;
      skipWs();
      const val = parseValue(depth + 1);
      assignKey(tbl, parts, val);
      skipWs();
      if (input[pos] === ',') {
        pos++;
        skipWs();
        if (input[pos] === '}') fail('trailing comma is not allowed in TOML 1.0 inline tables');
        continue;
      }
      if (input[pos] === '}') {
        pos++;
        return tbl;
      }
      fail('expected "," or "}" in inline table');
    }
  }

  function parseValue(depth) {
    if (pos >= len) fail('expected value');
    const ch = input[pos];
    if (ch === '"') {
      return input.startsWith('"""', pos) ? parseMultilineBasicString() : parseBasicString();
    }
    if (ch === "'") {
      return input.startsWith("'''", pos) ? parseMultilineLiteralString() : parseLiteralString();
    }
    if (ch === '[') return parseArray(depth);
    if (ch === '{') return parseInlineTable(depth);
    return parseNumberOrDateOrBool();
  }

  while (pos < len) {
    skipWs();
    if (pos >= len) break;
    if (input[pos] === '#') {
      skipComment();
      if (pos < len && !skipNewline()) fail('expected newline after comment');
      continue;
    }
    if (skipNewline()) continue;

    if (input[pos] === '[') {
      const isArray = input[pos + 1] === '[';
      pos += isArray ? 2 : 1;
      skipWs();
      const parts = parseKeyPath();
      skipWs();
      if (isArray) {
        if (input[pos] !== ']' || input[pos + 1] !== ']') fail('expected "]]"');
        pos += 2;
      } else {
        if (input[pos] !== ']') fail('expected "]"');
        pos++;
      }
      skipWs();
      if (input[pos] === '#') skipComment();
      if (pos < len && !skipNewline()) fail('unexpected trailing content after table header');
      current = resolveTableHeader(parts, isArray);
      continue;
    }

    const parts = parseKeyPath();
    skipWs();
    if (input[pos] !== '=') fail('expected "=" after key');
    pos++;
    skipWs();
    const val = parseValue(0);
    assignKey(current, parts, val);
    skipWs();
    if (input[pos] === '#') skipComment();
    if (pos < len && !skipNewline()) fail('unexpected trailing content after value');
  }

  return root;
}
