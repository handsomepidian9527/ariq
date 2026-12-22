import {it,expect} from 'vitest';
import {DiscoverySessions,type DiscoveryCall} from '../../src/application/discovery-session.ts';
import type {RepositorySource} from '../../src/application/ports/repository-source.ts';
const dirs=[{label:'lookup',query:'q1',followUp:'q1b'},{label:'workflow',query:'q2',followUp:'q2b'},{label:'reuse',query:'q3',followUp:'q3b'}];
function fixture(map:Record<string,string[]>={}){
 const calls:string[]=[];
 const source={authMode:'unauthenticated',isAuthenticated:false,search:async(q:string)=>{calls.push(q);if(q==='timeout')throw Error('provider timeout');return (map[q]??[q]).map(id=>({name:'org/'+id,url:'https://github.com/org/'+id,description:'reusable component',stars:0,topics:[],license:'MIT',pushedAt:'',archived:false,language:'TS'}));}} as unknown as RepositorySource;
 return {sessions:new DiscoverySessions(source),calls};
}
const start:DiscoveryCall={step:'start',activated:true,topic:'public tools',directions:dirs,maxQueries:3};
it('has no network for inactive/private requests, including unselected follow-up queries',async()=>{
 const {sessions:s,calls}=fixture();
 expect((await s.call({...start,activated:false})).status).toBe('not_activated');
 expect((await s.call({...start,directions:[{...dirs[0]!,followUp:'Bearer abcdef0123456789abcdef'}]})).status).toBe('rejected');
 expect(calls).toEqual([]);
});
it('searches first, asks only when the answer can change actual allocation, permits skip',async()=>{
 for(const focus of [['workflow'],[]]){
  const {sessions:s,calls}=fixture();const out=await s.call(start);
  expect(out.status).toBe('optional_question');expect(calls).toEqual(['q1','q2']);
  const end=await s.call({step:'continue',activated:true,runId:out.runId,focus,skip:!focus.length});
  expect(calls[2]).toBe(focus.length?'q2b':'q3');expect(end.reason).toBe('budget_limit');
  expect(end.verified).toBe(false);expect((await s.call({step:'continue',activated:true,runId:out.runId})).status).toBe('expired');
 }
});
it('keeps known repository discoverable on a fresh direction without equating topic to evidence',async()=>{
 const {sessions:s}=fixture({q1:['x'],q2:['x'],q3:['x']});const a=await s.call(start);
 expect(a.status).toBe('continue');const b=await s.call({activated:true,step:'continue',runId:a.runId});
 expect(b.probes?.at(-1)).toMatchObject({newIds:0,newDirectionLeads:1});
 expect(b.candidates?.[0]).toMatchObject({id:'org/x',evidence:'search_summary'});
});
it('distinguishes source failure, empty diminishing yield, exhaustion and cap',async()=>{
 const failed=await fixture().sessions.call({...start,directions:[{label:'a',query:'timeout'}]});expect(failed.reason).toBe('source_incomplete');
 const empty=await fixture({q1:[],q2:[]}).sessions.call({...start,directions:dirs.slice(0,2)});expect(empty.reason).toBe('low_observed_yield');
 const single=await fixture().sessions.call({...start,directions:[{label:'a',query:'q'}]});expect(single.reason).toBe('planned_directions_exhausted');expect(single.question).toBeUndefined();
});
it('does not abandon unexamined directions after two empty preliminary searches',async()=>{
 const {sessions:s,calls}=fixture({q1:[],q2:[],q3:['useful']});const a=await s.call(start);
 expect(a.status).toBe('continue');const b=await s.call({activated:true,step:'continue',runId:a.runId});
 expect(calls).toEqual(['q1','q2','q3']);expect(b.rankedIds).toEqual(['org/useful']);
});
it('sends only new or changed objects but sufficient ranked IDs to reconstruct, with optional full view',async()=>{
 for(const view of ['delta','full'] as const){
 const s=fixture().sessions;const a=await s.call(start);
 const b=await s.call({activated:true,step:'continue',runId:a.runId,skip:true,view});
 expect(b.rankedIds?.length).toBe(3);expect(b.candidates?.length).toBe(view==='delta'?1:3);
 const records=new Map([...(a.candidates??[]),...(b.candidates??[])].map(x=>[x.id,x]));expect(b.rankedIds?.every(id=>records.has(id))).toBe(true);
 }
});
