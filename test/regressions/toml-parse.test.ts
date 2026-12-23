import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error ESM helper script without generated .d.ts
import { parseToml, TomlParseError } from '../../scripts/toml-parse.mjs';

function hasPython311(): boolean {
  const r = spawnSync('python3', ['-I', '-S', '-c', 'import sys, tomllib; print(sys.version_info >= (3, 11))'], {
    encoding: 'utf8',
    timeout: 3000,
  });
  return r.status === 0 && r.stdout.trim() === 'True';
}

function pyTomlEntry(text: string): { ok: true; entry: unknown } | { ok: false } {
  const code = [
    'import sys, json, tomllib',
    'd = tomllib.loads(sys.stdin.read())',
    's = d.get("mcp_servers", {})',
    'assert isinstance(s, dict)',
    'print(json.dumps(s.get("ariq"), allow_nan=False))',
  ].join('\n');
  const r = spawnSync('python3', ['-I', '-S', '-c', code], {
    input: text,
    encoding: 'utf8',
    timeout: 5000,
  });
  if (r.status !== 0) return { ok: false };
  return { ok: true, entry: JSON.parse(r.stdout) };
}

const VALID_CASES: Array<[string, string, unknown]> = [
  ['empty document', '', null],
  ['comments and blank lines', '# hello\n\n   # world\n', null],
  [
    'basic mcp_servers.ariq table',
    '[mcp_servers.ariq]\ncommand = "/usr/local/bin/node"\nargs = ["/tmp/server.mjs"]\n[mcp_servers.ariq.env]\nARIQ_ANONYMOUS = "1"\n',
    { command: '/usr/local/bin/node', args: ['/tmp/server.mjs'], env: { ARIQ_ANONYMOUS: '1' } },
  ],
  [
    'fake table inside multiline basic string',
    'note = """\n[mcp_servers.ariq]\ncommand = "fake"\n"""\n[other]\nval = 42\n',
    null,
  ],
  [
    'fake table inside multiline literal string',
    "note = '''\n[mcp_servers.ariq]\ncommand = 'fake'\n'''\n",
    null,
  ],
  [
    'multiline basic string with line-ending backslash and quotes',
    'text = """\\\n  hello ""world""!\\\n"""\n[mcp_servers.other]\ncommand = "ok"\n',
    null,
  ],
  [
    'quoted and dotted keys',
    '"mcp_servers"."ariq".command = "node"\n\'mcp_servers\'.ariq.args = ["a.mjs"]\n',
    { command: 'node', args: ['a.mjs'] },
  ],
  [
    'inline table entry',
    'mcp_servers = { ariq = { command = "node", args = ["x.mjs"], env = { ARIQ_ANONYMOUS = "1" } } }\n',
    { command: 'node', args: ['x.mjs'], env: { ARIQ_ANONYMOUS: '1' } },
  ],
  [
    'multiline array with trailing comma and comments',
    '[mcp_servers.ariq]\ncommand = "node"\nargs = [\n  # comment\n  "server.mjs",\n]\n',
    { command: 'node', args: ['server.mjs'] },
  ],
  [
    'unicode escapes in basic string',
    '[mcp_servers.ariq]\ncommand = "\\u006eode"\nargs = ["\\U00000061.mjs"]\n',
    { command: 'node', args: ['a.mjs'] },
  ],
  [
    'numbers, booleans, dates, times, special floats',
    [
      'b1 = true',
      'b2 = false',
      'dec = 1_000',
      'neg = -42',
      'hex = 0xdead_beef',
      'oct = 0o755',
      'bin = 0b1101',
      'flt = 3.14_15',
      'exp = 1e+3',
      'inf1 = inf',
      'inf2 = -inf',
      'dt = 2026-12-23T12:34:56Z',
      'dt_space = 2026-12-23 12:34:56+08:00',
      'd = 2026-12-23',
      't = 07:32:00',
    ].join('\n'),
    null,
  ],
  [
    'array of tables',
    '[[rules]]\nname = "a"\n[[rules]]\nname = "b"\n[rules.meta]\nenabled = true\n',
    null,
  ],
  [
    'CRLF line endings',
    '[mcp_servers.ariq]\r\ncommand = "node"\r\nargs = ["s.mjs"]\r\n',
    { command: 'node', args: ['s.mjs'] },
  ],
  [
    'multiline closing with 5 quotes',
    's = """hello"""""\n',
    null,
  ],
  [
    'multiline literal closing with 5 apostrophes',
    "s = '''hello'''''\n",
    null,
  ],
  [
    'empty inline table and nested table',
    'a = {}\n[b]\nc = 1\n[b.d]\ne = 2\n',
    null,
  ],
  [
    'subtable defined before parent header',
    '[x.y.z]\nk = 1\n[x]\nm = 2\n',
    null,
  ],
  [
    '__proto__ and constructor keys stay isolated',
    '["__proto__"]\npolluted = true\n[constructor]\nfoo = "bar"\n',
    null,
  ],
  [
    'escaped quotes and backslashes in basic string',
    'p = "C:\\\\Users\\\\demo\\\\\\"ariq\\""\n',
    null,
  ],
  [
    'literal string keeps backslashes verbatim',
    "p = 'C:\\Users\\demo\\server.mjs'\n",
    null,
  ],
];

