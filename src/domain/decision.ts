// A constraint table over CALLER classifications. No fetch, persistent state, or semantic verification.
import { publicUrl } from './coverage.ts';
import { validateSearchQuery } from './privacy.ts';
import { detectPromptInjectionSignals,redactSecretsPreservingLines } from './untrusted.ts';
type Basis='required_now'|'open_preference'|'historical';
type Role='implementation'|'documentation'|'license'|'terms'|'test'|'metadata';
type Direction='supports'|'blocks'|'conditional';
type Candidate={id:string;version?:string};
type Criterion={id:string;basis:Basis;kind:'capability'|'license'|'policy'};
type Receipt={id:string;candidate:string;criterion:string;sourceUrl:string;locator:string;fact:string;role:Role;
  version?:string;state:'inspected'|'lead';direction:Direction};
export type Check={activated:boolean;candidates:Candidate[];criteria:Criterion[];receipts:Receipt[];skipQuestion?:boolean};
const allowed:Record<Criterion['kind'],Role[]>={capability:['implementation','documentation','test'],license:['license','terms'],policy:['terms','documentation','license']};
const fail=(code:string)=>({status:'rejected' as const,code,verified:false as const});
const safe=(s:string)=>s.length<=200&&!!s.trim()&&!/[\u0000-\u001F\u007F]/.test(s)&&validateSearchQuery(s).allowed&&!redactSecretsPreservingLines(s).redacted&&!detectPromptInjectionSignals(s).length;
const id=(s:string)=>/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s)&&safe(s);
const identifiers=(arr:{id:string}[])=>arr.every(r=>id(r.id))&&new Set(arr.map(r=>r.id)).size===arr.length;
type Status='reported_support'|'reported_block'|'conflicting'|'unresolved';
export function checkDecision(c:Check) {
 if(c.activated!==true)return fail('not_activated');
 if(c.candidates.length<1||c.candidates.length>6||c.criteria.length<1||c.criteria.length>6||c.receipts.length>48)return fail('bounds');
 if(!identifiers(c.candidates)||!identifiers(c.criteria)||!identifiers(c.receipts))return fail('invalid_or_duplicate_id');
 const byC=new Map(c.candidates.map(x=>[x.id,x])),byR=new Map(c.criteria.map(x=>[x.id,x]));
 if(c.candidates.some(x=>x.version!==undefined&&(!safe(x.version)||x.version.length>80)))return fail('invalid_version');
 const note:{id:string;reason:string}[]=[];const seen=new Set<string>(),groups=new Map<string,Receipt[]>();
 for(const r of c.receipts){
   const a=byC.get(r.candidate),b=byR.get(r.criterion);const u=publicUrl(r.sourceUrl);
   if(!a||!b||!u||!safe(r.locator)||!safe(r.fact)||(r.version!==undefined&&(!safe(r.version)||r.version.length>80)))return fail('invalid_receipt');
   // Fragments are meaningful line/section anchors. Source identity is never case-folded in the path.
   const key=JSON.stringify([a.id,b.id,u,r.locator.trim(),r.fact.trim(),r.role,r.state,r.version??null,r.direction]);
   if(seen.has(key)){note.push({id:r.id,reason:'duplicate'});continue;}seen.add(key);
   let reason='';if(r.state!=='inspected')reason='lead';else if(!allowed[b.kind].includes(r.role))reason='wrong_source_role';
   else if(a.version!==undefined&&r.version!==a.version)reason='other_or_unknown_version';
   else if(a.version===undefined&&r.version!==undefined)reason='unspecified_target_for_versioned_receipt';
   if(reason){note.push({id:r.id,reason});continue;}
   const address=a.id+':'+b.id;const entries=groups.get(address)??[];entries.push(r);groups.set(address,entries);
 }
 const matrix=c.candidates.flatMap(a=>c.criteria.filter(x=>x.basis!=='historical').map(b=>{
   const rs=groups.get(a.id+':'+b.id)??[];
   const p=rs.some(r=>r.direction==='supports'),n=rs.some(r=>r.direction==='blocks'),q=rs.some(r=>r.direction==='conditional');
   const state:Status=p&&n?'conflicting':q?'unresolved':n?'reported_block':p?'reported_support':'unresolved';
   return {candidate:a.id,criterion:b.id,state,receipts:rs.map(r=>r.id)};
 }));
 const required=c.criteria.filter(x=>x.basis==='required_now'), states=(candidate:string)=>matrix.filter(x=>x.candidate===candidate&&required.some(r=>r.id===x.criterion));
 const eligible=c.candidates.filter(x=>states(x.id).every(r=>r.state==='reported_support')).map(x=>x.id);
 const supported=required.length?eligible:[],unassessed=required.length?[]:eligible;
 const blocked=c.candidates.filter(x=>states(x.id).some(r=>r.state==='reported_block')).map(x=>x.id);
 const pending=c.candidates.filter(x=>!eligible.includes(x.id)&&!blocked.includes(x.id)).map(x=>x.id);
 // Only preference questions affecting otherwise-supported options; do not turn evidence uncertainty into a user interview.
 let question:{criterion:string;ifRequired:string[];ifNotRequired:string[];skippable:true}|null=null;
 if(!c.skipQuestion&&eligible.length>=2){
   for(const b of c.criteria.filter(x=>x.basis==='open_preference')){
     const rows=matrix.filter(x=>x.criterion===b.id&&eligible.includes(x.candidate));
     if(rows.length!==eligible.length||rows.some(x=>x.state!=='reported_support'&&x.state!=='reported_block'))continue;
     const keep=rows.filter(x=>x.state==='reported_support').map(x=>x.candidate);
     if(keep.length&&keep.length<eligible.length){question={criterion:b.id,ifRequired:keep,ifNotRequired:eligible,skippable:true};break;}
   }
 }
 const gap=matrix.find(x=>pending.includes(x.candidate)&&required.some(r=>r.id===x.criterion)&&x.state==='conflicting')??
  matrix.find(x=>pending.includes(x.candidate)&&required.some(r=>r.id===x.criterion)&&x.state==='unresolved');
 return {status:'checked' as const,verified:false,semanticSupport:'not_evaluated' as const,
  requiredCount:required.length,observed:{supported,blocked,pending,unassessed},matrix,excluded:note,ignoredHistory:c.criteria.filter(x=>x.basis==='historical').map(x=>x.id),
  ...(gap?{nextEvidence:{candidate:gap.candidate,criterion:gap.criterion,reason:gap.state}}:{}),question,
  limits:'Only listed current hard gates are considered. No hard gates means unassessed, not supported. Caller-labelled receipts only. No source fetched, entailment checked, or product selected. Missing alternatives and omitted contrary evidence remain invisible.'};
}
