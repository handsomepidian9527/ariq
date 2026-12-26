/**
 * ARIQ MCP Server tool registration (read-only, stdio, compact JSON, zero disk writes by default).
 */

import { registerExploration } from './explore-tool.ts';
import { registerCoverage } from './coverage-tool.ts';
import { registerDecision } from './decision-tool.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { DiscoverySessions } from '../../application/discovery-session.ts';
import { buildHandoff } from '../../application/build-handoff.ts';
import { inspectRepo } from '../../application/inspect-repo.ts';
import { listTree } from '../../application/list-tree.ts';
import {
  SourceAuthRequiredError,
  SourceError,
  SourceNetworkError,
  SourceRateLimitedError,
  type RepositorySource,
} from '../../application/ports/repository-source.ts';
import { projectReadReceipt, readFile } from '../../application/read-file.ts';
import { searchCode } from '../../application/search-code.ts';
import { searchRepos } from '../../application/search-repos.ts';
import { SessionStore } from '../../application/session-store.ts';
import { DisallowedUrlError, InvalidRepoNameError, InvalidRepoPathError } from '../../domain/repo-name.ts';

const DEPTH_SCHEMA = z.enum(['quick', 'standard', 'deep']).optional();
const EVIDENCE_TYPE_SCHEMA = z.enum([
  'search_summary',
  'api_metadata',
  'doc_claim',
  'code_inspected',
  'test_inspected',
  'license_file',
  'external_ci',
  'community_signal',
  'unknown',
]);

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

const PURE_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const REPORTABLE_ERRORS = [
  InvalidRepoNameError,
  InvalidRepoPathError,
  DisallowedUrlError,
  SourceRateLimitedError,
  SourceNetworkError,
  SourceAuthRequiredError,
  SourceError,
];

