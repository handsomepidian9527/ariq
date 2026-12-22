import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {checkDecision} from '../../domain/decision.ts';
const id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/), version=z.string().min(1).max(80).optional();
export function registerDecision(server:McpServer){
 server.registerTool('ariq_check_decision',{
  description:'Manual local constraint check after reading sources. Enter only public identifiers, short factual paraphrases and exact locators. Mark current hard constraints, open preferences, and historical guesses separately. Reports caller-labelled contradictions/gaps and at most one skippable question, never a recommendation or a semantic verification. Skip for obvious single-fact answers.',
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  inputSchema:{
   activated:z.literal(true),candidates:z.array(z.object({id,version})).min(1).max(6),
   criteria:z.array(z.object({id,basis:z.enum(['required_now','open_preference','historical']),kind:z.enum(['capability','license','policy'])})).min(1).max(6),
   receipts:z.array(z.object({id,candidate:id,criterion:id,sourceUrl:z.string().url().max(1024),locator:z.string().min(1).max(200),fact:z.string().min(1).max(200),
     role:z.enum(['implementation','documentation','license','terms','test','metadata']),version,state:z.enum(['inspected','lead']),direction:z.enum(['supports','blocks','conditional'])})).max(48),
   skipQuestion:z.boolean().optional()
  }
 },input=>({content:[{type:'text',text:JSON.stringify(checkDecision(input))}]}));
}