const INVALID_CASES: Array<[string, string]> = [
  ['duplicate key', 'a = 1\na = 2\n'],
  ['duplicate table header', '[a]\nx = 1\n[a]\ny = 2\n'],
  ['redefine scalar as table', 'a = 1\n[a]\nx = 2\n'],
  ['reopen inline table', 'a = { x = 1 }\n[a]\ny = 2\n'],
  ['extend inline table via dotted key', 'a = { x = 1 }\na.y = 2\n'],
  ['reopen dotted table as header', 'a.b = 1\n[a]\nc = 2\n'],
  ['trailing comma in inline table', 'a = { x = 1, }\n'],
  ['unterminated basic string', 'a = "hello\n'],
  ['unterminated multiline basic string', 'a = """hello\n'],
  ['unterminated literal string', "a = 'hello\n"],
  ['unterminated multiline literal string', "a = '''hello\n"],
  ['invalid escape sequence', 'a = "\\q"\n'],
  ['surrogate unicode escape', 'a = "\\uD800"\n'],
  ['malformed table header', '[mcp_servers.ariq\ncommand = "node"\n'],
  ['trailing garbage after header', '[a] extra\n'],
  ['trailing garbage after value', 'a = 1 b = 2\n'],
  ['leading zero integer', 'a = 01\n'],
  ['invalid date', 'a = 2026-02-30\n'],
  ['too many quotes closing multiline basic string', 'a = """hello""""""\n'],
  ['bare carriage return', 'a = 1\rb = 2\n'],
  ['unterminated array', 'a = [1, 2\n'],
  ['missing equals', 'foo bar\n'],
  ['comment after line-ending backslash', 'a = """\\ # not allowed\n"""\n'],
  ['redefine static array as array of tables', 'a = [1]\n[[a]]\nx = 1\n'],
  ['multiline key rejected', '"""a""" = 1\n'],
  ['invalid control char in comment', '# bad\x00comment\n'],
];

describe('pure-Node TOML 1.0 parser (scripts/toml-parse.mjs)', () => {
  for (const [label, input, expectedAriq] of VALID_CASES) {
    it(`parses valid TOML: ${label}`, () => {
      const parsed = parseToml(input);
      const servers = Object.hasOwn(parsed, 'mcp_servers') ? parsed.mcp_servers : {};
      const actualAriq = Object.hasOwn(servers, 'ariq') ? servers.ariq : null;
      expect(actualAriq).toEqual(expectedAriq);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  }

  for (const [label, input] of INVALID_CASES) {
    it(`rejects invalid TOML: ${label}`, () => {
      expect(() => parseToml(input)).toThrow(TomlParseError);
    });
  }

  it('matches Python tomllib differentially when Python 3.11+ is available', () => {
    if (!hasPython311()) return;
    for (const [label, input] of VALID_CASES) {
      const py = pyTomlEntry(input);
      expect(py.ok, `python tomllib should accept: ${label}`).toBe(true);
      const js = parseToml(input);
      const jsServers = Object.hasOwn(js, 'mcp_servers') ? js.mcp_servers : {};
      const jsAriq = Object.hasOwn(jsServers, 'ariq') ? jsServers.ariq : null;
      expect(jsAriq, `differential match for: ${label}`).toEqual(py.ok ? py.entry : undefined);
    }
    const toml11Allowed = new Set(['trailing comma in inline table']);
    for (const [label, input] of INVALID_CASES) {
      if (toml11Allowed.has(label)) continue;
      const py = pyTomlEntry(input);
      expect(py.ok, `python tomllib should reject: ${label}`).toBe(false);
    }
  });
});
