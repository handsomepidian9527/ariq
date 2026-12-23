import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {hash,inside,snapshot,stat,tree,Transaction} from './scoped-files.mjs';
import {probeRuntime} from './probe-runtime.mjs';

const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const shipped=path.join(pkg,'dist','server.mjs');
const sourceSkill=path.join(pkg,'skills','ariq');
const body=s=>({bytes:Buffer.from(s),mode:0o600});
const BEGIN='# BEGIN ARIQ scoped manager v1', END='# END ARIQ scoped manager v1';
function bad(m){throw Error(m);}
function sameEntry(a,b){
  if(!a||!b||Object.keys(a).sort().join(',')!=='args,command,env')return false;
  return a.command===b.command&&JSON.stringify(a.args)===JSON.stringify(b.args)
    && a.env?.ARIQ_ANONYMOUS==='1' && Object.keys(a.env).length===1;
}
function validUtf8(bytes){
  const s=bytes.toString('utf8');if(!Buffer.from(s).equals(bytes))bad('Config is not valid UTF-8; preserved');return s;
}
// Stdlib TOML is used only as a validator of the one ARIQ record. The unrelated
// settings stay byte-for-byte in place; no general-purpose TOML rewrite.
function tomlEntry(text){
  const code="import sys,json,tomllib\ns=tomllib.loads(sys.stdin.read()).get('mcp_servers',{})\nassert isinstance(s,dict)\nprint(json.dumps(s.get('ariq'),allow_nan=False))";
  const r=spawnSync('python3',['-I','-S','-c',code],{input:text,encoding:'utf8',timeout:5000,maxBuffer:256*1024});
  if(r.status!==0)bad('Cannot validate TOML (Python 3.11+ required or invalid config); no mutation');
  return JSON.parse(r.stdout);
}
function block(entry){
  return '\n'+BEGIN+'\n[mcp_servers.ariq]\ncommand = '+JSON.stringify(entry.command)+'\nargs = ['+JSON.stringify(entry.args[0])+']\n[mcp_servers.ariq.env]\nARIQ_ANONYMOUS = "1"\n'+END+'\n';
}
function stripOwned(text,expected){
  const a=text.indexOf('\n'+BEGIN+'\n'),b=text.indexOf('\n'+END+'\n');
  if(a<0||b<=a||text.indexOf(BEGIN)!==text.lastIndexOf(BEGIN)||text.indexOf(END)!==text.lastIndexOf(END))bad('Modified/missing ARIQ block; preserved');
  const end=b+END.length+2, segment=text.slice(a,end);
  if(hash(segment)!==expected)bad('Edited ARIQ config block; preserved');
  return text.slice(0,a)+text.slice(end);
}
const layout=(host,root)=>({
  dir:path.join(root,'.ariq-local',host),
  skill:path.join(root,host==='claude'?'.claude':'.agents','skills','ariq'),
  config:path.join(root,...(host==='codex'?['.codex','config.toml']:['.mcp.json']))
});
const help='ariq install|update|uninstall|doctor --host codex|claude --scope project|user [--target PROJECT] [doctor: --host-cli /absolute/path/to/codex]\nClaude managed registration: project-only, new or wholly-owned .mcp.json. Codex: Python 3.11+ for TOML validation. Unqualified ariq remains stdio.';
export function parseManage(args){
  const [action,...rest]=args,opts={};
  if(!['install','update','uninstall','doctor'].includes(action))bad(help);
  for(let i=0;i<rest.length;i+=2){
    const k=rest[i],v=rest[i+1];if(!['--scope','--host','--target','--host-cli'].includes(k)||!v||v.startsWith('-')||k in opts)bad(help);opts[k]=v;
  }
  if(!['codex','claude'].includes(opts['--host'])||!['project','user'].includes(opts['--scope']))bad(help);
  if(opts['--host']==='claude'&&opts['--scope']==='user')bad('Claude user auto-registration not implemented; no changes. Choose project scope explicitly or use manual setup.');
  if(opts['--scope']==='user'&&opts['--target'])bad('--target is project-only');
  if(opts['--host']==='codex'&&opts['--scope']==='user'&&process.env.CODEX_HOME&&path.resolve(process.env.CODEX_HOME)!==path.join(os.homedir(),'.codex'))bad('Non-default CODEX_HOME is not managed; no changes');
  const hostCli=opts['--host-cli'];
  if(hostCli&&(action!=='doctor'||opts['--host']!=='codex'||!path.isAbsolute(hostCli)))bad('Only doctor --host codex accepts an explicit absolute --host-cli');
  return {action,host:opts['--host'],scope:opts['--scope'],hostCli,root:path.resolve(opts['--scope']==='user'?os.homedir():opts['--target']||process.cwd())};
}
export async function manage({action,host,scope,root,hostCli},hooks={}){
  if(!['codex','claude'].includes(host)||!['project','user'].includes(scope)||(scope==='user'&&host!=='codex'))bad(help);
  const {dir,skill,config}=layout(host,root), runtime=path.join(dir,'server.mjs'), receipt=path.join(dir,'receipt.json');
  for(const p of [dir,skill])inside(root,p,'dir');
  const cs=snapshot(root,config),rs=snapshot(root,receipt),rt=snapshot(root,runtime);
  const installed=tree(skill), desired=tree(sourceSkill);
  const entry={command:process.execPath,args:[runtime],env:{ARIQ_ANONYMOUS:'1'}};
  const stamp=rs?JSON.parse(rs.bytes):null;
  if(rs&&(!stamp||stamp.type!=='ariq-scoped-v1'||stamp.scope!==scope||stamp.host!==host||!stamp.files||typeof stamp.files!=='object'||Array.isArray(stamp.files)))bad('Unrecognized receipt; preserved');
  const text=cs?validUtf8(cs.bytes):'';
  const expectedBlock=block(entry);
  let remaining=text,oldEntry=null,configState='missing';
  if(host==='codex'){
    oldEntry=tomlEntry(text);
    if(stamp&&action!=='doctor'){
      remaining=stripOwned(text,stamp.configHash);
      if(tomlEntry(remaining)!==null)bad('Conflicting external registration; preserved');
    }else if(!stamp&&action!=='doctor'&&(text.includes(BEGIN)||text.includes(END)))bad('Unowned manager markers; preserved');
  }else{
    if(cs){const json=JSON.parse(text);oldEntry=json?.mcpServers?.ariq??null;}
    if(stamp&&action!=='doctor'&&(!cs||hash(cs.bytes)!==stamp.configHash))bad('Claude config edited; preserved. Use manual reconciliation.');
  }
  if(oldEntry)configState=sameEntry(oldEntry,entry)?'configured_matching_scope':'configured_other';
  const presentHashes=Object.fromEntries([...installed].map(([rel,p])=>[rel,hash(snapshot(root,p).bytes)]));
  const skillOk=!!stamp&&presentHashes['SKILL.md']&&Object.keys(presentHashes).length===Object.keys(stamp.files).length&&Object.entries(stamp.files).every(([k,v])=>presentHashes[k]===v);
  const runtimeOwned=!!(stamp&&rt&&hash(rt.bytes)===stamp.runtimeHash);
  const runtimeCurrent=runtimeOwned&&hash(fs.readFileSync(shipped))===stamp.runtimeHash;
  if(action==='doctor'){
    const status={host,scope,skillInstalled:skillOk?'verified':installed.size?'present_unverified':'absent',
      scopeConfig:configState,mcpRegistered:oldEntry?'declared_not_host_verified':'missing_in_selected_scope',serverReachable:'not_probed',toolsAvailable:'not_probed',hostConversationVerified:'not_tested',
      effectiveHostView:'not_tested',configSource:'selected scope only',smoke:null};
    // Never execute an unverified/foreign runtime just because config points at it.
    if(configState==='configured_matching_scope'&&runtimeCurrent){
      try{status.smoke=await probeRuntime(runtime);status.serverReachable='verified';status.toolsAvailable='verified';}
      catch{status.serverReachable='not_verified';status.toolsAvailable='not_verified';}
    }
    if(hostCli){
      if(host!=='codex'||!path.isAbsolute(hostCli))bad('Explicit absolute Codex CLI required');
      const r=spawnSync(hostCli,['mcp','get','ariq','--json'],{cwd:root,encoding:'utf8',timeout:8000,maxBuffer:128*1024});
      status.effectiveHostView='not_verified';
      if(r.status===0){
        let v;try{v=JSON.parse(r.stdout);}catch{/* no raw host data in diagnostics */}
        const t=v?.transport;
        if(v?.enabled===true&&t?.type==='stdio'&&sameEntry({command:t.command,args:t.args,env:t.env},entry)
           && !(t.env_vars?.length)&&!t.cwd){
          status.effectiveHostView='verified';status.mcpRegistered='verified_effective_host_view';
        }
      }
    }
    const localChecksOK=status.skillInstalled==='verified'&&status.toolsAvailable==='verified';
    const hostChecked=!!hostCli;
    return {...status,localChecksOK,status:!localChecksOK?'local_checks_incomplete':!hostChecked?'local_ready_host_unverified':status.effectiveHostView==='verified'?'effective_registry_verified':'host_not_verified',
      ok:localChecksOK&&(!hostChecked||status.effectiveHostView==='verified')};
  }
  if(!['install','update','uninstall'].includes(action))bad(help);
  if(!stamp){
    if(action!=='install')bad('No ownership receipt: refusing to modify');
    if(stat(dir)||stat(skill)||oldEntry!==null||(host==='claude'&&cs))bad('Existing runtime, skill, or host registration/config is not ours: preserved');
  }else{
    if(!runtimeOwned||!skillOk||!oldEntry)bad('Owned files or registration modified/missing; preserved');
    const expectedOld={command:stamp.node,args:[runtime],env:{ARIQ_ANONYMOUS:'1'}};
    if(!sameEntry(oldEntry,expectedOld))bad('Effective scoped entry modified; preserved');
  }
  const txn=new Transaction(root), remove=action==='uninstall', newFiles={};
  for(const [rel,p] of desired){
    const bytes=fs.readFileSync(p);newFiles[rel]=hash(bytes);
    if(!remove)txn.plan(path.join(skill,rel),body(bytes));
  }
  for(const [rel,p] of installed)if(remove||!desired.has(rel))txn.plan(p,null);
  const bundle=remove?null:fs.readFileSync(shipped);
  txn.plan(runtime,remove?null:body(bundle),rt);
  const jsonText=JSON.stringify({mcpServers:{ariq:entry}},null,2)+'\n';
  const nextConfig=host==='codex'?(remove?remaining:remaining+expectedBlock):(remove?'':jsonText);
  if(host==='codex'&&(!remove?!sameEntry(tomlEntry(nextConfig),entry):tomlEntry(nextConfig)!==null))bad('Planned TOML entry not equivalent; preserved');
  const configCreated=stamp?stamp.configCreated:!cs;
  txn.plan(config,remove&&configCreated&&nextConfig===''?null:{bytes:Buffer.from(nextConfig),mode:cs?.mode??0o600},cs);
  // Record only directories we actually need to create, and intersect receipt
  // claims with the current package's bounded ancestor set on removal.
  const allowedDirs=new Set();
  for(const p of [...txn.ops.map(o=>o.p),receipt]){
    for(let d=path.dirname(p);d!==root;d=path.dirname(d)){
      inside(root,d,'dir');allowedDirs.add(path.relative(root,d));
    }
  }
  const earlier=stamp?.createdDirs??[];
  if(!Array.isArray(earlier)||earlier.some(d=>typeof d!=='string'))bad('Invalid created-directory receipt; preserved');
  const createdDirs=[...new Set([...earlier.filter(d=>allowedDirs.has(d)),...[...allowedDirs].filter(d=>!stat(path.join(root,d)))])].sort();
  const newStamp={type:'ariq-scoped-v1',createdDirs,host,scope,node:process.execPath,files:newFiles,runtimeHash:remove?null:hash(bundle),configHash:hash(host==='codex'?expectedBlock:jsonText),configCreated};
  txn.plan(receipt,remove?null:body(JSON.stringify(newStamp)+'\n'),rs);
  const lock=path.join(root,'.ariq-scoped-manager.lock');
  const fd=fs.openSync(lock,'wx',0o600);
  try{
    const res=await txn.commit(async()=>{
      if(hooks.afterWrite)await hooks.afterWrite();
      if(remove){
        if(snapshot(root,receipt)||snapshot(root,runtime)||tree(skill).size)bad('Uninstall verification failed');
        return {ok:true,removed:'owned skill, runtime, scope entry and receipt',host,scope};
      }
      const check=await manage({action:'doctor',host,scope,root});if(!check.ok)bad('Post-install local verification failed');return check;
    });
    if(remove){
      // Never remove a pre-existing directory, foreign file or another host's tree.
      for(const rel of earlier.filter(d=>allowedDirs.has(d)).sort((a,b)=>b.length-a.length)){
        const d=path.join(root,rel);
        try{inside(root,d,'dir');fs.rmdirSync(d);}catch{/* not empty, not owned or unsafe */}
      }
    }
    return res;
  }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
export {help};
