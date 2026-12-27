import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {Explorations,MAX_REQUIREMENTS} from '../../application/exploration.ts';
const field=(n:number)=>z.string().min(1).max(n);
const requirements=z.array(field(48)).max(MAX_REQUIREMENTS).optional();
export function registerExploration(server:McpServer){
 const sessions=new Explorations();
 server.registerTool('ariq_explore',{
  description:'Manual /ariq only. Ephemeral inquiry notebook for host public searches: tracks plans, source/capability receipts, optional 1-question branching, and honest gaps. No network, no file writes, no semantic scoring. Set ARIQ_DISABLE_EXPLORE=1 to disable.',
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  inputSchema:{activated:z.literal(true),step:z.enum(['plan','observe','inspect','question','answer','finish','stop']),
   sessionId:z.string().uuid().optional(),depth:z.enum(['quick','standard','deep']).optional(),query:field(160).optional(),
   requirements:requirements.describe('Public lowercase route:check IDs on observe/inspect. Link only inspected sources.'),
   sources:z.array(z.object({url:field(1024),kind:z.enum(['docs','paper','workflow','community','repository','other']),capability:field(155),level:z.enum(['lead','inspected']),locator:field(100).optional(),
     supports:requirements,rulesOut:requirements})).max(8).optional(),
   outcome:z.enum(['results','empty','unavailable']).optional(),
   facts:z.array(z.object({key:field(48),basis:z.enum(['confirmed_now','past_preference','model_inference']),note:field(120)})).max(6).optional(),
   dimension:field(48).optional(),prompt:field(150).optional(),options:z.array(z.object({label:field(65),evidence:field(12),query:field(160)})).min(2).max(3).optional(),
   choice:z.number().int().min(1).max(3).optional(), freeAnswer:field(120).optional(),newQuery:field(160).optional(),skip:z.boolean().optional(),
   format:z.enum(['compact','full']).optional(),picks:z.array(field(12)).max(6).optional()}
 },x=>({content:[{type:'text',text:JSON.stringify(sessions.call(x))}]}));
}
