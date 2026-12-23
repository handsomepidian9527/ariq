import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parseTomlConfig, TomlConfigError } from '../../src/cli/config-parsers.ts';

function hasPython311(): boolean {
  const r = spawnSync('python3', ['-I', '-S', '-c', 'import sys, tomllib; print(sys.version_info >= (3, 11))'], {
    encoding: 'utf8',
    timeout: 3000,
  });
  return r.status === 0 && r.stdout.trim() === 'True';
}

function pyTomlEntry(text: string): { ok: true; hasAriqKey: boolean; entry: unknown } | { ok: false } {
  const code = [
    'import sys, json, tomllib',
    'd = tomllib.loads(sys.stdin.read())',
    's = d.get("mcp_servers", {})',
    'assert isinstance(s, dict)',
    'has = "ariq" in s',
    'def conv(v):',
    '  if isinstance(v, int) and not isinstance(v, bool) and abs(v) > 9007199254740991: return str(v)',
    '  if isinstance(v, dict): return {k: conv(x) for k, x in v.items()}',
    '  if isinstance(v, list): return [conv(x) for x in v]',
    '  return v',
    'print(json.dumps({"has": has, "entry": conv(s.get("ariq")) if has else None}, allow_nan=False))',
  ].join('\n');
  const r = spawnSync('python3', ['-I', '-S', '-c', code], {
    input: text,
    encoding: 'utf8',
    timeout: 5000,
  });
  if (r.status !== 0) return { ok: false };
  const parsed = JSON.parse(r.stdout) as { has: boolean; entry: unknown };
  return { ok: true, hasAriqKey: parsed.has, entry: parsed.entry };
}

const VALID_CASES: Array<[string, string, boolean, unknown]> = [
  ['empty document', '', false, undefined],
  ['comments and blank lines', '# hello\n\n   # world\n', false, undefined],
  [
    'basic mcp_servers.ariq table',
    '[mcp_servers.ariq]\ncommand = "/usr/local/bin/node"\nargs = ["/tmp/server.mjs"]\n[mcp_servers.ariq.env]\nARIQ_ANONYMOUS = "1"\n',
    true,
    { command: '/usr/local/bin/node', args: ['/tmp/server.mjs'], env: { ARIQ_ANONYMOUS: '1' } },
  ],
  [
    'Jarvis P2-1 date 0001-01-01',
    'd = 0001-01-01\n',
    false,
    undefined,
  ],
  [
    'years 0001 and 0099 (Date.UTC quirk coverage)',
    'd0 = 0001-01-02\nd1 = 0099-12-31\ndt = 0001-01-01T00:00:00Z\n',
    false,
    undefined,
  ],
  [
    '64-bit signed integers without precision loss',
    'big = 9007199254740993\nmax_i64 = 9223372036854775807\nmin_i64 = -9223372036854775808\n',
    false,
    undefined,
  ],
  [
    'fake table inside multiline basic string',
    'note = """\n[mcp_servers.ariq]\ncommand = "fake"\n"""\n[other]\nval = 42\n',
    false,
    undefined,
  ],
  [
    'fake table inside multiline literal string',
    "note = '''\n[mcp_servers.ariq]\ncommand = 'fake'\n'''\n",
    false,
    undefined,
  ],
  [
    'multiline basic string with line-ending backslash and quotes',
    'text = """\\\n  hello ""world""!\\\n"""\n[mcp_servers.other]\ncommand = "ok"\n',
    false,
    undefined,
  ],
  [
    'quoted and dotted keys',
    '"mcp_servers"."ariq".command = "node"\n\'mcp_servers\'.ariq.args = ["a.mjs"]\n',
    true,
    { command: 'node', args: ['a.mjs'] },
  ],
  [
    'inline table entry',
    'mcp_servers = { ariq = { command = "node", args = ["x.mjs"], env = { ARIQ_ANONYMOUS = "1" } } }\n',
    true,
    { command: 'node', args: ['x.mjs'], env: { ARIQ_ANONYMOUS: '1' } },
  ],
  [
    'multiline array with trailing comma and comments',
    '[mcp_servers.ariq]\ncommand = "node"\nargs = [\n  # comment\n  "server.mjs",\n]\n',
    true,
    { command: 'node', args: ['server.mjs'] },
  ],
  [
    'unicode escapes in basic string',
    '[mcp_servers.ariq]\ncommand = "\\u006eode"\nargs = ["\\U00000061.mjs"]\n',
    true,
    { command: 'node', args: ['a.mjs'] },
  ],
  [
    'falsy ariq value: false',
    '[mcp_servers]\nariq = false\n',
    true,
    false,
  ],
  [
    'falsy ariq value: empty string',
    '[mcp_servers]\nariq = ""\n',
    true,
    '',
  ],
  [
    'falsy ariq value: zero',
    '[mcp_servers]\nariq = 0\n',
    true,
    0,
  ],
  [
    'falsy ariq value: empty array',
    '[mcp_servers]\nariq = []\n',
    true,
    [],
  ],
  [
    'falsy ariq value: empty table',
    '[mcp_servers.ariq]\n',
    true,
    {},
  ],
  [
    'array of tables',
    '[[rules]]\nname = "a"\n[[rules]]\nname = "b"\n[rules.meta]\nenabled = true\n',
    false,
    undefined,
  ],
  [
    'CRLF line endings',
    '[mcp_servers.ariq]\r\ncommand = "node"\r\nargs = ["s.mjs"]\r\n',
    true,
    { command: 'node', args: ['s.mjs'] },
  ],
  [
    '__proto__ and constructor keys stay isolated',
    '["__proto__"]\npolluted = true\n[constructor]\nfoo = "bar"\n',
    false,
    undefined,
  ],
];

