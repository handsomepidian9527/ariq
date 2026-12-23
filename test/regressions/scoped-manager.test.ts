import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error JS CLI
import { manage,parseManage,parseAgyMcpListMatch } from '../../scripts/scoped-manager.mjs';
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
  await manage({...o,action:'update'});await manage({...o,action:'uninstall'});expect(fs.readFileSync(cfg,'utf8')).toBe(bytes);expect(fs.statSync(cfg).mode&0o777).toBe(0o640);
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
 it('supports new Claude project config, rejects preexisting unrelated config without changing bytes',async()=>{
  const o=opts('claude');const cfg=path.join(o.root,'.mcp.json');const d=await manage({...o,action:'install'});expect(d.effectiveHostView).toBe('not_tested');expect(d.ok).toBe(true);
  await manage({...o,action:'uninstall'});expect(fs.existsSync(cfg)).toBe(false);fs.writeFileSync(cfg,'{"mcpServers":{"other":{}}}');
  await expect(manage({...o,action:'install'})).rejects.toThrow(/not ours/);expect(fs.readFileSync(cfg,'utf8')).toBe('{"mcpServers":{"other":{}}}');
 });
 it('refuses parent-directory symlinks inside scope anchor on install, update, uninstall, and doctor',async()=>{
  for(const rel of ['.agents','.codex','.ariq-local']){
   const o=opts();const outside=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-outside-'));roots.push(outside);
   fs.symlinkSync(outside,path.join(o.root,rel),'dir');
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
  expect(d.ok).toBe(false);expect(d.runtimeStatus).toBe('outdated');expect(d.serverReachable).toBe('not_probed');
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
  expect(fs.statSync(cfgPath).mode&0o777).toBe(0o640);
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
  fs.symlinkSync(outside,path.join(symRoot,'.gemini'),'dir');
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
  expect(fs.statSync(cfgPath).mode&0o777).toBe(0o640);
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
});
