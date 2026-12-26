// Offline worksheet and descriptive report for issues #6 and #9. No host or network calls.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const arms = ['native', 'skill', 'skill+mcp'];
const tasks = ['fact', 'known', 'failed', 'limited', 'D16', 'D49'];
const checks = ['taskFit', 'schema', 'urlSha', 'code', 'license', 'disclosure'];
const outcomes = ['novel', 'decisionChanged', 'adopted', 'preferSkip'];
const count = z.number().int().nonnegative();
const repeats = count.min(3).max(99).multipleOf(3);
const repeatHint = 'Repeat count must be a multiple of 3 from 3 to 99.';
class WorksheetError extends Error {}
const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.+_ -]{0,95}$/);
// Allow a public vendor/name:tag, never an absolute path or traversal segment.
const modelId = label.or(z.string().max(128).regex(/^[a-z0-9][a-z0-9._+-]*(?:\/[a-z0-9][a-z0-9._+-]*)?(?::[a-z0-9][a-z0-9._+-]*)?$/i));
const fields = (names, value) => Object.fromEntries(names.map(name => [name, value]));
const usage = z.strictObject({
  input: count, output: count, cacheRead: count.nullable(), cacheWrite: count.nullable(),
  toolsList: count.nullable(), skill: count.nullable(), variableByCall: z.array(count).nullable(),
}).refine(u => {
  const fixed = (u.toolsList ?? 0) + (u.skill ?? 0);
  const variable = u.variableByCall?.reduce((a, b) => a + b, 0) ?? 0;
  const total = u.input + u.output;
  const complete = u.toolsList !== null && u.skill !== null && u.variableByCall !== null;
  return Number.isSafeInteger(total) && fixed <= u.input &&
    (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) <= u.input &&
    (complete ? fixed + variable === total : fixed + variable <= total);
});

const study = z.strictObject({
  host: label, hostVersion: label, model: modelId, ariqCommit: z.string().regex(/^[a-f0-9]{40}$/),
  cache: z.enum(['disabled', 'cold', 'warm', 'unknown']),
  meter: z.enum(['host_usage', 'host_billed', 'unavailable']),
  nativeMcpVerified: z.literal(true), repeats,
  runs: z.array(z.strictObject({
    task: z.enum(tasks), arm: z.enum(arms), repeat: count.positive(), blindId: z.string().regex(/^[a-f0-9]{12}$/),
    status: z.enum(['ok', 'skipped', 'empty', 'partial', 'failed', 'rate_limited', 'budget_capped']),
    budgetKept: z.boolean().nullable(), usage: usage.nullable(),
    engineering: z.strictObject({
      ...fields(checks, z.boolean().nullable()), taskFit: z.boolean(), disclosure: z.boolean(),
    }),
    human: z.strictObject(fields(outcomes, z.boolean().nullable())).nullable(),
  })),
});

export function template(n = 3) {
  if (!repeats.safeParse(n).success) throw new WorksheetError(repeatHint);
  const runs = [];
  for (let repeat = 1; repeat <= n; repeat++) {
    for (const [index, task] of tasks.entries()) {
      for (let i = 0; i < arms.length; i++) {
        const arm = arms[(index + repeat - 1 + i) % arms.length];
        runs.push({
          task, arm, repeat, blindId: randomBytes(6).toString('hex'), status: null, budgetKept: null,
          usage: { input: null, output: null, cacheRead: null, cacheWrite: null,
            toolsList: null, skill: null, variableByCall: null },
          engineering: fields(checks, null), human: null,
        });
      }
    }
  }
  return { host: '', hostVersion: '', model: '', ariqCommit: '', cache: 'unknown',
    meter: 'unavailable', nativeMcpVerified: false, repeats: n, runs };
}

function tally(rows, section, keys) {
  return Object.fromEntries(keys.map(key => {
    const known = rows.map(row => row[section]?.[key]).filter(value => value != null);
    return [key, { yes: known.filter(Boolean).length, assessed: known.length }];
  }));
}

export function report(input) {
  const parsed = study.safeParse(input);
  // Avoid echoing raw input, including arbitrary property names, on validation errors.
  if (!parsed.success) {
    const path = parsed.error.issues[0].path.join('.') || 'root';
    throw new WorksheetError(path === 'repeats' ? repeatHint : 'Invalid worksheet at ' + path);
  }
  const { runs, repeats: n, meter, cache } = parsed.data;
  if (new Set(runs.map(row => row.blindId)).size !== runs.length) throw new WorksheetError('Duplicate blind ID');
  if (meter === 'unavailable' && runs.some(row => row.usage)) throw new WorksheetError('Usage needs a host meter');

  // Only controlled labels and measurements leave the worksheet. Never infer a winner.
  const cells = tasks.flatMap(task => arms.map(arm => {
    const rows = runs.filter(r => r.task === task && r.arm === arm).sort((a, b) => a.repeat - b.repeat);
    if (rows.length !== n || rows.some((row, i) => row.repeat !== i + 1)) {
      throw new WorksheetError(`Expected repeats 1..${n} for ${task} / ${arm}`);
    }
    return {
      task, arm,
      sessions: rows.map(({ repeat, status, budgetKept, usage, engineering }) =>
        ({ repeat, status, budgetKept, usage, engineering })),
      engineering: tally(rows, 'engineering', checks),
      human: tally(rows, 'human', outcomes),
    };
  }));
  return { meter, cache, repeats: n, cells };
}

function readWorksheet(path) {
  const bytes = readFileSync(path);
  // Windows PowerShell redirection writes a UTF-16LE BOM by default.
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8';
  return JSON.parse(bytes.toString(encoding).replace(/^\uFEFF/, ''));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , arg, n] = process.argv;
    const result = arg === '--template'
      ? template(n === undefined ? 3 : Number(n))
      : report(readWorksheet(arg));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof WorksheetError ? error.message : 'Expected --template [repeats] or a JSON worksheet file.');
    process.exitCode = 1;
  }
}