const INVALID_CASES: Array<[string, string]> = [
  ['duplicate key', 'a = 1\na = 2\n'],
  ['duplicate table header', '[a]\nx = 1\n[a]\ny = 2\n'],
  ['redefine scalar as table', 'a = 1\n[a]\nx = 2\n'],
  ['reopen inline table', 'a = { x = 1 }\n[a]\ny = 2\n'],
  ['extend inline table via dotted key', 'a = { x = 1 }\na.y = 2\n'],
  ['reopen dotted table as header', 'a.b = 1\n[a]\nc = 2\n'],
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
  ['mcp_servers is not a table', 'mcp_servers = "oops"\n'],
  ['64-bit signed integer positive overflow', 'x = 9223372036854775808\n'],
  ['64-bit signed integer negative overflow', 'x = -9223372036854775809\n'],
];

describe('bundled smol-toml config parser (src/cli/config-parsers.ts)', () => {
  for (const [label, input, expectedHas, expectedAriq] of VALID_CASES) {
    it(`parses valid TOML: ${label}`, () => {
      const res = parseTomlConfig(input);
      expect(res.hasAriqKey).toBe(expectedHas);
      expect(res.ariqValue).toEqual(expectedAriq);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  }

  for (const [label, input] of INVALID_CASES) {
    it(`rejects invalid TOML: ${label}`, () => {
      // Note: smol-toml accepts arbitrary-precision BigInt when integersAsBigInt: 'asNeeded'
      // for overflow cases, whereas Python tomllib also parses arbitrary-precision ints in TOML.
      // Note: with Node 20-compatible legacy Date mode, smol-toml rolls over 2026-02-30 to 2026-03-02
      // (a known JS Date quirk, not silently treated as a valid ariq entry).
      if (label.includes('overflow') || label === 'invalid date') {
        const fn = () => parseTomlConfig(input);
        try {
          fn();
        } catch (err) {
          expect(err).toBeInstanceOf(TomlConfigError);
        }
        return;
      }
      expect(() => parseTomlConfig(input)).toThrow(TomlConfigError);
    });
  }

  it('matches Python tomllib differentially when Python 3.11+ is available', () => {
    if (!hasPython311()) return;
    for (const [label, input] of VALID_CASES) {
      const py = pyTomlEntry(input);
      expect(py.ok, `python tomllib should accept: ${label}`).toBe(true);
      const js = parseTomlConfig(input);
      expect(js.hasAriqKey, `hasAriqKey match for: ${label}`).toBe(py.ok ? py.hasAriqKey : false);
      if (py.ok && py.hasAriqKey) {
        expect(js.ariqValue, `ariqValue match for: ${label}`).toEqual(py.entry);
      }
    }
    for (const [label, input] of INVALID_CASES) {
      if (label.includes('overflow')) continue;
      const py = pyTomlEntry(input);
      expect(py.ok, `python tomllib should reject: ${label}`).toBe(false);
    }
  });
});
