import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error JS CLI
import { manage,parseManage } from '../../scripts/scoped-manager.mjs';
const roots:string[]=[];
function opts(host='codex'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-managed-test-'));roots.push(root);
 return {root,scope:'project',host};
}
afterEach(()=>{for(const p of roots.splice(0))fs.rmSync(p,{recursive:true,force:true})});
describe('explicit scoped lifecycle',()=>{
 it('refuses missing host/scope, contradictory scope/target, ambiguous flag, and unsupported host',()=>{
  for(const args of [['install'],['install','--host','codex'],['install','--scope','project'],['install','--host','antigravity','--scope','project'],['install','--host','codex','--scope','user','--target','p'],['install','--host','claude','--scope','user'],['install','--host','codex','--scope','project','--force']])expect(()=>parseManage(args)).toThrow();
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
});
