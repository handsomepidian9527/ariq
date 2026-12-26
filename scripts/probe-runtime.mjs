// Sequential MCP handshake. Spawn only the known ARIQ bundle, never a command read from host config.
import { spawn } from 'node:child_process';
export async function probeRuntime(bundle) {
  const env={ARIQ_ANONYMOUS:'1',ARIQ_NO_GH_TOKEN:'1'};
  if(process.platform==='win32'){
    if(process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    if(process.env.ComSpec)env.ComSpec=process.env.ComSpec;
  }
  const proc=spawn(process.execPath,[bundle],{stdio:['pipe','pipe','ignore'],env});
  let buf='',next=0,total=0,waiting,terminal;
  function end(e){terminal=e;if(waiting){waiting.reject(e);waiting=null;}}
  proc.on('error',end);
  proc.stdin.on('error',end);
  proc.on('exit',()=>end(Error('runtime exited')));
  const timer=setTimeout(()=>{end(Error('stdio timeout'));proc.kill('SIGKILL');},7000);
  proc.stdout.on('data',chunk=>{
    total+=chunk.length;
    if(total>512*1024){end(Error('stdio output limit'));proc.kill('SIGKILL');return;}
    buf+=chunk.toString();
    while(buf.includes('\n')){
      const line=buf.slice(0,buf.indexOf('\n')).replace(/\r$/,'');buf=buf.slice(buf.indexOf('\n')+1);
      let m;try{m=JSON.parse(line);}catch{end(Error('invalid stdio JSON'));return;}
      if(waiting&&m.id===waiting.id){
        const w=waiting;waiting=null;
        if(m.error)w.reject(Error('MCP RPC error'));else w.resolve(m.result);
      }
    }
  });
  function send(x){proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...x})+'\n');}
  function rpc(method,params){
    if(terminal)return Promise.reject(terminal);
    return new Promise((resolve,reject)=>{waiting={id:++next,resolve,reject};send({id:next,method,params});});
  }
  try{
    const init=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'ariq-doctor',version:'1'}});
    if(!init?.serverInfo?.version)throw Error('invalid initialize response');
    send({method:'notifications/initialized'});
    const list=await rpc('tools/list',{});
    const names=(list?.tools||[]).map(t=>t.name);
    const expected=['ariq_explore','ariq_build_handoff','ariq_search_repos','ariq_inspect_repo','ariq_list_tree','ariq_read_file','ariq_search_code'];
    if(!expected.every(n=>names.includes(n)))throw Error('expected default ARIQ tools missing');
    const call=await rpc('tools/call',{name:'ariq_explore',arguments:{activated:true,step:'plan',query:'documentation example',depth:'quick'}});
    const proof=JSON.parse(call?.content?.[0]?.text||'null');
    if(call?.isError||proof?.status!=='planned'||proof?.networkRequestsByThisTool!==0)throw Error('offline tool smoke failed');
    return {serverVersion:init.serverInfo.version,tools:names,smoke:'offline plan',networkRequestsBySmoke:0};
  }finally{clearTimeout(timer);proc.stdin.end();proc.kill('SIGKILL');}
}
