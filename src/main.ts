/**
 * ARIQ MCP Server stdio entrypoint.
 * Read-only, zero disk writes by default, works unauthenticated out of the box.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { GitHubRestSource } from './infrastructure/github/github-rest-source.ts';
import { resolveOptionalToken } from './infrastructure/github/token.ts';
import { createAriqMcpServer } from './infrastructure/mcp/server.ts';

const VERSION = '0.2.0-alpha.1';

async function main(): Promise<void> {
  const source = async () => {
    const token=await resolveOptionalToken(process.env);
    return new GitHubRestSource({token:token?.value??null,version:VERSION});
  };

  const server = createAriqMcpServer({
    source,
    version: VERSION,
    env: process.env,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const msg = error instanceof Error ? error.message : 'ARIQ MCP server failed to start';
  process.stderr.write(`[ariq] ${msg}\n`);
  process.exit(1);
});
