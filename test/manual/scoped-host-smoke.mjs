// Integration only: local package + real registry CLI if installed, no real user HOME.
// Prereq: npm ci && npm run build, tar, git, codex on PATH.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {probeRuntime} from '../../scripts/probe-runtime.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),t=fs.mkdtempSync(path.join(os.tmpdir(),'ariq-package-smoke-'));
const win=process.platform==='win32';
const h=path.join(t,'home'),proj=path.join(t,'project 測試'),pkg=path.join(t,'unpacked');
const env={PATH:process.env.PATH,HOME:h,CODEX_HOME:path.join(h,'.codex'),npm_config_cache:path.join(t,'cache'),XDG_CONFIG_HOME:path.join(t,'xdg-config'),XDG_DATA_HOME:path.join(t,'xdg-data'),XDG_CACHE_HOME:path.join(t,'xdg-cache'),ARIQ_ANONYMOUS:'1'};
if(win) Object.assign(env,{
 USERPROFILE:h,APPDATA:path.join(h,'roaming'),LOCALAPPDATA:path.join(h,'local'),
 SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,TEMP:t,TMP:t,
});
const events=[];
function run(cmd,args,cwd=t,ok=true){
 const r=spawnSync(cmd,args,{cwd,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
 if(ok&&r.status!==0)throw Error(path.basename(cmd)+' failed ('+(r.error?.code??r.status)+'): '+(r.stderr??'').slice(-512));
 return r;
}
function record(name,details={}){events.push({name,...details});}
try{
 for(const d of [env.CODEX_HOME,proj,pkg])fs.mkdirSync(d,{recursive:true});
 const cli=process.env.PATH.split(path.delimiter).filter(path.isAbsolute).map(p=>path.join(p,win?'codex.exe':'codex')).find(p=>{try{fs.accessSync(p,fs.constants.X_OK);return true}catch{return false}});
 assert.ok(cli,'codex CLI is required for this smoke');
 // On Windows npm.cmd is a shell wrapper. Invoke the bundled npm CLI without a shell.
 const pack=['pack','--offline','--json','--ignore-scripts','--pack-destination',t];
 const npm=win?[process.execPath,path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js')]:['npm'];
 const info=JSON.parse(run(npm[0],[...npm.slice(1),...pack],root).stdout)[0];
 run('tar',['-xzf',path.join(t,info.filename),'--strip-components=1','-C',pkg]);
 const packedEntry=path.join(pkg,JSON.parse(fs.readFileSync(path.join(pkg,'package.json'))).bin.ariq);
 const manage=(action,scope,extra=[],ok=true)=>run(process.execPath,[packedEntry,action,'--scope',scope,'--host','codex',...(scope==='project'?['--target',proj]:[]),...extra],t,ok);
 const parsed=r=>JSON.parse(r.stdout);
 record('packed bin no-args remains stdio',await probeRuntime(packedEntry));
 run('git',['init','-q',proj]);
 const global=path.join(env.CODEX_HOME,'config.toml');
 const unrelated='# original\n[mcp_servers.untouched]\ncommand = "not-running"\n';
 fs.writeFileSync(global,unrelated);
 const local=parsed(manage('install','project'));assert.equal(local.ok,true);assert.equal(local.status,'local_ready_host_unverified');
 assert.equal(fs.readFileSync(global,'utf8'),unrelated);record('project installation leaves global config exact; local handshake',local);
 const before=manage('doctor','project',['--host-cli',cli],false);record('untrusted project effective view',{exit:before.status,status:parsed(before).status,registry:parsed(before).mcpRegistered});
 assert.equal(before.status,2);
 // Test fixture sets trust for its OWN temporary blank Git project, never installer.
 fs.appendFileSync(global,'\n[projects.'+JSON.stringify(proj)+']\ntrust_level = "trusted"\n');
 const trustedBytes=fs.readFileSync(global,'utf8');
 const after=parsed(manage('doctor','project',['--host-cli',cli]));assert.equal(after.mcpRegistered,'verified_effective_host_view');record('trusted project effective registration',after);

 // An actual broken candidate with no MCP implementation exits normally: post-write
 // initialize must fail, and previous package, config, receipt and skill must survive.
 const dist=path.join(pkg,'dist','server.mjs'),source=path.join(pkg,'skills','ariq','SKILL.md');
 const original=fs.readFileSync(dist),oldSkill=fs.readFileSync(source);
 const managed=[path.join(proj,'.ariq-local','codex','server.mjs'),path.join(proj,'.ariq-local','codex','receipt.json'),path.join(proj,'.agents','skills','ariq','SKILL.md'),path.join(proj,'.codex','config.toml')];
 const beforeUpgrade=managed.map(f=>fs.readFileSync(f));
 fs.writeFileSync(dist,'// deliberately incomplete offline fixture: no MCP server\n');
 fs.appendFileSync(source,'\n<!-- migration fixture -->\n');
 const failure=manage('update','project',[],false);assert.notEqual(failure.status,0);assert.match(failure.stderr,/rolled back/);
 managed.forEach((f,i)=>assert.deepEqual(fs.readFileSync(f),beforeUpgrade[i]));
 record('real packed CLI update of non-MCP candidate fails verification and rolls back runtime/config/skill/receipt exactly');
 fs.writeFileSync(dist,Buffer.concat([original,Buffer.from('\n// reviewed upgrade fixture\n')]));
 const upgraded=parsed(manage('update','project'));assert.equal(upgraded.localChecksOK,true);
 assert.equal(fs.readFileSync(managed[0]).equals(beforeUpgrade[0]),false);
 assert.equal(fs.readFileSync(managed[2]).equals(oldSkill),false);
 record('valid changed runtime + skill upgrade succeeds, reverified over stdio');
 fs.writeFileSync(dist,original);fs.writeFileSync(source,oldSkill);
 manage('uninstall','project');
 assert.deepEqual(fs.readdirSync(proj),['.git']);assert.equal(fs.readFileSync(global,'utf8'),trustedBytes);record('project uninstall zero added files/dirs, global unchanged');
 const us=parsed(manage('install','user'));assert.equal(us.ok,true);const userCheck=parsed(manage('doctor','user',['--host-cli',cli]));assert.equal(userCheck.mcpRegistered,'verified_effective_host_view');record('user-scope MCP registration verified',userCheck);
 fs.appendFileSync(global,'\n[late.user]\nkeep = true\n');manage('uninstall','user');
 assert.equal(fs.readFileSync(global,'utf8'),trustedBytes+'\n[late.user]\nkeep = true\n');record('uninstall preserves unrelated earlier and later TOML bytes');
 console.log(JSON.stringify({result:'pass',node:process.version,codex:run(cli,['--version']).stdout.trim(),pack:info.filename,packFileCount:info.entryCount,events},null,2));
}finally{fs.rmSync(t,{recursive:true,force:true});}
