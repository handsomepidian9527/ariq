import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript evaluation script without type declarations
import { report, template } from '../../evals/developer/report.mjs';

const script = fileURLToPath(new URL('../../evals/developer/report.mjs', import.meta.url));

// Synthetic records for the validator only. No host, billing or human study.
function worksheet() {
  const sheet = template();
  Object.assign(sheet, {
    host: 'fixture', hostVersion: '1.2.3', model: 'fixture-model', ariqCommit: 'a'.repeat(40),
    nativeMcpVerified: true, meter: 'host_usage',
  });
  for (const row of sheet.runs) {
    Object.assign(row, { status: 'skipped', usage: null });
    Object.assign(row.engineering, { taskFit: false, disclosure: true });
  }
  return sheet;
}

describe('developer evaluation', () => {
  it('rotates the starting arm and leaves measurements blank', () => {
    const sheet = template();
    expect(sheet.runs).toHaveLength(54);
    expect([0, 18, 36].map(i => sheet.runs[i].arm)).toEqual(['native', 'skill', 'skill+mcp']);
    expect(sheet.runs[0].usage.input).toBeNull();
    expect(() => report(sheet)).toThrow();
  });

  it('requires complete three-arm rotations for templates and submitted worksheets', () => {
    const sheet = worksheet();
    for (const repeats of [0, 2, 4, 5, 100, 102]) {
      expect(() => template(repeats)).toThrow(/multiple of 3/);
      expect(() => report({ ...sheet, repeats })).toThrow(/multiple of 3/);
    }
    expect(template(99).runs).toHaveLength(99 * 18);
    const result = spawnSync(process.execPath, [script, '--template', '4'], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('multiple of 3 from 3 to 99');
    expect(result.stdout).toBe('');
  });

  it('preserves gaps, costs and separate denominators without exposing the blind key', () => {
    const sheet = worksheet();
    const usage = { input: 120, output: 25, cacheRead: 10, cacheWrite: null,
      toolsList: 15, skill: 20, variableByCall: [40, 70] };
    Object.assign(sheet.runs[2], {
      status: 'rate_limited', usage,
      human: { novel: true, decisionChanged: false, adopted: null, preferSkip: true },
    });
    sheet.runs[2].engineering.schema = true;
    const result = report(sheet);
    const cell = result.cells[2];
    expect(cell.sessions[0]).toMatchObject({ repeat: 1, status: 'rate_limited', usage });
    expect(cell.sessions[1].usage).toBeNull();
    expect(cell.engineering.schema).toEqual({ yes: 1, assessed: 1 });
    expect(cell.engineering.taskFit).toEqual({ yes: 0, assessed: 3 });
    expect(cell.human.novel).toEqual({ yes: 1, assessed: 1 });
    expect(cell.human.decisionChanged).toEqual({ yes: 0, assessed: 1 });
    expect(cell.human.adopted).toEqual({ yes: 0, assessed: 0 });
    expect(JSON.stringify(result)).not.toMatch(/blindId|fixture/);
  });

  it('requires complete, uniquely identified triples with native registration', () => {
    const sheet = worksheet();
    expect(() => report({ ...sheet, nativeMcpVerified: false })).toThrow();
    expect(() => report({ ...sheet, runs: sheet.runs.slice(1) })).toThrow(/Expected repeats/);
    sheet.runs[0].repeat = 2;
    expect(() => report(sheet)).toThrow(/Expected repeats/);
    sheet.runs[0].repeat = 1;
    sheet.runs[0].blindId = sheet.runs[1].blindId;
    expect(() => report(sheet)).toThrow(/Duplicate blind ID/);
  });

  it('accepts a namespaced model tag but refuses file paths and traversal', () => {
    const sheet = worksheet();
    expect(() => report({ ...sheet, model: 'vendor/model:8b' })).not.toThrow();
    for (const model of ['/home/test/model', 'C:\\Users\\test', 'C:/Users/model', '../model', 'vendor/../model']) {
      expect(() => report({ ...sheet, model })).toThrow(/^Invalid worksheet at model$/);
    }
  });

  it('rejects extra data, unmetered counts and overlapping attribution', () => {
    const sheet = worksheet();
    expect(() => report({ ...sheet, transcript: 'private' })).toThrow(/^Invalid worksheet at root$/);
    const usage = { input: 30, output: 10, cacheRead: null, cacheWrite: null,
      toolsList: 10, skill: null, variableByCall: [30] };
    sheet.runs[2].usage = usage;
    expect(() => report({ ...sheet, meter: 'unavailable' })).toThrow(/host meter/);
    sheet.runs[2].usage = { ...usage, variableByCall: [] };
    expect(report(sheet).cells[2].sessions[0].usage.skill).toBeNull();
    for (const change of [{ input: -1 }, { skill: 1 }, { skill: 0, variableByCall: [] },
      { cacheRead: 31 }, { transcript: 'private' }]) {
      sheet.runs[2].usage = { ...usage, ...change };
      expect(() => report(sheet)).toThrow(/^Invalid worksheet at runs.2.usage/);
    }
  });

  it('reads both PowerShell BOM encodings and ordinary UTF-8', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariq-study-'));
    const path = join(dir, 'study.json');
    try {
      const input = JSON.stringify(worksheet());
      for (const data of [Buffer.from(input), Buffer.from('\uFEFF' + input), Buffer.from('\uFEFF' + input, 'utf16le')]) {
        writeFileSync(path, data);
        const result = spawnSync(process.execPath, [script, path], { encoding: 'utf8' });
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).cells).toHaveLength(18);
      }
    } finally {
      unlinkSync(path);
      rmdirSync(dir);
    }
  });

  it('does not print a private file name when the CLI cannot read a worksheet', () => {
    const result = spawnSync(process.execPath, [script, 'missing-private-input.json'], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain('missing-private-input');
    expect(result.stdout).toBe('');
  });
});
