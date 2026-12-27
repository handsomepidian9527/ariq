import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

const serverBundle = resolve(process.cwd(), 'dist/server.mjs');
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('ARIQ MCP Server stdio E2E', () => {
  it('keeps unverified editing requirements visible when an inspected converter reads vertices (#42)', async () => {
    const client = new Client({ name: 'ariq-gap-test', version: '1' });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [serverBundle], env: { ARIQ_ANONYMOUS: '1' },
    });
    await client.connect(transport);
    try {
      const call = async (args: Record<string, unknown>) => {
        const res = await client.callTool({ name: 'ariq_explore', arguments: { activated: true, ...args } });
        expect(res.isError).not.toBe(true);
        return JSON.parse((res.content as { text: string }[])[0]!.text);
      };
      const base = 'https://github.com/zhong110020/labelme/blob/30bf3125915138db5d3938c3b249c37dce5011dc/';
      const query = 'Windows polygon image annotation';
      const converter = {
        url: base + 'examples/instance_segmentation/labelme2coco.py#L111-L117',
        kind: 'repository', capability: 'Reads separate vertex lists from stored shapes',
      };
      const requirements = ['labelme:vertices', 'labelme:multi', 'labelme:offline'];
      const first = await call({ step: 'observe', query, requirements, sources: [
        { url: base + 'README.md#L127-L136', kind: 'docs', capability: 'Saves image annotations in JSON',
          level: 'inspected', locator: 'README.md L127-136' },
        { ...converter, level: 'lead' },
      ] });
      expect(first.requirements).toEqual(requirements.map(id => ({ id, state: 'unresolved' })));
      const { sessionId } = first;
      const read = await call({ step: 'inspect', sessionId, query, sources: [
        { ...converter, level: 'inspected', locator: 'labelme2coco.py L111-117', supports: ['labelme:vertices'] },
      ] });
      const expected = [
        { id: 'labelme:vertices', state: 'reported_support', supports: ['e2'] },
        { id: 'labelme:multi', state: 'unresolved' },
        { id: 'labelme:offline', state: 'unresolved' },
      ];
      expect(read).toMatchObject({ upgraded: ['e2'], remainingSearches: first.remainingSearches, requirements: expected });
      const end = await call({ step: 'finish', sessionId, picks: ['e1'] });
      expect(end).toMatchObject({ requirements: expected, evidence: [{ id: 'e1' }], additionalUnshown: 1,
        searchesReported: 1, researchOutcome: 'completed_with_disclosures', forgotten: true });
      expect(end.disclosures.join(' ')).toMatch(/requirement/i);
    } finally {
      await client.close();
    }
  });

  it('exposes all 7 read-only tools by default and runs ariq_build_handoff cleanly', async () => {
    expect(existsSync(serverBundle)).toBe(true);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverBundle],
      env: {
        ...process.env,
        ARIQ_ANONYMOUS: '1',
      },
    });

    const client = new Client({ name: 'ariq-e2e-test', version: '0.2.0-alpha.5' });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'ariq_build_handoff',
        'ariq_explore',
        'ariq_inspect_repo',
        'ariq_list_tree',
        'ariq_read_file',
        'ariq_search_code',
        'ariq_search_repos',
      ]);

      for (const tool of list.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      }

      const handoffRes = await client.callTool({
        name: 'ariq_build_handoff',
        arguments: {
          oneLineConclusion: 'E2E test handoff generated successfully.',
          depth: 'quick',
          goalAndConstraints: 'Verify MCP stdio transport.',
          sourcesCheckedAndMissing: ['Local stdio MCP server only'],
          candidatesAndReusableParts: [],
          overlookedToolsOrMethods: [],
          excludedOptionsAndReasons: [],
          unverifiedRisksAndMinimalExperiments: [],
          recommendedOrderAcceptanceAndDecisions: ['Proceed to live queries'],
        },
      });

      const content = handoffRes.content as Array<{ type: string; text: string }>;
      expect(content[0]?.type).toBe('text');
      const parsed = JSON.parse(content[0]!.text) as { markdown: string };
      expect(parsed.markdown).toContain('# ARIQ Research Handoff');

      const validatedRes = await client.callTool({
        name: 'ariq_build_handoff',
        arguments: {
          oneLineConclusion: 'Validate-only check.',
          depth: 'quick',
          goalAndConstraints: 'Verify validateOnly mode.',
          sourcesCheckedAndMissing: ['Local stdio MCP server only'],
          candidatesAndReusableParts: [],
          overlookedToolsOrMethods: [],
          excludedOptionsAndReasons: [],
          unverifiedRisksAndMinimalExperiments: [],
          recommendedOrderAcceptanceAndDecisions: ['Proceed'],
          claimsVerificationComplete: true,
          validateOnly: true,
        },
      });
      const vContent = validatedRes.content as Array<{ type: string; text: string }>;
      const vParsed = JSON.parse(vContent[0]!.text) as Record<string, unknown>;
      expect(vParsed.valid).toBe(false);
      expect(vParsed.warningCount).toBe(1);
      expect('markdown' in vParsed).toBe(false);
      expect('oneLineConclusion' in vParsed).toBe(false);
    } finally {
      await client.close();
    }
  });
});

