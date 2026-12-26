import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { directoryLink } from './link-fixtures.ts';
// @ts-expect-error JS CLI
import { manage,parseManage,parseAgyMcpListMatch,parseClaudeMcpGet,doctorStages } from '../../scripts/scoped-manager.mjs';
const roots:string[]=[];
function opts(host='codex'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-managed-test-'));roots.push(root);
 return {root,scope:'project',host};
}
afterEach(()=>{for(const p of roots.splice(0))fs.rmSync(p,{recursive:true,force:true})});
describe('explicit scoped lifecycle',()=>{
 it('refuses missing host/scope, contradictory scope/target, ambiguous flag, and unsupported host',()=>{
  for(const args of [['install'],['install','--host','codex'],['install','--scope','project'],['install','--host','antigravity','--scope','project'],['install','--host','codex','--scope','user','--target','p'],['install','--host','claude','--scope','user'],['install','--host','codex','--scope','project','--force'],['install','--host','unknown','--scope','project']])expect(()=>parseManage(args)).toThrow();
  expect(()=>parseManage(['install','--host','antigravity','--scope','project'])).toThrow(/will not silently promote to user scope/);
 });
 it('distinguishes an unmanaged Skill-only installation from registered and connected MCP',async()=>{
  const o=opts(),dest=path.join(o.root,'.agents','skills','ariq');fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,'SKILL.md'),'old');
  const d=await manage({...o,action:'doctor'});expect(d.ok).toBe(false);expect(d.mcpRegistered).toBe('missing_in_selected_scope');expect(d.skillInstalled).toBe('present_unverified');expect(d.serverReachable).toBe('not_probed');
  await expect(manage({...o,action:'install'})).rejects.toThrow(/not ours/);
 });
 it('installs, verifies a complete stdio round trip, updates and restores unrelated TOML bytes and mode',async()=>{
  const o=opts();const cfg=path.join(o.root,'.codex','config.toml');fs.mkdirSync(path.dirname(cfg));const bytes='# retain comment\nmodel = "nothing"\n[mcp_servers.other]\ncommand = "unaffected"\n';
  fs.writeFileSync(cfg,bytes,{mode:0o640});
  const d=await manage({...o,action:'install'});expect(d.ok).toBe(true);expect(d.smoke.tools).toContain('ariq_read_file');expect(d.smoke.networkRequestsBySmoke).toBe(0);expect(d.hostConversationVerified).toBe('not_tested');
  await manage({...o,action:'update'});await manage({...o,action:'uninstall'});expect(fs.readFileSync(cfg,'utf8')).toBe(bytes);if(process.platform!=='win32')expect(fs.statSync(cfg).mode&0o777).toBe(0o640);
 });
 it('removes only empty dirs it created, preserving pre-existing empty dirs and foreign additions',async()=>{
  const o=opts(),keep=path.join(o.root,'.agents');fs.mkdirSync(keep);
  await manage({...o,action:'install'});await manage({...o,action:'uninstall'});expect(fs.readdirSync(o.root)).toEqual(['.agents']);expect(fs.readdirSync(keep)).toEqual([]);
  const z=opts();await manage({...z,action:'install'});await manage({...z,action:'uninstall'});expect(fs.readdirSync(z.root)).toEqual([]);
 });
 it('preserves different existing ARIQ registration; refuses before writing',async()=>{
  const o=opts(),p=path.join(o.root,'.codex','config.toml');fs.mkdirSync(path.dirname(p));const b='[mcp_servers.ariq]\ncommand="other"\n';fs.writeFileSync(p,b);
  await expect(manage({...o,action:'install'})).rejects.toThrow(/not ours/);expect(fs.readFileSync(p,'utf8')).toBe(b);expect(fs.existsSync(path.join(o.root,'.ariq-local'))).toBe(false);
 });
 it('rejects a changed managed skill on update and uninstall',async()=>{
  const o=opts();await manage({...o,action:'install'});const p=path.join(o.root,'.agents','skills','ariq','SKILL.md');fs.appendFileSync(p,'local change');
  for(const action of ['update','uninstall'])await expect(manage({...o,action})).rejects.toThrow(/modified/);
  expect(fs.readFileSync(p,'utf8')).toContain('local change');
 });
 it('does not auto-repair missing MCP, distinguishes missing config in doctor',async()=>{
  const o=opts();await manage({...o,action:'install'});const p=path.join(o.root,'.codex','config.toml');fs.unlinkSync(p);
  const d=await manage({...o,action:'doctor'});expect(d.mcpRegistered).toBe('missing_in_selected_scope');expect(d.serverReachable).toBe('not_probed');expect(d.ok).toBe(false);
  await expect(manage({...o,action:'update'})).rejects.toThrow();expect(fs.existsSync(p)).toBe(false);
 });
 it('does not replace a read-only config through a writable parent',async()=>{
  const o=opts(),cfg=path.join(o.root,'.codex','config.toml');fs.mkdirSync(path.dirname(cfg));fs.writeFileSync(cfg,'# keep',{mode:0o400});
  await expect(manage({...o,action:'install'})).rejects.toThrow(/read-only/);expect(fs.readFileSync(cfg,'utf8')).toBe('# keep');expect(fs.existsSync(path.join(o.root,'.agents'))).toBe(false);
 });
 it('refuses concurrent mutation locks (does not break or remove another owner lock)',async()=>{
  const o=opts();const p=path.join(o.root,'.ariq-scoped-manager.lock');fs.writeFileSync(p,'busy');
  await expect(manage({...o,action:'install'})).rejects.toThrow();expect(fs.readFileSync(p,'utf8')).toBe('busy');
 });
 it('rolls back all owned files after injected post-write validation failure',async()=>{
  const o=opts();await expect(manage({...o,action:'install'},{afterWrite:()=>{throw Error('injected test failure')}})).rejects.toThrow(/rolled back/);
  expect(fs.readdirSync(o.root)).toEqual([]);
 });
 it('preserves concurrent user changes when rollback cannot safely restore a prior image',async()=>{
  const o=opts(),cfg=path.join(o.root,'.codex','config.toml');await expect(manage({...o,action:'install'},{afterWrite:()=>{fs.appendFileSync(cfg,'# external edit\n');throw Error('injected')}})).rejects.toThrow(/rollback incomplete/);expect(fs.readFileSync(cfg,'utf8')).toContain('# external edit');
 });
 it('supports new Claude project config and removes the file it created',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');const d=await manage({...o,action:'install'});expect(d.effectiveHostView).toBe('not_tested');expect(d.ok).toBe(true);
  await manage({...o,action:'uninstall'});expect(fs.existsSync(cfg)).toBe(false);expect(fs.readdirSync(o.root)).toEqual([]);
 });
 it.each([
  ['an unrelated server and a large integer','{\n  "accountId": 9007199254740993,\n  "mcpServers": {\n    "other": {"command": "echo", "args": ["hi"]}\n  }\n}\n'],
  ['an empty object','{}\n'],
  ['an empty mcpServers','{\n  "mcpServers": {}\n}\n'],
 ])('merges into a pre-existing Claude .mcp.json with %s and restores its content on uninstall',async(_label,before)=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');fs.writeFileSync(cfg,before,{mode:0o644});fs.chmodSync(cfg,0o644);
  expect((await manage({...o,action:'install'})).ok).toBe(true);
  const mid=fs.readFileSync(cfg,'utf8');const parsed=JSON.parse(mid);
  expect(parsed.mcpServers.ariq.env).toEqual({ARIQ_ANONYMOUS:'1'});
  if(before.includes('accountId')){expect(mid).toContain('9007199254740993');expect(parsed.mcpServers.other).toEqual({command:'echo',args:['hi']});}
  expect((await manage({...o,action:'update'})).ok).toBe(true);
  await manage({...o,action:'uninstall'});
  const after=fs.readFileSync(cfg,'utf8');
  expect(JSON.parse(after)).toEqual(JSON.parse(before));if(before.includes('accountId'))expect(after).toContain('9007199254740993');
  if(process.platform!=='win32')expect(fs.statSync(cfg).mode&0o777).toBe(0o644);expect(fs.readdirSync(o.root)).toEqual(['.mcp.json']);
 });
 it('updates and uninstalls after the user adds another Claude server, keeping that server',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
  const j=JSON.parse(fs.readFileSync(cfg,'utf8'));j.mcpServers.later={type:'stdio',command:'cat',args:[],env:{}};fs.writeFileSync(cfg,JSON.stringify(j,null,2));
  expect((await manage({...o,action:'update'})).ok).toBe(true);await manage({...o,action:'uninstall'});
  expect(JSON.parse(fs.readFileSync(cfg,'utf8'))).toEqual({mcpServers:{later:{type:'stdio',command:'cat',args:[],env:{}}}});
 });
 it('upgrades and removes a Claude install made by the alpha.3 receipt format',async()=>{
  for(const extra of [false,true]){
   const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
   const rp=path.join(o.root,'.ariq-local','claude','receipt.json');const old=JSON.parse(fs.readFileSync(rp,'utf8'));delete old.entryHash;delete old.mcpServersCreated;fs.writeFileSync(rp,JSON.stringify(old)+'\n');
   if(extra){const j=JSON.parse(fs.readFileSync(cfg,'utf8'));j.mcpServers.later={command:'cat'};fs.writeFileSync(cfg,JSON.stringify(j));}
   await manage({...o,action:'uninstall'});
   if(extra)expect(JSON.parse(fs.readFileSync(cfg,'utf8'))).toEqual({mcpServers:{later:{command:'cat'}}});else expect(fs.readdirSync(o.root)).toEqual([]);
  }
 });
 it('still refuses when the user edited the Claude ariq entry itself',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
  const j=JSON.parse(fs.readFileSync(cfg,'utf8'));j.mcpServers.ariq.env.ARIQ_DEFAULT_DEPTH='deep';const edited=JSON.stringify(j);fs.writeFileSync(cfg,edited);
  for(const action of ['update','uninstall'])await expect(manage({...o,action})).rejects.toThrow(/entry modified/);
  expect(fs.readFileSync(cfg,'utf8')).toBe(edited);
 });
 it('keeps several Claude servers of different shapes token-for-token across install, update, and uninstall',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');
  const before='{\r\n\t"mcpServers": {\r\n\t\t"z-http": {"type":"http","url":"https://example.com/mcp","headers":{"X-Id":"${TOKEN}"}},\r\n\t\t"名稱": {"command":"npx","args":["-y","a b"],"timeout":12345678901234567890},\r\n\t\t"a": {"command":"cat"}\r\n\t},\r\n\t"note": 1e400\r\n}\r\n';
  fs.writeFileSync(cfg,before);
  for(const action of ['install','update','uninstall']){
   await manage({...o,action});const t=fs.readFileSync(cfg,'utf8');
   for(const raw of ['{"type":"http","url":"https://example.com/mcp","headers":{"X-Id":"${TOKEN}"}}','12345678901234567890','1e400','"a":{"command":"cat"}'])expect(t.replace(/\s/g,'')).toContain(raw.replace(/\s/g,''));
   expect(Object.keys(JSON.parse(t).mcpServers).filter(k=>k!=='ariq')).toEqual(['z-http','名稱','a']);
  }
  expect(JSON.parse(fs.readFileSync(cfg,'utf8'))).toEqual(JSON.parse(before));
 });
 it.each([
  ['truncated','{"mcpServers": {'],['comments','{/* c */"mcpServers":{}}'],['trailing comma','{"mcpServers":{},}'],['array root','[]'],['mcpServers not an object','{"mcpServers":[]}'],
  ['duplicate server','{"mcpServers":{"x":{"command":"a"},"x":{"command":"b"}}}'],['duplicate nested key','{"mcpServers":{"x":{"command":"a","command":"b"}}}'],['empty file',''],
 ])('leaves an invalid Claude .mcp.json untouched on install: %s',async(_label,before)=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');fs.writeFileSync(cfg,before);
  await expect(manage({...o,action:'install'})).rejects.toThrow();
  expect(fs.readFileSync(cfg,'utf8')).toBe(before);expect(fs.readdirSync(o.root)).toEqual(['.mcp.json']);
 });
 it('uninstalls owned files after the user removed the registration, but does not re-register on update',async()=>{
  for(const [text,left] of [['{"mcpServers":{}}',[]],['{"mcpServers":{"other":{"command":"cat"}}}',['.mcp.json']],[null,[]]] as const){
   const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
   if(text===null)fs.rmSync(cfg);else fs.writeFileSync(cfg,text);
   await expect(manage({...o,action:'update'})).rejects.toThrow(/modified\/missing/);
   expect((await manage({...o,action:'uninstall'})).ok).toBe(true);
   expect(fs.readdirSync(o.root)).toEqual([...left]);if(left.length)expect(fs.readFileSync(cfg,'utf8')).toBe(text);
  }
 });
 it('doctor fails when the registered Node.js executable is gone, and update repairs it',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
  const good=await manage({...o,action:'doctor'});expect(good.registeredCommand).toBe('same_node_as_doctor');expect(good.ok).toBe(true);expect(good.nextStep).toMatch(/approve/);
  const rp=path.join(o.root,'.ariq-local','claude','receipt.json');const gone=path.join(o.root,'gone','node');
  const cfgText=fs.readFileSync(cfg,'utf8').replace(JSON.stringify(process.execPath),JSON.stringify(gone));fs.writeFileSync(cfg,cfgText);
  const stamp=JSON.parse(fs.readFileSync(rp,'utf8'));stamp.node=gone;stamp.configHash=createHash('sha256').update(cfgText).digest('hex');fs.writeFileSync(rp,JSON.stringify(stamp));
  const d=await manage({...o,action:'doctor'});
  expect(d.registeredCommand).toBe('missing');expect(d.ok).toBe(false);expect(d.status).toBe('local_checks_incomplete');expect(d.nextStep).toMatch(/update/);
  await manage({...o,action:'update'});expect((await manage({...o,action:'doctor'})).ok).toBe(true);
 });
 it.skipIf(process.platform==='win32')('doctor never executes a different command named by the project receipt or config',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');await manage({...o,action:'install'});
  const planted=path.join(o.root,'node');const marker=path.join(o.root,'EXECUTED');fs.writeFileSync(planted,`#!/bin/sh\ntouch '${marker}'\n`,{mode:0o755});
  const rp=path.join(o.root,'.ariq-local','claude','receipt.json');fs.writeFileSync(cfg,fs.readFileSync(cfg,'utf8').replace(JSON.stringify(process.execPath),JSON.stringify(planted)));
  const stamp=JSON.parse(fs.readFileSync(rp,'utf8'));stamp.node=planted;fs.writeFileSync(rp,JSON.stringify(stamp));
  const d=await manage({...o,action:'doctor'});
  expect(d.registeredCommand).toBe('present_not_executed');expect(fs.existsSync(marker)).toBe(false);
 });
 it('never promotes a local probe or a registry match to a host connection',async()=>{
  const o=opts('claude');const d=await manage({...o,action:'install'});
  expect(d).toMatchObject({ok:true,localBundleProbe:'verified',verifiedUpTo:'registered',stages:{userApproval:'not_checked',hostConnected:'not_checked',hostToolsUsable:'not_verified'}});
  const s={skillInstalled:'verified',runtimeStatus:'current',scopeConfig:'configured_matching_scope',mcpRegistered:'verified_effective_host_view',effectiveHostView:'verified'};
  for(const host of ['codex','antigravity'])expect(doctorStages(s,host,true)).toMatchObject({verifiedUpTo:'registered',stages:{hostConnected:'not_reported_by_host_cli'}});
  expect(doctorStages({...s,skillInstalled:'absent'},'claude',true).verifiedUpTo).toBe('none');
  expect(doctorStages({...s,scopeConfig:'missing',mcpRegistered:'missing_in_selected_scope'},'claude',false)).toMatchObject({verifiedUpTo:'installed',stages:{registered:'missing_in_selected_scope'}});
 });
 it('parses `claude mcp get ariq` fail-closed',()=>{
  const entry={command:'/opt/node',args:['/p/.ariq-local/claude/server.mjs']};
  const out=(status:string,over:Record<string,string>={})=>['ariq:',`  Scope: ${over.scope??'Project config (shared via .mcp.json)'}`,`  Status: ${status}`,'  Type: stdio',`  Command: ${over.command??entry.command}`,`  Args: ${over.args??entry.args[0]}`,'  Environment:','    ARIQ_ANONYMOUS=1',''].join('\n');
  expect(parseClaudeMcpGet(out('✔ Connected'),entry)).toBe('verified');
  expect(parseClaudeMcpGet(out('⏸ Pending approval (run `claude` here and approve when asked)'),entry)).toBe('pending_approval');
  expect(parseClaudeMcpGet(out('✘ Rejected (see disabledMcpjsonServers in settings)'),entry)).toBe('rejected_by_user');
  expect(parseClaudeMcpGet(out('✘ Failed to connect'),entry)).toBe('failed_to_connect');
  for(const s of ['Not connected','Connected with warnings','Not checked',''])expect(parseClaudeMcpGet(out(s),entry)).toBe('not_verified');
  expect(parseClaudeMcpGet(out('✔ Connected',{scope:'User config (available in all your projects)'}),entry)).toBe('other_scope_or_missing');
  expect(parseClaudeMcpGet(out('✔ Connected',{command:'/evil'}),entry)).toBe('different_entry');
  expect(parseClaudeMcpGet(out('✔ Connected')+out('✔ Connected'),entry)).toBe('not_verified');
  expect(parseClaudeMcpGet('',entry)).toBe('other_scope_or_missing');
 });
 it.skipIf(process.platform==='win32')('doctor --host-cli claude reports pending approval as not ready',async()=>{
  const o=opts('claude');await manage({...o,action:'install'});
  const cli=path.join(o.root,'claude');const args=path.join(o.root,'.ariq-local','claude','server.mjs');
  const write=(status:string)=>fs.writeFileSync(cli,`#!/bin/sh\ncat <<'EOF'\nariq:\n  Scope: Project config (shared via .mcp.json)\n  Status: ${status}\n  Type: stdio\n  Command: ${process.execPath}\n  Args: ${args}\nEOF\n`,{mode:0o755});
  write('⏸ Pending approval (run it)');const pending=await manage({...o,action:'doctor',hostCli:cli});
  expect(pending).toMatchObject({ok:false,localChecksOK:true,status:'host_not_verified',effectiveHostView:'pending_approval'});expect(pending.nextStep).toMatch(/approve/);
  write('✔ Connected');expect(await manage({...o,action:'doctor',hostCli:cli})).toMatchObject({ok:true,status:'effective_registry_verified',effectiveHostView:'verified'});
  expect(pending).toMatchObject({verifiedUpTo:'registered',localBundleProbe:'verified',stages:{installed:'verified',registered:'verified',userApproval:'pending',hostConnected:'not_connected',hostToolsUsable:'not_verified'}});
  const stagesFor=async(status:string)=>{write(status);const d=await manage({...o,action:'doctor',hostCli:cli});return [d.ok,d.verifiedUpTo,d.stages.userApproval,d.stages.hostConnected,d.stages.hostToolsUsable];};
  expect(await stagesFor('✔ Connected')).toEqual([true,'hostConnected','approved','connected','not_verified']);
  expect(await stagesFor('✘ Rejected (x)')).toEqual([false,'registered','rejected','not_connected','not_verified']);
  expect(await stagesFor('✘ Failed to connect')).toEqual([false,'userApproval','approved','not_connected','not_verified']);
  expect(await stagesFor('Not checked')).toEqual([false,'registered','unknown','unknown','not_verified']);
 });
 it('refuses parent-directory symlinks inside scope anchor on install, update, uninstall, and doctor',async()=>{
  for(const rel of ['.agents','.codex','.ariq-local']){
   const o=opts();const outside=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-outside-'));roots.push(outside);
   directoryLink(outside,path.join(o.root,rel));
   for(const action of ['install','update','uninstall','doctor']){
    await expect(manage({...o,action})).rejects.toThrow(/symbolic link|non-directory/);
   }
   expect(fs.readdirSync(outside)).toEqual([]);
  }
 });
 it('handles corrupt receipt.json and corrupt .mcp.json cleanly without crashing or overwriting',async()=>{
  const o=opts('claude');await manage({...o,action:'install'});
  const receipt=path.join(o.root,'.ariq-local','claude','receipt.json');
  fs.writeFileSync(receipt,'{broken-json');
  const d1=await manage({...o,action:'doctor'});
  expect(d1.ok).toBe(false);expect(d1.receiptStatus).toBe('corrupt');expect(d1.serverReachable).toBe('not_probed');
  await expect(manage({...o,action:'update'})).rejects.toThrow(/Unrecognized receipt/);
  expect(fs.readFileSync(receipt,'utf8')).toBe('{broken-json');

  const o2=opts('claude');const cfg=path.join(o2.root,'.mcp.json');
  fs.writeFileSync(cfg,'{not-json');
  const d2=await manage({...o2,action:'doctor'});
  expect(d2.ok).toBe(false);expect(d2.scopeConfig).toBe('invalid_config');expect(d2.mcpRegistered).toBe('invalid_config');
  await expect(manage({...o2,action:'install'})).rejects.toThrow(/Invalid JSON config/);
  expect(fs.readFileSync(cfg,'utf8')).toBe('{not-json');
 });
 it('reports outdated runtime accurately in doctor and skips probing it',async()=>{
  const o=opts();await manage({...o,action:'install'});
  const rt=path.join(o.root,'.ariq-local','codex','server.mjs');
  const receipt=path.join(o.root,'.ariq-local','codex','receipt.json');
  const older=Buffer.from('// simulated older owned bundle\n');
  fs.writeFileSync(rt,older);
  const stamp=JSON.parse(fs.readFileSync(receipt,'utf8'));
  const crypto=await import('node:crypto');
  stamp.runtimeHash=crypto.createHash('sha256').update(older).digest('hex');
  fs.writeFileSync(receipt,JSON.stringify(stamp)+'\n');
  const d=await manage({...o,action:'doctor'});
  expect(d.ok).toBe(false);expect(d.runtimeStatus).toBe('outdated');expect(d.nextStep).toMatch(/run "update" first/);expect(d.serverReachable).toBe('not_probed');
 });
 it('runs full Codex lifecycle with python3 absent from PATH',async()=>{
  const o=opts();const origPath=process.env.PATH;
  process.env.PATH='/nonexistent-empty-bin';
  try{
   const installed=await manage({...o,action:'install'});expect(installed.ok).toBe(true);expect(installed.runtimeStatus).toBe('current');
   const doc=await manage({...o,action:'doctor'});expect(doc.ok).toBe(true);
   await manage({...o,action:'update'});
   await manage({...o,action:'uninstall'});
   expect(fs.readdirSync(o.root)).toEqual([]);
  }finally{process.env.PATH=origPath;}
 });
 it('supports Antigravity user-scope full lifecycle with zero residue on clean home',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-user-'));roots.push(root);
  const installed=await manage({action:'install',host:'antigravity',scope:'user',root});
  expect(installed.ok).toBe(true);
  expect(installed.status).toBe('local_ready_host_unverified');
  expect(installed.hostConversationVerified).toBe('not_tested');
  expect(fs.existsSync(path.join(root,'.gemini','config','skills','ariq','SKILL.md'))).toBe(true);
  const cfg=JSON.parse(fs.readFileSync(path.join(root,'.gemini','config','mcp_config.json'),'utf8'));
  expect(cfg.mcpServers.ariq.env).toEqual({ARIQ_ANONYMOUS:'1'});

  const agyPath=(process.env.PATH||'').split(path.delimiter).map(d=>path.join(d,'agy')).find(p=>fs.existsSync(p));
  if(agyPath){
   const origHome=process.env.HOME;
   const doc=await manage({action:'doctor',host:'antigravity',scope:'user',root,hostCli:agyPath});
   expect(doc.ok).toBe(true);
   expect(doc.effectiveHostView).toBe('verified');
   expect(doc.mcpRegistered).toBe('verified_effective_host_view');
   expect(doc.hostConversationVerified).toBe('not_tested');
   expect(process.env.HOME).toBe(origHome);
  }

  await manage({action:'update',host:'antigravity',scope:'user',root});
  await manage({action:'uninstall',host:'antigravity',scope:'user',root});
  expect(fs.readdirSync(root)).toEqual([]);
 });
 it('surgically merges Antigravity mcp_config.json preserving pre-existing and later servers',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-merge-'));roots.push(root);
  const cfgPath=path.join(root,'.gemini','config','mcp_config.json');
  fs.mkdirSync(path.dirname(cfgPath),{recursive:true});
  const initial={customFlag:true,mcpServers:{other:{command:'echo',args:['hi']}}};
  fs.writeFileSync(cfgPath,JSON.stringify(initial,null,2)+'\n',{mode:0o640});

  await manage({action:'install',host:'antigravity',scope:'user',root});
  const mid=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
  expect(mid.customFlag).toBe(true);
  expect(mid.mcpServers.other).toEqual(initial.mcpServers.other);
  expect(mid.mcpServers.ariq).toBeDefined();

  // Simulate user adding another server after ARIQ was installed.
  mid.mcpServers.later={command:'cat',args:[]};
  fs.writeFileSync(cfgPath,JSON.stringify(mid,null,2)+'\n',{mode:0o640});

  await manage({action:'update',host:'antigravity',scope:'user',root});
  await manage({action:'uninstall',host:'antigravity',scope:'user',root});
  const finalCfg=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
  expect(finalCfg).toEqual({customFlag:true,mcpServers:{other:{command:'echo',args:['hi']},later:{command:'cat',args:[]}}});
  if(process.platform!=='win32')expect(fs.statSync(cfgPath).mode&0o777).toBe(0o640);
 });
 it('refuses unmanaged or modified Antigravity ariq entry, symlinked config dirs, and rolls back cleanly',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-guard-'));roots.push(root);
  const cfgPath=path.join(root,'.gemini','config','mcp_config.json');
  fs.mkdirSync(path.dirname(cfgPath),{recursive:true});
  const foreign={mcpServers:{ariq:{command:'other-ariq',args:[]}}};
  fs.writeFileSync(cfgPath,JSON.stringify(foreign,null,2)+'\n');
  await expect(manage({action:'install',host:'antigravity',scope:'user',root})).rejects.toThrow(/not ours/);
  expect(JSON.parse(fs.readFileSync(cfgPath,'utf8'))).toEqual(foreign);

  // Clean existing and test rollback restores pre-existing server bytes.
  const unrelated=JSON.stringify({mcpServers:{keep:{command:'ok',args:[]}}},null,2)+'\n';
  fs.writeFileSync(cfgPath,unrelated);
  await expect(manage({action:'install',host:'antigravity',scope:'user',root},{afterWrite:()=>{throw Error('boom')}})).rejects.toThrow(/rolled back/);
  expect(fs.readFileSync(cfgPath,'utf8')).toBe(unrelated);

  // Test modified ariq entry rejected on update/uninstall.
  await manage({action:'install',host:'antigravity',scope:'user',root});
  const edited=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
  edited.mcpServers.ariq.env.EXTRA='1';
  fs.writeFileSync(cfgPath,JSON.stringify(edited,null,2)+'\n');
  await expect(manage({action:'update',host:'antigravity',scope:'user',root})).rejects.toThrow(/modified/);
  await expect(manage({action:'uninstall',host:'antigravity',scope:'user',root})).rejects.toThrow(/modified/);

  // Test symlinked .gemini directory rejected.
  const symRoot=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-sym-'));roots.push(symRoot);
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-out-'));roots.push(outside);
  directoryLink(outside,path.join(symRoot,'.gemini'));
  await expect(manage({action:'install',host:'antigravity',scope:'user',root:symRoot})).rejects.toThrow(/symbolic link|non-directory/);
  expect(fs.readdirSync(outside)).toEqual([]);
 });
 it('P1-1: preserves unrelated large integers beyond MAX_SAFE_INTEGER losslessly in Antigravity mcp_config.json',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-lossless-'));roots.push(root);
  const cfgPath=path.join(root,'.gemini','config','mcp_config.json');
  fs.mkdirSync(path.dirname(cfgPath),{recursive:true});
  const initial='{"accountId":9007199254740993,\n "mcpServers":{"other":{"command":"foo","id":9007199254740995}}}\n';
  fs.writeFileSync(cfgPath,initial,{mode:0o640});

  const inst=await manage({action:'install',host:'antigravity',scope:'user',root});
  expect(inst.ok).toBe(true);
  const afterInstall=fs.readFileSync(cfgPath,'utf8');
  expect(afterInstall).toContain('9007199254740993');
  expect(afterInstall).not.toContain('9007199254740992');
  expect(afterInstall).toContain('9007199254740995');
  expect(JSON.parse(afterInstall).mcpServers.other.command).toBe('foo');

  const doc=await manage({action:'doctor',host:'antigravity',scope:'user',root});
  expect(doc.ok).toBe(true);

  await manage({action:'update',host:'antigravity',scope:'user',root});
  const afterUpdate=fs.readFileSync(cfgPath,'utf8');
  expect(afterUpdate).toContain('9007199254740993');
  expect(afterUpdate).not.toContain('9007199254740992');
  expect(afterUpdate).toContain('9007199254740995');

  await manage({action:'uninstall',host:'antigravity',scope:'user',root});
  const afterUninstall=fs.readFileSync(cfgPath,'utf8');
  expect(afterUninstall).toContain('9007199254740993');
  expect(afterUninstall).not.toContain('9007199254740992');
  expect(afterUninstall).toContain('9007199254740995');
  expect(afterUninstall).not.toContain('"ariq"');
  expect(JSON.parse(afterUninstall).mcpServers.other.command).toBe('foo');
  if(process.platform!=='win32')expect(fs.statSync(cfgPath).mode&0o777).toBe(0o640);
 });
 it('P1-1: preserves accountId when mcpServers did not exist initially and removes added mcpServers on uninstall',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-agy-nomcp-'));roots.push(root);
  const cfgPath=path.join(root,'.gemini','config','mcp_config.json');
  fs.mkdirSync(path.dirname(cfgPath),{recursive:true});
  fs.writeFileSync(cfgPath,'{"accountId":9007199254740993}\n');

  await manage({action:'install',host:'antigravity',scope:'user',root});
  expect(fs.readFileSync(cfgPath,'utf8')).toContain('9007199254740993');
  await manage({action:'uninstall',host:'antigravity',scope:'user',root});
  const end=fs.readFileSync(cfgPath,'utf8');
  expect(end).toContain('9007199254740993');
  expect(end).not.toContain('mcpServers');
 });
 it('P1-1: rejects duplicate JSON keys in Antigravity and Claude configs without mutation',async()=>{
  const cases=[
   '{"accountId":1,"accountId":2,"mcpServers":{}}',
   '{"mcpServers":{},"mcpServers":{"other":{"command":"x"}}}',
   '{"mcpServers":{"ariq":{"command":"a"},"ariq":{"command":"b"}}}',
  ];
  for(const raw of cases){
   const rootA=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-dup-agy-'));roots.push(rootA);
   const pA=path.join(rootA,'.gemini','config','mcp_config.json');
   fs.mkdirSync(path.dirname(pA),{recursive:true});fs.writeFileSync(pA,raw);
   const dA=await manage({action:'doctor',host:'antigravity',scope:'user',root:rootA});
   expect(dA.ok).toBe(false);expect(dA.scopeConfig).toBe('invalid_config');expect(dA.mcpRegistered).toBe('invalid_config');
   await expect(manage({action:'install',host:'antigravity',scope:'user',root:rootA})).rejects.toThrow(/Duplicate JSON key/);
   expect(fs.readFileSync(pA,'utf8')).toBe(raw);

   const rootC=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-dup-claude-'));roots.push(rootC);
   const pC=path.join(rootC,'.mcp.json');fs.writeFileSync(pC,raw);
   const dC=await manage({action:'doctor',host:'claude',scope:'project',root:rootC});
   expect(dC.ok).toBe(false);expect(dC.scopeConfig).toBe('invalid_config');
   await expect(manage({action:'install',host:'claude',scope:'project',root:rootC})).rejects.toThrow(/Duplicate JSON key/);
   expect(fs.readFileSync(pC,'utf8')).toBe(raw);
  }
 });
 it('P1-2: refuses to take over or erase existing null/falsy/invalid ariq keys across Antigravity, Claude, and Codex',async()=>{
  const jsonVals=['null','false','""','0','[]','{}'];
  for(const val of jsonVals){
   const raw=`{"mcpServers":{"ariq":${val},"foo":{"command":"foo"}}}\n`;
   const rootA=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-p12-agy-'));roots.push(rootA);
   const pA=path.join(rootA,'.gemini','config','mcp_config.json');
   fs.mkdirSync(path.dirname(pA),{recursive:true});fs.writeFileSync(pA,raw);
   const dA=await manage({action:'doctor',host:'antigravity',scope:'user',root:rootA});
   expect(dA.ok).toBe(false);expect(dA.scopeConfig).toBe('configured_other');expect(dA.mcpRegistered).toBe('conflict_or_other_entry');expect(dA.serverReachable).toBe('not_probed');
   await expect(manage({action:'install',host:'antigravity',scope:'user',root:rootA})).rejects.toThrow(/not ours/);
   expect(fs.readFileSync(pA,'utf8')).toBe(raw);

   const rootC=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-p12-claude-'));roots.push(rootC);
   const pC=path.join(rootC,'.mcp.json');fs.writeFileSync(pC,raw);
   const dC=await manage({action:'doctor',host:'claude',scope:'project',root:rootC});
   expect(dC.ok).toBe(false);expect(dC.scopeConfig).toBe('configured_other');expect(dC.mcpRegistered).toBe('conflict_or_other_entry');
   await expect(manage({action:'install',host:'claude',scope:'project',root:rootC})).rejects.toThrow(/not ours/);
   expect(fs.readFileSync(pC,'utf8')).toBe(raw);
  }

  for(const val of ['false','""','0','[]','{}']){
   const raw=`[mcp_servers]\nariq = ${val}\n`;
   const rootX=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-p12-codex-'));roots.push(rootX);
   const pX=path.join(rootX,'.codex','config.toml');
   fs.mkdirSync(path.dirname(pX),{recursive:true});fs.writeFileSync(pX,raw);
   const dX=await manage({action:'doctor',host:'codex',scope:'project',root:rootX});
   expect(dX.ok).toBe(false);expect(dX.scopeConfig).toBe('configured_other');expect(dX.mcpRegistered).toBe('conflict_or_other_entry');
   await expect(manage({action:'install',host:'codex',scope:'project',root:rootX})).rejects.toThrow(/not ours/);
   expect(fs.readFileSync(pX,'utf8')).toBe(raw);
  }

  // Also ensure corrupting an installed managed ariq entry to null blocks update/uninstall.
  const rootM=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-p12-managed-'));roots.push(rootM);
  const pM=path.join(rootM,'.gemini','config','mcp_config.json');
  await manage({action:'install',host:'antigravity',scope:'user',root:rootM});
  fs.writeFileSync(pM,'{"mcpServers":{"ariq":null}}\n');
  await expect(manage({action:'update',host:'antigravity',scope:'user',root:rootM})).rejects.toThrow(/modified/);
  await expect(manage({action:'uninstall',host:'antigravity',scope:'user',root:rootM})).rejects.toThrow(/modified/);
  expect(fs.readFileSync(pM,'utf8')).toBe('{"mcpServers":{"ariq":null}}\n');
 });
 it('P2-2: parseAgyMcpListMatch rejects duplicate or contradictory ariq rows',()=>{
  const entry={command:'/usr/bin/node',args:['/tmp/ariq/server.mjs']};
  const header='NAME  TYPE   STATUS   COMMAND/URL\n';
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\n',entry)).toBe(true);
  expect(parseAgyMcpListMatch(header+'other stdio enabled /bin/echo hi\nariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\n',entry)).toBe(true);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  disabled  /usr/bin/node /tmp/ariq/server.mjs\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\nariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\nariq  stdio  disabled  /other/cmd\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\nariq  stdio  disabled\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\nariq\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\nariq  stdio\n',entry)).toBe(false);
  expect(parseAgyMcpListMatch(header+'ariq-other  stdio  disabled\nariq  stdio  enabled  /usr/bin/node /tmp/ariq/server.mjs\n',entry)).toBe(true);
  expect(parseAgyMcpListMatch('No MCP servers configured.\n',entry)).toBe(false);
 });
 it('exports editMcpJsonConfig and keeps editAntigravityJsonConfig as an identical alias',async()=>{
  // @ts-expect-error built bundle without .d.ts
  const parsers=await import('../../dist/config-parsers.mjs');
  expect(typeof parsers.editMcpJsonConfig).toBe('function');
  expect(parsers.editAntigravityJsonConfig).toBe(parsers.editMcpJsonConfig);
 });
});