export function createAriqMcpServer(deps: {
  source: RepositorySource | (() => Promise<RepositorySource>);
  version: string;
  sessions?: SessionStore;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
}): McpServer {
  // Listing tools, local handoff/coverage, or just connecting must not touch
  // credential files or run gh. Cache only this process's first provider.
  const factory=deps.source;
  let cached:Promise<RepositorySource>|undefined;
  const getSource=()=>cached??=(typeof factory==='function'?factory():Promise.resolve(factory))
    .catch(error=>{cached=undefined;throw error;});
  const sessions = deps.sessions ?? new SessionStore();
  const server = new McpServer({ name: 'ariq', version: deps.version });

  server.registerTool(
    'ariq_search_repos',
    {
      description:
        'Manual /ariq only. Search public GitHub repos. Privacy filter, no star cutoff, per-query status. Round-robin or distinct values first.',
      inputSchema: {
        queries: z.array(z.string()).min(1).max(15).describe('Public technical queries'),
        depth: DEPTH_SCHEMA,
        sessionId: z.string().optional().describe('Shared in-memory budget ID'),
        perQuery: z.number().int().min(1).max(20).optional().describe('Default 5 (quick, max 8) or 10 (standard/deep)'),
        diversifyBy: z.enum(['owner', 'language']).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (input) =>
      respond('ariq_search_repos', async () => {
        const budget = sessions.getOrCreate({
          sessionId: input.sessionId,
          depth: input.depth,
          env: deps.env,
        });
        return searchRepos(
          { source: await getSource(), budget },
          { queries: input.queries, perQuery: input.perQuery, diversifyBy: input.diversifyBy, relaxEmpty: true, sessionId: input.sessionId },
        );
      }),
  );

  server.registerTool(
    'ariq_inspect_repo',
    {
      description:
        'Manual /ariq only. Inspect one public GitHub repo pinned to a commit SHA (metadata, license excerpt if missing/NOASSERTION, tree, activity, SHA-scoped CI). Default readmeMode="none".',
      inputSchema: {
        repo: z.string().describe('owner/name or GitHub URL'),
        ref: z.string().optional().describe('Branch, tag, or commit SHA'),
        includeCi: z.boolean().optional().describe('Fetch Actions runs for SHA (default true)'),
        readmeMode: z.enum(['none', 'excerpt', 'full']).optional().describe('none (default) | excerpt (3KB) | full (16KB)'),
        includeReadme: z.boolean().optional().describe('Alias for readmeMode="excerpt"'),
        depth: DEPTH_SCHEMA,
        sessionId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (input) =>
      respond('ariq_inspect_repo', async () => {
        const budget = sessions.getOrCreate({
          sessionId: input.sessionId,
          depth: input.depth,
          env: deps.env,
        });
        return inspectRepo(
          { source: await getSource(), budget, now: deps.now },
          {
            repo: input.repo,
            ref: input.ref,
            includeCi: input.includeCi,
            readmeMode: input.readmeMode,
            includeReadme: input.includeReadme,
            sessionId: input.sessionId,
          },
        );
      }),
  );

  server.registerTool(
    'ariq_list_tree',
    {
      description:
        'Manual /ariq only. List repo paths at a pinned commit SHA with optional pathPrefix and truncation reporting.',
      inputSchema: {
        repo: z.string().describe('owner/name or GitHub URL'),
        ref: z.string().optional().describe('Branch, tag, or SHA'),
        pathPrefix: z.string().optional().describe('Subdirectory prefix'),
        maxEntries: z.number().int().min(1).max(500).optional(),
        depth: DEPTH_SCHEMA,
        sessionId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (input) =>
      respond('ariq_list_tree', async () => {
        const budget = sessions.getOrCreate({
          sessionId: input.sessionId,
          depth: input.depth,
          env: deps.env,
        });
        return listTree(
          { source: await getSource(), budget },
          { repo: input.repo, ref: input.ref, pathPrefix: input.pathPrefix, maxEntries: input.maxEntries, sessionId: input.sessionId },
        );
      }),
  );

  server.registerTool(
    'ariq_read_file',
    {
      description:
        'Manual /ariq only. Read a bounded line-numbered slice from a public GitHub repo at a pinned SHA with secret redaction, untrusted boundary, and permalink.',
      inputSchema: {
        repo: z.string().describe('owner/name or GitHub URL'),
        path: z.string().describe('Repo-relative path'),
        ref: z.string().optional().describe('Branch, tag, or SHA'),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional(),
        maxLines: z.number().int().min(1).max(600).optional(),
        outputMode: z.enum(['full', 'receipt']).optional().describe(
          'full (default) or compact receipt (auto-falls back to full on any anomaly/redaction/gap).',
        ),
        depth: DEPTH_SCHEMA,
        sessionId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (input) =>
      respond('ariq_read_file', async () => {
        const budget = sessions.getOrCreate({
          sessionId: input.sessionId,
          depth: input.depth,
          env: deps.env,
        });
        const result = await readFile(
          { source: await getSource(), budget },
          {
            repo: input.repo,
            path: input.path,
            ref: input.ref,
            startLine: input.startLine,
            endLine: input.endLine,
            maxLines: input.maxLines,
            sessionId: input.sessionId,
          },
        );
        return input.outputMode === 'receipt' ? projectReadReceipt(result) : result;
      }),
  );

  server.registerTool(
    'ariq_search_code',
    {
      description:
        'Manual /ariq only. Search code in one public GitHub repo (auth: default-branch discovery hint; unauth: pinned path fallback).',
      inputSchema: {
        repo: z.string().describe('owner/name or GitHub URL'),
        query: z.string().min(1).max(160).describe('Public code search term'),
        ref: z.string().optional().describe('Branch, tag, or SHA'),
        depth: DEPTH_SCHEMA,
        sessionId: z.string().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (input) =>
      respond('ariq_search_code', async () => {
        const budget = sessions.getOrCreate({
          sessionId: input.sessionId,
          depth: input.depth,
          env: deps.env,
        });
        return searchCode({ source: await getSource(), budget }, { repo: input.repo, query: input.query, ref: input.ref, sessionId: input.sessionId });
      }),
  );

  server.registerTool(
    'ariq_build_handoff',
    {
      description:
        'Manual /ariq compose only. Validate evidence discipline and optionally render a copyable Handoff Markdown block. No disk writes.',
      inputSchema: {
        oneLineConclusion: z.string().min(1),
        depth: z.enum(['quick', 'standard', 'deep']),
        goalAndConstraints: z.string().min(1),
        sourcesCheckedAndMissing: z.array(z.string()),
        candidatesAndReusableParts: z.array(
          z.object({
            claim: z.string(),
            evidenceType: EVIDENCE_TYPE_SCHEMA,
            sourceUrl: z.string(),
            version: z.string(),
            location: z.string(),
            limitations: z.string().optional(),
          }),
        ),
        overlookedToolsOrMethods: z.array(z.string()),
        excludedOptionsAndReasons: z.array(z.string()),
        unverifiedRisksAndMinimalExperiments: z.array(z.string()),
        recommendedOrderAcceptanceAndDecisions: z.array(z.string()),
        claimsVerificationComplete: z.boolean().optional(),
        validateOnly: z.boolean().optional().describe('Return validation JSON only without markdown'),
      },
      annotations: PURE_ANNOTATIONS,
    },
    (input) => respond('ariq_build_handoff', () => Promise.resolve(buildHandoff(input))),
  );

  // Core exploration tool is enabled by default in v0.2.0 Public Alpha (opt-out via ARIQ_DISABLE_EXPLORE=1).
  // Legacy experimental tools remain opt-in.
  const env = deps.env ?? process.env;
  if (env.ARIQ_EXPERIMENT_DISCOVERY === '1') {
    let discovery:DiscoverySessions|undefined;
    server.registerTool('ariq_discover', {
      description: 'Experimental, read-only. Explicit ARIQ discovery only; search before asking.',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        activated:z.literal(true), step:z.enum(['start','continue']), topic:z.string().min(1).max(200).optional(),
        directions:z.array(z.object({label:z.string().min(1).max(48),query:z.string().min(1).max(200),followUp:z.string().min(1).max(200).optional()})).min(1).max(6).optional(),
        runId:z.string().uuid().optional(),focus:z.array(z.string().max(48)).max(6).optional(),skip:z.boolean().optional(),
        strategy:z.enum(['legacy','anchored']).optional().describe('legacy (default) or anchored'),
        view:z.enum(['full','delta']).optional(),maxQueries:z.number().int().min(1).max(8).optional(),limit:z.number().int().min(1).max(10).optional(),mode:z.enum(['rrf','mmr','xquad']).optional()
      }
    }, input=>respond('ariq_discover',async()=>{const source=await getSource();discovery??=new DiscoverySessions(source);return discovery.call(input);}));
  }
  if (env.ARIQ_EXPERIMENT_COVERAGE === '1') registerCoverage(server);
  if (env.ARIQ_EXPERIMENT_DECISION === '1') registerDecision(server);
  if (env.ARIQ_DISABLE_EXPLORE !== '1' && env.ARIQ_EXPERIMENT_EXPLORE !== '0') registerExploration(server);
  return server;
}

async function respond(tool: string, run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await run();
    // Compact JSON saves ~20-25% context tokens on large research responses.
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
    };
  } catch (error) {
    const reportable = REPORTABLE_ERRORS.some((type) => error instanceof type);
    const message = reportable ? (error as Error).message : `Unexpected error in ${tool}`;
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
    };
  }
}
