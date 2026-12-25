// First-party offline stdio driver. No dependencies; no auth or network. Caller explicitly
// supplies recorded public host observations. No model or external search is simulated here.
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const file=f=>fileURLToPath(new URL(f,import.meta.url));
const server=file('../dist/server.mjs'),skill=file('../skills/ariq/SKILL.md');
const rows=process.argv[2]==='--interactive'?null:JSON.parse(readFileSync(process.argv[2]??file('../examples/explore-demo.json'),'utf8'));
if(rows!==null&&(!Array.isArray(rows)||rows.length>64))throw Error('Expected an array of up to 64 tool argument objects.');
const child=spawn(process.execPath,[server],{stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH,ARIQ_ANONYMOUS:'1'}});
const responses=createInterface({input:child.stdout})[Symbol.asyncIterator]();
let id=0,session;
async function rpc(method,params){
 const msg=JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n';
 const at=performance.now();const timer=setTimeout(()=>child.kill(),15000);
 try {child.stdin.write(msg);const res=await responses.next();if(res.done)throw Error('MCP server closed.');
 const r=JSON.parse(res.value);if(r.id!==id||r.error)throw Error(JSON.stringify(r.error??'unexpected response'));
 return {result:r.result,reqBytes:Buffer.byteLength(msg),resBytes:Buffer.byteLength(res.value+'\n'),ms:performance.now()-at};
 }finally{clearTimeout(timer);}
}
function emit(o){console.log(JSON.stringify(o));}
try {
 const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'ariq-explore-driver',version:'0.2.0-alpha.5'}});
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const list=await rpc('tools/list',{});
 emit({event:'setup',listed:list.result.tools.map(t=>t.name),runtimeSha256:createHash('sha256').update(readFileSync(server)).digest('hex'),
   skillFileSha256:createHash('sha256').update(readFileSync(skill)).digest('hex'),skillReadByAgent:'not_attested_by_driver',initializationAndListResponseBytes:init.resBytes+list.resBytes});
 const inputs=rows??createInterface({input:process.stdin});
 for await(const row of inputs){const a=typeof row==='string'?JSON.parse(row):row;if(a.sessionId==='$session')a.sessionId=session;
  const r=await rpc('tools/call',{name:'ariq_explore',arguments:a});let out;
  try{out=JSON.parse(r.result.content[0].text);}catch{out={validationError:r.result.content[0].text};}
  if(out.sessionId)session=out.sessionId;
  emit({event:'tools/call',name:'ariq_explore',step:a.step,arguments:a,result:out,isError:!!r.result.isError,requestBytes:r.reqBytes,responseBytes:r.resBytes,elapsedMs:r.ms});
 }
}finally{child.stdin.end();}
