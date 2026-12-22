import {expect,it} from 'vitest';
import {feedbackProbe} from '../../src/domain/feedback-probe.ts';
import {DiscoverySessions} from '../../src/application/discovery-session.ts';
import type {RepositorySource} from '../../src/application/ports/repository-source.ts';
const seed=(owner:string,topics:string[])=>({id:owner+'/a',topics});
const st=[{lane:'texture',hits:[seed('one',['spritesheet','python']),seed('two',['spritesheet','typescript'])]}];
it('generates a novel anchored query and provenance from two owners, otherwise abstains',()=>{
 expect(feedbackProbe('atlas packer',st,[])).toEqual({query:'atlas packer spritesheet',term:'spritesheet',sources:['one/a','two/a']});
 expect(feedbackProbe('atlas packer',st,['ATLAS PACKER  SPRITESHEET'])).toBeNull();
 expect(feedbackProbe('atlas packer',[{lane:'x',hits:[seed('a',['spritesheet']),{id:'a/b',topics:['spritesheet']}]}],[])).toBeNull();
});
it('does not rewrite constrained queries or send injected tags',()=>{
 for(const base of ['atlas language:rust','atlas without python','"atlas packer"','atlas -python','alice@example.org'])expect(feedbackProbe(base,st,[])).toBeNull();
 expect(feedbackProbe('atlas packer',[{lane:'x',hits:[seed('a',['new tag','topic:private']),seed('b',['new tag','topic:private'])]}],[])).toBeNull();
});
function src(){
 const calls:string[]=[];
 const source={authMode:'unauthenticated',isAuthenticated:false,search:async(q:string)=>{calls.push(q);
  return(q==='atlas packer spritesheet'?[{name:'top/tool',topics:['spritesheet']}]:st[0]!.hits.map(h=>({name:h.id,topics:h.topics})))
    .map(h=>({...h,url:'https://github.com/'+h.name,description:'metadata',stars:2,license:'MIT',archived:false,language:'C++',pushedAt:''}));
 }} as unknown as RepositorySource;
 return {sessions:new DiscoverySessions(source),calls};
}
it('executes a real alternate provider query on opt-in, same hard ceiling; baseline remains intact',async()=>{
 for(const strategy of ['anchored','legacy'] as const){
  const s=src();const a=await s.sessions.call({activated:true,step:'start',topic:'atlas packer',strategy,maxQueries:3});
  const b=await s.sessions.call({activated:true,step:'continue',runId:a.runId,skip:true});
  expect(s.calls.length).toBe(3);
  expect(s.calls[2]).toBe(strategy==='anchored'?'atlas packer spritesheet':'atlas packer examples');
  expect(b.rankedIds?.includes('top/tool')).toBe(strategy==='anchored');expect(b.verified).toBe(false);
 }
});
it('one-call tasks keep the same query and authored followups have priority',async()=>{
 const a=src();await a.sessions.call({activated:true,step:'start',topic:'atlas packer',maxQueries:1,strategy:'anchored'});
 expect(a.calls).toEqual(['atlas packer']);
 const b=src();await b.sessions.call({activated:true,step:'start',topic:'atlas packer',strategy:'anchored',directions:[{label:'original',query:'original seed',followUp:'manual branch'}],maxQueries:2});
 expect(b.calls).toEqual(['original seed','manual branch']);
});

it('rejects a restatement, keeps constraints and abstains rather than dropping long user intent',()=>{
 const r=[{lane:'x',hits:[seed('a',['texture-atlas','uv-packing']),seed('b',['texture-atlas','uv-packing'])]}];
 expect(feedbackProbe('texture atlas',r,[])?.query).toBe('texture atlas uv-packing');
 expect(feedbackProbe('offline engraving preview',r,[])).toBeNull();
 const f=[{lane:'x',hits:[seed('a',['subset']),seed('b',['subset'])]}];
 expect(feedbackProbe('font subsetting',f,[])?.query).toBe('font subset');
});
