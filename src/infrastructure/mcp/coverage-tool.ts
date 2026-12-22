import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { CoverageSession } from '../../application/coverage-session.ts';
export function registerCoverage(server:McpServer){
  const session=new CoverageSession();
  server.registerTool('ariq_audit_evidence',{
    description:'Opt-in, local-only. After an explicit ARIQ request, freeze material observations (including external competitor/negative leads), then check literal citations or explained dispositions in a draft. Does not fetch URLs or verify meaning, importance, origin or license. Missing observations outside the inventory are invisible.',
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    inputSchema:{
      activated:z.literal(true),observations:z.array(z.object({
        id:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),sourceUrl:z.string().max(1024),role:z.enum(['capability','competitor','license','limitation','alternative']),
        level:z.enum(['lead','inspected']),priority:z.enum(['material','context'])
      })).min(1).max(64).optional(),
      retain:z.boolean().optional().describe('Optional: freeze observations in this stdio process for 10 minutes before drafting; no saved answer or disk writes.'),inventoryId:z.string().uuid().optional(),
      dispositions:z.array(z.object({id:z.string().max(32),status:z.enum(['cited','dismissed','unresolved']),reason:z.string().max(200).optional()})).max(64).optional(),
      answer:z.string().max(32768).optional(),expectedInventory:z.string().regex(/^[a-f0-9]{64}$/).optional()
    }
  },input=>({content:[{type:'text',text:JSON.stringify(session.call(input))}]}));
}
