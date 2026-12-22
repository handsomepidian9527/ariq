// Discovery owns shortlist/triage only. Pinned evidence, license verification and decisions
// stay with existing ARIQ tools and the user. Runs are volatile and process scoped.
import { feedbackProbe, type FeedbackProbe } from '../domain/feedback-probe.ts';
import { randomUUID } from 'node:crypto';
import { resolveBudgetLimits } from '../domain/depth.ts';
import { BudgetTracker } from '../domain/budget.ts';
import { rankDiscovery, type Mode, type Stream } from '../domain/discovery.ts';
import { validateSearchQuery } from '../domain/privacy.ts';
import { detectPromptInjectionSignals, redactSecretsPreservingLines } from '../domain/untrusted.ts';
import type { RepositorySource } from './ports/repository-source.ts';
import { searchRepos } from './search-repos.ts';

export interface Direction { label:string; query:string; followUp?:string }
export interface DiscoveryCall { activated:boolean; step:'start'|'continue'; topic?:string; directions?:Direction[]; runId?:string; focus?:string[]; skip?:boolean; maxQueries?:number; limit?:number; mode?:Mode; view?:'full'|'delta'; strategy?:'legacy'|'anchored' }
type Probe={label:string;query:string; deeper:boolean;feedback?:FeedbackProbe};
type Run={streams:Stream[]; plan:Probe[]; attempts:{lane:string;status:string;newIds:number;newDirectionLeads:number;feedback?:FeedbackProbe}[]; seen:Set<string>; directionSeen:Set<string>; tracker:BudgetTracker; max:number; limit:number; focus:string[]; mode:Mode; at:number; busy:boolean; previous:Map<string,string>; interviewUsed:boolean; noGain:number; blocked:boolean;strategy:string;base:string;autoPlan:boolean;feedbackTried:boolean};
const key=(s:string)=>s.trim().toLowerCase().normalize('NFKC').replace(/\s+/g,' ');
const bounded=(v:number|undefined,def:number,lo:number,hi:number)=>Number.isFinite(v)?Math.max(lo,Math.min(hi,Math.floor(v!))):def;
export interface DiscoveryResult {
 status:string; view?:'full'|'delta'; rankedIds?:string[]; removedIds?:string[]; reason?:string|null; verified?:boolean; runId?:string; evidenceState?:string;
 candidates?:{id:string;url?:string;untrustedDescription?:string;lanes:string[];evidence:string}[];
 probes?:Run['attempts'];remainingDirections?:string[];question?:{prompt:string;options:string[];skippable:boolean};
 caveat?:string;cost?:{searchProbes:number;meteredRequests:number};
}
// Do not infer saturation from two empty scouts while an independent planned
// direction has never been sampled. Preserve hard network/time ceilings.
function saturated(r:Run){
 const tried=new Set(r.attempts.map(x=>key(x.lane)));
 return !r.attempts.some(p=>p.status==='partial')&&r.noGain>=2&&!r.plan.some(p=>!tried.has(key(p.label)));
}
const messages={bad:'Invalid or private input; no queries sent.',unknown:'Unknown/expired discovery run. Start a new explicit investigation.'};