describe('ARIQ MCP Server stdio ariq_read_file outputMode (offline fixture)', () => {
  it('handles omitted, full, receipt, out_of_range, clamped endLine, and invalid outputMode', async () => {
    expect(existsSync(serverBundle)).toBe(true);

    const sha = 'a'.repeat(40);
    const fixtureText = 'one\ntwo\nthree\n';
    const encodedContent = Buffer.from(fixtureText, 'utf8').toString('base64');
    const sizeBytes = Buffer.byteLength(fixtureText, 'utf8');

    const tmp = await mkdtemp(join(tmpdir(), 'ariq-stdio-receipt-'));
    tempDirs.push(tmp);
    const preloadPath = join(tmp, 'mock-github-fetch.mjs');
    await writeFile(
      preloadPath,
      `
const SHA = ${JSON.stringify(sha)};
const CONTENT_B64 = ${JSON.stringify(encodedContent)};
const SIZE = ${JSON.stringify(sizeBytes)};

const FILES = {
  '/repos/example/demo/contents/sample.ts': { name: 'sample.ts', path: 'sample.ts' },
  '/repos/example/demo/contents/docs/guide.md': { name: 'guide.md', path: 'docs/guide.md' },
};

globalThis.fetch = async (input) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
  if (url.origin !== 'https://api.github.com') {
    throw new Error('Blocked non-GitHub URL in offline stdio test: ' + url.toString());
  }
  if (url.pathname === '/repos/example/demo/commits/HEAD') {
    return new Response(JSON.stringify({ sha: SHA }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  const file = FILES[url.pathname];
  if (file) {
    return new Response(JSON.stringify({
      type: 'file',
      name: file.name,
      path: file.path,
      size: SIZE,
      sha: 'b'.repeat(40),
      encoding: 'base64',
      content: CONTENT_B64,
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  throw new Error('Unexpected URL in offline stdio test: ' + url.pathname);
};
`,
      'utf8',
    );

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', pathToFileURL(preloadPath).href, serverBundle],
      env: {
        ...process.env,
        ARIQ_NO_GH_TOKEN: '1',
      },
    });

    const client = new Client({ name: 'ariq-receipt-stdio-test', version: '0.1.3' });
    await client.connect(transport);
    try {
      const parseResult = (res: Awaited<ReturnType<typeof client.callTool>>) => {
        expect(res.isError).not.toBe(true);
        const content = res.content as Array<{ type: string; text: string }>;
        expect(content[0]?.type).toBe('text');
        return JSON.parse(content[0]!.text) as Record<string, unknown>;
      };

      // 1a. Omitted outputMode -> full envelope
      const omitted = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 3,
            sessionId: 'stdio-omitted',
          },
        }),
      );
      expect(omitted.format).toBeUndefined();
      expect(omitted.status).toBe('ok');
      expect(omitted.budget).toBeDefined();
      expect((omitted.budget as Record<string, unknown>).limits).toBeDefined();
      expect('gaps' in (omitted.budget as Record<string, unknown>)).toBe(false);
      expect(omitted.gaps).toEqual([]);
      expect(String(omitted.content)).toContain('<<<UNTRUSTED_EXTERNAL_DATA');
      expect(String(omitted.content)).toContain('1 | one\n2 | two\n3 | three');

      // 1b. depth: "quick" with omitted outputMode MUST stay full (quick caps file reads to 0 -> budget_capped)
      const quickOmitted = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            depth: 'quick',
            startLine: 1,
            endLine: 3,
            sessionId: 'stdio-quick-omitted',
          },
        }),
      );
      expect(quickOmitted.format).toBeUndefined();
      expect(quickOmitted.status).toBe('budget_capped');
      expect(quickOmitted.content).toBeNull();
      expect(quickOmitted.budget).toBeDefined();

      // 2. Explicit outputMode: "full" -> identical full envelope
      const full = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 3,
            outputMode: 'full',
            sessionId: 'stdio-full',
          },
        }),
      );
      expect(full.format).toBeUndefined();
      expect(full.status).toBe('ok');
      expect(full.budget).toBeDefined();
      expect(full.gaps).toEqual([]);
      expect(full.content).toBe(omitted.content);

      // 3a. outputMode: "receipt" on clean code file -> receipt-v1 with exact identical content
      const receipt = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 3,
            outputMode: 'receipt',
            sessionId: 'stdio-receipt-code',
          },
        }),
      );
      expect(receipt.format).toBe('receipt-v1');
      expect(receipt.status).toBe('ok');
      expect(receipt.pinnedCommitSha).toBe(sha);
      expect(receipt.permalink).toBe(`https://github.com/example/demo/blob/${sha}/sample.ts#L1-L3`);
      expect(receipt.evidenceType).toBe('code_inspected');
      expect(receipt.content).toBe(full.content);
      expect('budget' in receipt).toBe(false);
      expect('gaps' in receipt).toBe(false);
      expect('repo' in receipt).toBe(false);
      expect('path' in receipt).toBe(false);

      // 3b. outputMode: "receipt" on doc file -> preserves doc_claim and caution note
      const docFull = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'docs/guide.md',
            startLine: 1,
            endLine: 3,
            outputMode: 'full',
            sessionId: 'stdio-doc-full',
          },
        }),
      );
      const docReceipt = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'docs/guide.md',
            startLine: 1,
            endLine: 3,
            outputMode: 'receipt',
            sessionId: 'stdio-doc-receipt',
          },
        }),
      );
      expect(docReceipt.format).toBe('receipt-v1');
      expect(docReceipt.evidenceType).toBe('doc_claim');
      expect(docReceipt.note).toBe(docFull.note);
      expect(docReceipt.content).toBe(docFull.content);

      // 4. Out-of-range start with outputMode: "receipt" -> falls back to full
      const outOfRange = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 5,
            endLine: 6,
            outputMode: 'receipt',
            sessionId: 'stdio-out-of-range',
          },
        }),
      );
      expect(outOfRange.format).toBeUndefined();
      expect(outOfRange.status).toBe('out_of_range');
      expect(outOfRange.outOfRange).toBe(true);
      expect(outOfRange.content).toBeNull();
      expect(outOfRange.permalink).toBeNull();
      expect(outOfRange.budget).toBeDefined();
      expect(Array.isArray(outOfRange.gaps) && outOfRange.gaps.length > 0).toBe(true);

      // 5. Clamped endLine with outputMode: "receipt" -> falls back to full
      const clamped = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 10,
            outputMode: 'receipt',
            sessionId: 'stdio-clamped',
          },
        }),
      );
      expect(clamped.format).toBeUndefined();
      expect(clamped.status).toBe('ok');
      expect(clamped.startLine).toBe(1);
      expect(clamped.endLine).toBe(3);
      expect(clamped.totalLines).toBe(3);
      expect(clamped.budget).toBeDefined();
      expect(String(clamped.note)).toMatch(/clamped/i);
      expect(Array.isArray(clamped.gaps) && clamped.gaps.length > 0).toBe(true);

      // 6. Shared session contract: call #1 emits budget.limits -> call #2 omits budget.limits & isolates top-level gaps -> call #3 keeps repeated gap -> depth switch re-emits budget.limits
      const sharedClamped1 = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 10,
            outputMode: 'receipt',
            sessionId: 'stdio-shared-session',
          },
        }),
      );
      expect(sharedClamped1.format).toBeUndefined();
      expect(Array.isArray(sharedClamped1.gaps) && sharedClamped1.gaps.length > 0).toBe(true);
      const b1 = sharedClamped1.budget as Record<string, unknown>;
      expect(b1.limits).toBeDefined();
      expect('gaps' in b1).toBe(false);
      expect(b1.priorGapCount).toBe(0);
      expect(b1.sessionGapCount).toBe((sharedClamped1.gaps as string[]).length);

      const sharedClean2 = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 3,
            outputMode: 'receipt',
            sessionId: 'stdio-shared-session',
          },
        }),
      );
      expect(sharedClean2.format).toBe('receipt-v1');
      expect(sharedClean2.status).toBe('ok');
      expect(sharedClean2.pinnedCommitSha).toBe(sha);
      expect(sharedClean2.content).toBe(full.content);

      const sharedCleanFull2b = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 3,
            outputMode: 'full',
            sessionId: 'stdio-shared-session',
          },
        }),
      );
      const b2b = sharedCleanFull2b.budget as Record<string, unknown>;
      expect(b2b.limits).toBeUndefined();
      expect('gaps' in b2b).toBe(false);
      expect(sharedCleanFull2b.gaps).toEqual([]);
      expect((b2b.priorGapCount as number) > 0).toBe(true);

      const sharedClamped3 = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            startLine: 1,
            endLine: 10,
            outputMode: 'receipt',
            sessionId: 'stdio-shared-session',
          },
        }),
      );
      expect(sharedClamped3.format).toBeUndefined();
      expect(Array.isArray(sharedClamped3.gaps) && sharedClamped3.gaps.length > 0).toBe(true);
      expect((sharedClamped3.budget as Record<string, unknown>).limits).toBeUndefined();
      expect('gaps' in (sharedClamped3.budget as Record<string, unknown>)).toBe(false);

      const sharedDeep4 = parseResult(
        await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            depth: 'deep',
            startLine: 1,
            endLine: 3,
            outputMode: 'full',
            sessionId: 'stdio-shared-session',
          },
        }),
      );
      expect((sharedDeep4.budget as Record<string, unknown>).limits).toBeDefined();
      expect('gaps' in (sharedDeep4.budget as Record<string, unknown>)).toBe(false);

      // 7. Invalid outputMode -> rejected by schema validation
      let invalidRejected = false;
      try {
        const invalidRes = await client.callTool({
          name: 'ariq_read_file',
          arguments: {
            repo: 'example/demo',
            path: 'sample.ts',
            outputMode: 'invalid_mode',
            sessionId: 'stdio-invalid',
          },
        });
        invalidRejected = invalidRes.isError === true;
      } catch {
        invalidRejected = true;
      }
      expect(invalidRejected).toBe(true);
    } finally {
      await client.close();
    }
  });
});