export class DiscoverySessions {
 private runs=new Map<string,Run>();
 constructor(private readonly source:RepositorySource,private readonly now=()=>Date.now()){}
 async call(c:DiscoveryCall):Promise<DiscoveryResult>{
  if(c.activated!==true)return {status:'not_activated',verified:false};
  const now=this.now();
  for(const [id,r] of this.runs)if(!r.busy&&now-r.at>=15*60_000)this.runs.delete(id);
  let id=c.runId??'',r:Run|undefined;
  if(c.step==='start'){
   if(c.runId||c.focus?.length||c.skip||!c.topic||!validateSearchQuery(c.topic).allowed)return {status:'rejected',reason:messages.bad};
   const base=validateSearchQuery(c.topic).sanitizedQuery;
   const dirs=c.directions?.length?c.directions:[
    {label:'direct',query:base,followUp:base+' examples'},
    {label:'workflow',query:base+' workflow',followUp:base+' automation'}];
   if(dirs.length>6||dirs.some(d=>!d.label.trim()||d.label.length>48||(!validateSearchQuery(d.label).allowed)||!validateSearchQuery(d.query).allowed||(d.followUp!=null&&!validateSearchQuery(d.followUp).allowed)))return {status:'rejected',reason:messages.bad};
   if(new Set(dirs.map(d=>key(d.label))).size!==dirs.length)return {status:'rejected',reason:'Each direction needs a distinct label.'};
   if(this.runs.size>=64){const idle=[...this.runs].filter(([,x])=>!x.busy).sort((a,b)=>a[1].at-b[1].at);if(!idle.length)return {status:'busy'};this.runs.delete(idle[0]![0]);}
   const unique=new Set<string>();
   const plan=[...dirs.map(d=>({label:d.label,query:d.query,deeper:false})),...dirs.filter(d=>d.followUp).map(d=>({label:d.label,query:d.followUp!,deeper:true}))].filter(p=>{const q=key(p.query);if(unique.has(q))return false;unique.add(q);return true;});
   const max=bounded(c.maxQueries,4,1,8);
   const limits={...resolveBudgetLimits('standard'),maxRequests:max,maxDurationMs:30_000};
   id=randomUUID();r={streams:[],plan,attempts:[],seen:new Set(),directionSeen:new Set(),tracker:new BudgetTracker('standard',limits,this.now),max,limit:bounded(c.limit,5,1,10),focus:[],mode:c.mode??'rrf',at:now,busy:false,previous:new Map(),interviewUsed:false,noGain:0,blocked:false,strategy:c.strategy??'legacy',base,autoPlan:!c.directions?.length,feedbackTried:false};
   this.runs.set(id,r);
  }else{
   r=this.runs.get(id);if(!r)return {status:'expired',reason:messages.unknown};
   if(r.busy)return {status:'busy'};
   if(c.strategy!==undefined||c.topic!==undefined||c.directions!==undefined||c.mode!==undefined||c.maxQueries!==undefined||c.limit!==undefined||(c.skip&&c.focus?.length))return {status:'rejected',reason:'Start parameters are immutable.'};
   if(c.focus?.length){
    const allowed=new Set(r.plan.map(p=>key(p.label)));
    if(c.focus.some(f=>!allowed.has(key(f))))return {status:'rejected',reason:'Select a remaining direction or skip.'};
    r.focus=[...new Set(c.focus.map(key))];
    // Only reorder, never silently exclude a known tool or erase the other paths.
    r.plan.sort((a,b)=>Number(r!.focus.includes(key(b.label)))-Number(r!.focus.includes(key(a.label))));
   }
  }
  r.busy=true;r.at=now;
  try{
   // First call scouts two distinct directions before considering an interview.
   // Subsequent calls perform at most two probes; user can stop without more searches.
   for(let i=0;i<2 && r.plan.length && r.attempts.length<r.max && !r.blocked && r.tracker.remainingRequests()>0 && !saturated(r);i++){
    const p=r.plan.shift()!;
    const res=await searchRepos({budget:r.tracker,source:this.source},{queries:[p.query],perQuery:8});
    const status=res.queryOutcomes[0]?.status??'failed';
    const hits=res.candidates.map(d=>{
     const id=d.name.toLowerCase();const raw=d.description??'';
     const safe=detectPromptInjectionSignals(raw).length?'[flagged external description withheld]':redactSecretsPreservingLines(raw).text.slice(0,180);
     return {id,description:safe,topics:d.topics.filter(t=>/^[a-z0-9-]{1,40}$/.test(t)).slice(0,8),url:'https://github.com/'+id};
    }).filter(h=>/^[a-z0-9-]+\/[a-z0-9._-]+$/.test(h.id));
    const before=r.seen.size;hits.forEach(h=>r!.seen.add(h.id));const gain=r.seen.size-before;
    const beforeDirection=r.directionSeen.size;
    for(const h of hits)r.directionSeen.add(JSON.stringify([key(p.label),h.id]));
    const directionGain=r.directionSeen.size-beforeDirection;
    r.streams.push({lane:p.label,query:p.query,hits});r.attempts.push({lane:p.label,status,newIds:gain,newDirectionLeads:directionGain,...(p.feedback?{feedback:p.feedback}:{})});
    // A familiar repository on a NEW direction is a lead, not verified functionality.
    if(status==='ok'||status==='empty')r.noGain=(p.feedback ? gain : directionGain)?0:r.noGain+1;else if(status!=='partial')r.blocked=true;
    // Never displace a caller-authored probe or introduce a third probe outside its budget.
    if(r.strategy==='anchored'&&!r.feedbackTried&&!r.blocked&&!r.attempts.some(a=>a.status==='partial')&&r.attempts.length<r.max&&
      !r.plan.some(p=>!p.deeper)&&(r.autoPlan||!r.plan.length)){
      r.feedbackTried=true;
      const f=feedbackProbe(r.base,r.streams,[...r.streams.map(s=>s.query??s.lane),...r.plan.map(p=>p.query)]);
      if(f){if(r.autoPlan&&r.plan[0]?.deeper)r.plan.shift();
        r.plan.unshift({label:'feedback',query:f.query,deeper:true,feedback:f});}
    }
   }
   const probeLimit=r.attempts.length>=r.max||r.tracker.remainingRequests()<=0;
   const partial=r.attempts.some(x=>x.status==='partial');
   const reason=r.attempts.some(x=>x.status==='budget_capped')?'budget_limit':r.blocked?'source_incomplete':!r.plan.length?(partial?'source_incomplete':'planned_directions_exhausted'):probeLimit?'budget_limit':saturated(r)?'low_observed_yield':null;
   const ranked=rankDiscovery({streams:r.streams,mode:r.mode,limit:r.limit,preferences:r.focus});
   const options=this.interview(r);
   const ask=!reason&&options.length>=2&&!r.interviewUsed;
   if(ask)r.interviewUsed=true;
   const view=c.step==='start'?'full':(c.view??'delta');
   const complete=ranked.map(({id,description,url,lanes})=>({id,url,untrustedDescription:description,lanes,evidence:'search_summary'}));
   const current=new Map(complete.map(x=>[x.id,JSON.stringify(x)]));
   const candidates=view==='delta'?complete.filter(x=>r!.previous.get(x.id)!==current.get(x.id)):complete;
   const removedIds=[...r.previous.keys()].filter(k=>!current.has(k));r.previous=current;
   return {status:reason?'stopped':ask?'optional_question':'continue',runId:reason?undefined:id,reason,verified:false,
    view,rankedIds:complete.map(x=>x.id),removedIds,candidates,
    evidenceState:'unverified_metadata_only',probes:r.attempts,remainingDirections:[...new Set(r.plan.map(p=>p.label))],
    ...(ask?{question:{prompt:'Which direction should use the next search budget?',options,skippable:true}}:{}),
    ...(partial?{caveat:'GitHub timed out while searching. Listed leads remain unverified; missing results are unknown. Inspect pinned source and LICENSE before reuse.'}:reason?{caveat:'Search coverage is not completeness. Inspect pinned source and LICENSE before claiming capability or reuse.'}:{}),
    cost:{searchProbes:r.attempts.length,meteredRequests:r.tracker.snapshot().used.requestsMade}};
  }finally{r.busy=false;r.at=this.now();if(r.blocked||!r.plan.length||r.attempts.length>=r.max||r.tracker.remainingRequests()<=0||saturated(r))this.runs.delete(id);}
 }
 private interview(r:Run):string[]{
  if(r.max-r.attempts.length<1)return [];
  const choices=[...new Set(r.plan.map(p=>p.label))].filter(l=>r.streams.some(s=>s.lane===l && s.hits.length));
  // A question only helps if two surveyed directions have materially distinct pools
  // and choosing one can change which follow-up actually gets executed.
  if(r.plan.length<=r.max-r.attempts.length)return [];
  for(const a of choices)for(const b of choices)if(a!==b){
   const x=new Set(r.streams.filter(s=>s.lane===a).flatMap(s=>s.hits.map(h=>h.id)));
   const y=new Set(r.streams.filter(s=>s.lane===b).flatMap(s=>s.hits.map(h=>h.id)));
   const both=[...x].filter(i=>y.has(i)).length;
   if(both/new Set([...x,...y]).size<=.5)return choices;
  }
  return [];
 }
}
