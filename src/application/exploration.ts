// Read-only host-assisted inquiry. All state expires in this process. This module never
// makes a search request, calls a model, touches the filesystem or verifies a remote claim.
import {randomUUID} from 'node:crypto';
import {publicUrl} from '../domain/coverage.ts';
import {validateSearchQuery} from '../domain/privacy.ts';
import {detectPromptInjectionSignals,redactSecretsPreservingLines} from '../domain/untrusted.ts';

export type Depth='quick'|'standard'|'deep';
export type Source={url:string;kind:'docs'|'paper'|'workflow'|'community'|'repository'|'other';capability:string;level:'lead'|'inspected';locator?:string;
  supports?:string[];rulesOut?:string[]};
export type Option={label:string;evidence:string;query:string};
export type Fact={key:string;basis:'confirmed_now'|'past_preference'|'model_inference';note:string};
export type Explore={activated:boolean;step:'plan'|'observe'|'inspect'|'question'|'answer'|'finish'|'stop';sessionId?:string;depth?:Depth;query?:string;
  sources?:Source[];outcome?:'results'|'empty'|'unavailable';facts?:Fact[];requirements?:string[];dimension?:string;prompt?:string;options?:Option[];
  choice?:number;freeAnswer?:string;newQuery?:string;skip?:boolean;format?:'compact'|'full';picks?:string[]};
type Receipt=Source&{id:string};
type Session={id:string;depth:Depth;last:number;queries:Map<string,{q:string;done:boolean}>;sources:Map<string,Receipt>;facts:Map<string,Fact>;requirements:Set<string>;
  asked:Set<string>;question?:{axis:string;options:Option[]};round:number;askedAt:number;lastQuestionChanges:number;next?:string;
  history:{axis:string;resolution:'chosen'|'free'|'skipped';nextQuery?:string}[];deviations:{expected:string;observed:string}[];
  changes:number;dry:number;failures:number;totalAdded:number;totalUpgraded:number;totalDuplicates:number;noGainSearches:number;};
const maxSearches:Record<Depth,number>={quick:2,standard:5,deep:10};
const fail=(code:string)=>({status:'rejected',code});
const key=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const queryTerms=(s:string)=>[...new Set(key(s).split(/\s+/u))].sort().join(' ');
const safe=(s:string,max=180)=>Boolean(s.trim())&&s.length<=max&&!/[\p{Cc}\p{Cf}<>]/u.test(s)&&validateSearchQuery(s).allowed&&!redactSecretsPreservingLines(s).redacted&&!detectPromptInjectionSignals(s).length;
const safeQ=(s?:string):s is string=>!!s&&safe(s,160)&&!/(https?:\/\/|www\.)/i.test(s); // public keywords only, not URLs/chat transcripts
const sourceUrl=(raw:string)=>{
  const url=publicUrl(raw); if(!url)return null;
  try{const u=new URL(url), decoded=decodeURIComponent(u.href);
    if(/%(?:2f|5c|3f|23|25|40|3d)/i.test(raw)||/(?:^|\/)(?:Users|private\/var|var\/folders)\//.test(u.pathname)||!safe(u.hostname,120)||u.search||/[\p{Cc}\p{Cf}<>]/u.test(decoded)||u.hash.includes('=')||/[?@=]/.test(decodeURIComponent(u.pathname+u.hash))||!decodeURIComponent(u.pathname+' '+u.hash).match(/.{1,180}/gu)?.every(part=>validateSearchQuery(part).allowed)||redactSecretsPreservingLines(decoded).redacted)return null;
    return u.href;
  }catch{return null;}
};
const receiptKey=(s:Source,locator?:string)=>JSON.stringify([s.url,key(s.capability),locator]);
export const MAX_REQUIREMENTS=6;

function recordReceipts(s:Session,sources:Source[],declared:string[]){
  if(declared.length>MAX_REQUIREMENTS||declared.some(id=>!safe(id,48)||!/^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/.test(id)))return fail('invalid_requirement');
  const requirements=new Set([...s.requirements,...declared]);
  if(requirements.size>MAX_REQUIREMENTS)return fail('requirement_capacity');
  // Later rows can contradict an earlier link in the same batch. Commit the batch atomically.
  const receipts=new Map(s.sources);
  const added:{id:string;level:string}[]=[],upgraded:string[]=[];let duplicates=0;
  for(const {supports=[],rulesOut=[],...r} of sources){
    const linked=supports.length||rulesOut.length;
    let sk=receiptKey(r),old=receipts.get(sk);
    if(linked){
      if(r.level!=='inspected'||(old?.level==='inspected'&&r.kind!==old.kind))return fail('matching_inspection_required');
      // A second linked passage needs its own locator. Keep the first ID for lead upgrades.
      if(old?.level==='inspected'&&old.locator!.trim()!==r.locator!.trim()){
        sk=receiptKey(r,r.locator!.trim());
        old=receipts.get(sk);
      }
    }
    let receipt:Receipt;
    if(!old){
      if(receipts.size>=64)return fail('source_capacity');
      const id='e'+(receipts.size+1);
      receipt={...r,id};added.push({id,level:r.level});
    }else if(old.level==='lead'&&r.level==='inspected'){
      receipt={...r,id:old.id};
      const created=added.find(item=>item.id===old.id);
      if(created)created.level=r.level;
      else upgraded.push(old.id);
    }else{
      receipt=old;duplicates++;
    }
    if(linked){
      if(supports.length>MAX_REQUIREMENTS||rulesOut.length>MAX_REQUIREMENTS||
        [...supports,...rulesOut].some(id=>!requirements.has(id)))return fail('invalid_requirement_link');
      const supportIds=new Set([...(receipt.supports??[]),...supports]);
      const blockedIds=new Set([...(receipt.rulesOut??[]),...rulesOut]);
      if([...supportIds].some(id=>blockedIds.has(id)))return fail('contradictory_receipt');
      receipt={...receipt,supports:[...supportIds],rulesOut:[...blockedIds]};
    }
    receipts.set(sk,receipt);
  }
  s.sources=receipts;
  s.requirements=requirements;
  return {added,upgraded,duplicates};
}

function requirementReport(s:Session){
  if(!s.requirements.size)return {};
  const receipts=[...s.sources.values()];
  return {requirements:[...s.requirements].map(id=>{
    const supports=receipts.filter(r=>r.supports?.includes(id)).map(r=>r.id);
    const rulesOut=receipts.filter(r=>r.rulesOut?.includes(id)).map(r=>r.id);
    const state=supports.length ? (rulesOut.length?'conflicting':'reported_support')
      : rulesOut.length?'reported_block':'unresolved';
    return {id,state,...(supports.length?{supports}:{}),...(rulesOut.length?{rulesOut}:{})};
  })};
}

const KINDS=['docs','paper','workflow','community','repository','other'];
const BASIS=['confirmed_now','past_preference','model_inference'];
export class Explorations{
  private readonly items=new Map<string,Session>();
  constructor(private readonly now:()=>number=Date.now){}
  call(x:Explore):Record<string,unknown>{
    if(x.activated!==true)return fail('manual_activation_required');
    const now=this.now(); for(const [id,s] of this.items)if(now-s.last>=30*60*1000)this.items.delete(id);
    let s=x.sessionId?this.items.get(x.sessionId):undefined;
    if(x.sessionId&&!s)return fail('unknown_or_expired_session');
    if(!s&&!['observe','plan'].includes(x.step))return fail('research_first');
    if(s&&x.depth&&s.depth!==x.depth)return fail('depth_fixed_for_session');
    if(!s){
      if(this.items.size>=24)return fail('session_capacity');
      s={id:randomUUID(),depth:x.depth??'standard',last:now,queries:new Map(),sources:new Map(),facts:new Map(),requirements:new Set(),
        asked:new Set(),round:0,askedAt:-1,lastQuestionChanges:-1,history:[],deviations:[],changes:0,dry:0,failures:0,
        totalAdded:0,totalUpgraded:0,totalDuplicates:0,noGainSearches:0};
    }
    const hasLinks=x.sources?.some(r=>r.supports?.length||r.rulesOut?.length);
    if(x.step!=='observe'&&x.step!=='inspect'&&(x.requirements!==undefined||hasLinks))return fail('requirements_only_with_evidence');
    const facts=x.facts??[];
    if(facts.length>6||facts.some(f=>!BASIS.includes(f.basis)||!safe(f.key,48)||!safe(f.note,120)))return fail('invalid_fact');
    if(facts.length&&x.step!=='observe')return fail('facts_only_with_observation');
    if(new Set([...s.facts.keys(),...facts.map(f=>key(f.key)+'|'+f.basis)]).size>24)return fail('fact_capacity');
    const commit=()=>{s!.last=now;this.items.set(s!.id,s!);};
    const meta=()=>({sessionId:s!.id,remainingSearches:maxSearches[s!.depth]-s!.queries.size});
    if(x.step==='stop'){this.items.delete(s.id);return {status:'stopped',forgotten:true};}
    if(x.step==='finish'){
      const all=[...s.sources.values()],byID=new Map(all.map(r=>[r.id,r]));
      if(x.picks&&(new Set(x.picks).size!==x.picks.length||x.picks.length>6||x.picks.some(p=>!byID.has(p))))return fail('unknown_or_duplicate_pick');
      // Do not let the first three uninspected hits hide a later inspected result.
      // Keep one provisional lead visible when both kinds exist; only caller picks encode importance.
      const inspected=all.filter(r=>r.level==='inspected'),leads=all.filter(r=>r.level==='lead');
      const auto=x.format==='full'||!inspected.length||!leads.length?all:
        [...inspected.slice(0,2),leads[0]!,...inspected.slice(2),...leads.slice(1)];
      const chosen=x.picks?x.picks.map(id=>byID.get(id)!):auto;
      const rows=(x.format==='full'?chosen:chosen.slice(0,3)).map(r=>({id:r.id,capability:r.capability,source:r.url,kind:r.kind,level:r.level,...(r.locator?{locator:r.locator}:{})}));
      const visible=new Set(rows.map(r=>r.id));
      const searchesReported=[...s.queries.values()].filter(q=>q.done).length;
      const disclosures:string[]=[];
      const report=requirementReport(s);
      const gaps=report.requirements?.some(r=>r.state!=='reported_support');
      if(gaps)disclosures.push('Review the named requirements with missing or contrary evidence. Links are host-reported.');
      if(s.question)disclosures.push(`Pending question on "${s.question.axis}" was left unanswered.`);
      if(s.next)disclosures.push(`Selected follow-up query "${s.next}" was never executed and recorded.`);
      if(s.deviations.length)disclosures.push(`${s.deviations.length} reported search(es) did not match the selected follow-up query; semantic equivalence is unknown.`);
      if(s.noGainSearches)disclosures.push(`${s.noGainSearches} reported search(es) executed without adding new or upgraded receipts.`);
      if(s.totalDuplicates)disclosures.push(s.requirements.size
        ?`${s.totalDuplicates} repeated receipt(s) added no new evidence. Requirement links are still included.`
        :`${s.totalDuplicates} repeated receipt(s) were ignored as duplicates; query execution is not new evidence.`);
      const recalled=[...s.facts.values()].filter(f=>f.basis!=='confirmed_now').map(f=>key(f.key));
      const answered=new Set(s.history.filter(h=>h.resolution!=='skipped').map(h=>h.axis));
      const promoted=[...new Set(recalled)].filter(k=>s!.facts.has(k+'|confirmed_now')&&!answered.has(k));
      if(promoted.length)disclosures.push(`${promoted.map(k=>`"${k}"`).join(', ')}: reported as confirmed now and also as a past preference or inference, with no answer recorded here. Make sure the user said it in this conversation.`);
      if(s.failures)disclosures.push(`${s.failures} reported search(es) were unavailable (distinct from empty results).`);
      if(!all.length)disclosures.push('No source receipts were recorded; workflow completion is not research success.');
      else if(!inspected.length)disclosures.push('Only uninspected leads were recorded; workflow completion is not verified research.');
      const researchOutcome=s.question||s.next||!all.length||!searchesReported?'incomplete'
        :!inspected.length?'leads_only'
        :gaps||s.deviations.length||s.totalDuplicates||s.noGainSearches||s.failures?'completed_with_disclosures'
        :'evidence_recorded';
      const output={status:'finished',workflowCompleted:true,researchOutcome,
        evidence:rows,additionalUnshown:all.length-rows.length,...report,
        selection:x.picks?'caller_picks':x.format==='full'?'all':'mixed_evidence_not_relevance',
        unshownByLevel:{inspected:inspected.filter(r=>!visible.has(r.id)).length,lead:leads.filter(r=>!visible.has(r.id)).length},
        questions:s.history.length,pendingQuestion:!!s.question,unperformedFollowup:!!s.next,
        ...(s.question?{pendingQuestionAxis:s.question.axis}:{}),
        ...(s.next?{pendingFollowupQuery:s.next}:{}),
        ...(s.deviations.length?{queryDeviations:s.deviations}:{}),
        searchesReported,unavailable:s.failures,
        evidenceSummary:{searchesReported,newReceiptsAdded:s.totalAdded,receiptsUpgraded:s.totalUpgraded,
          duplicateReceiptsIgnored:s.totalDuplicates,noGainSearches:s.noGainSearches,
          inspectedCount:inspected.length,leadCount:leads.length,unavailableSearches:s.failures},
        ...(disclosures.length?{disclosures}:{}),
        semanticAssessment:'unknown_not_evaluated_by_tool',
        provenance:'Host-reported; leads are not verification. Known-to-user and decision impact require user confirmation.',
        ...(x.format==='full'?{facts:[...s.facts.values()],turns:s.history}:{}),forgotten:true};
      this.items.delete(s.id);return output;
    }
    if(x.step==='plan'||x.step==='observe'||x.step==='inspect'){
      const query=x.query;if(!safeQ(query))return fail('public_query_required');
      const k=key(query), prior=s.queries.get(k);
      if(x.step==='inspect'&&!prior?.done)return fail('observation_required');
      if(x.step!=='inspect'&&prior?.done){
        if(hasLinks)return fail('use_inspect_for_requirement_links');
        if(x.requirements?.length){
          if(s.question)return fail('answer_or_skip_pending_question');
          const count=s.requirements.size;
          const batch=recordReceipts(s,[],x.requirements);
          if('code' in batch)return batch;
          if(s.requirements.size>count)commit();
        }
        return {status:'duplicate',code:'already_reported',...meta(),...(x.step==='observe'?requirementReport(s):{})};
      }
      if(!prior&&s.queries.size>=maxSearches[s.depth])return fail('search_budget_exhausted');
      if(s.question)return fail('answer_or_skip_pending_question');
      if(x.step==='plan'){
        if(prior)return {status:'duplicate',code:'already_planned',...meta()};
        s.queries.set(k,{q:query,done:false});commit();return {status:'planned',query,...meta(),runBy:'host_public_search',networkRequestsByThisTool:0};
      }
      const sources=x.sources??[],outcome=x.outcome??'results';
      if(sources.length>8||(outcome==='results'&&!sources.length)||(outcome!=='results'&&sources.length)|| (x.step==='inspect'&&outcome!=='results'))return fail('invalid_result_shape');
      const validated:Source[]=[];
      for(const r of sources){
        const u=sourceUrl(r.url);if(!u||!KINDS.includes(r.kind)||!safe(r.capability,155)||(r.locator!==undefined&&!safe(r.locator,100))||
          !['lead','inspected'].includes(r.level)||(r.level==='inspected'&&!r.locator?.trim()))return fail('invalid_source_or_missing_locator');
        validated.push({...r,url:u});
      }
      if(x.step==='inspect'&&validated.some(r=>!s.sources.has(receiptKey(r))))return fail('inspect_existing_receipt_only');
      const batch=recordReceipts(s,validated,x.requirements??[]);
      if('code' in batch)return batch;
      const {added,upgraded,duplicates}=batch;
      for(const f of facts)s.facts.set(key(f.key)+'|'+f.basis,{...f});
      s.queries.set(k,{q:query,done:true});if(outcome==='unavailable')s.failures++;
      const gain=added.length+upgraded.length;s.changes+=gain;
      s.totalAdded+=added.length;s.totalUpgraded+=upgraded.length;s.totalDuplicates+=duplicates;
      if(x.step==='observe'){s.round++; if(gain){s.dry=0;}else{s.dry++;s.noGainSearches++;}}
      const expectedQuery=x.step==='observe'?s.next:undefined;
      const followed=expectedQuery?key(expectedQuery)===k:null;
      if(followed)s.next=undefined;
      else if(followed===false)s.deviations.push({expected:expectedQuery!,observed:query});
      commit();return {status:'recorded',...meta(),queryExecuted:true,newInformationGained:gain>0,
        added,upgraded,duplicates,...requirementReport(s),followedProposedQuery:followed,
        ...(followed===false?{expectedFollowupQuery:expectedQuery,
          deviationWarning:'Observed query did not match the selected follow-up query; semantic equivalence is unknown and the selected follow-up remains unperformed.'}:{}),
        ...(gain===0?{noNewEvidenceNotice:'Query was reported as executed, but yielded no new or upgraded receipts (repeated, empty, or unavailable data). Executing a query is not new evidence.'}:{}),
        ...(s.dry>=2?{stoppingHint:'Last two reported searches added no new receipt. Stop if no decision-relevant gap; not proof of exhaustion.'}:{}),
        ...(facts.length?{factBasis:'Current answers guide this run. Prior preferences and inferences never remove candidates.'}:{}),proof:'host_report_only'};
    }
    if(x.step==='question'){
      if(!s.round||s.sources.size<2)return fail('two_source_backed_alternatives_required');
      if(s.question)return fail('awaiting_one_answer');
      if(s.queries.size>=maxSearches[s.depth])return fail('no_followup_budget');
      if(s.round<=s.askedAt||s.changes<=s.lastQuestionChanges)return fail('perform_new_research_before_next_question');
      if(s.next)return fail('record_selected_followup_before_another_question');
      if(!x.dimension||!safe(x.dimension,48)||!x.prompt||!safe(x.prompt,150))return fail('invalid_question');
      const axis=key(x.dimension);
      if(s.facts.has(axis+'|confirmed_now')||s.asked.has(axis))return fail('dimension_already_settled');
      const opts=x.options??[],byID=new Map([...s.sources.values()].map(r=>[r.id,r]));
      if(opts.length<2||opts.length>3||opts.some(o=>!safe(o.label,65)||!safeQ(o.query)||byID.get(o.evidence)?.level!=='inspected'))return fail('evidence_backed_options_required');
      if(new Set(opts.map(o=>queryTerms(o.query))).size!==opts.length||new Set(opts.map(o=>key(o.label))).size!==opts.length||
        new Set(opts.map(o=>receiptKey(byID.get(o.evidence)!))).size!==opts.length||opts.some(o=>s.queries.has(key(o.query))))return fail('distinct_new_searches_required');
      s.asked.add(axis);s.question={axis,options:opts.map(o=>({...o}))};s.askedAt=s.round;s.lastQuestionChanges=s.changes;commit();
      return {status:'ask',...meta(),question:x.prompt,options:opts.map((o,i)=>({choice:i+1,label:o.label,evidence:o.evidence})),freeAnswer:true,skip:true};
    }
    if(x.step==='answer'){
      const q=s.question;if(!q)return fail('no_pending_question');
      if([x.choice!==undefined,x.freeAnswer!==undefined,x.skip===true].filter(Boolean).length!==1)return fail('one_answer_mode_required');
      let next:string|undefined;
      if(x.choice!==undefined){if(!Number.isInteger(x.choice)||!q.options[x.choice-1])return fail('invalid_choice');next=q.options[x.choice-1]!.query;}
      if(x.newQuery!==undefined&&(!x.freeAnswer||!safeQ(x.newQuery)||s.queries.has(key(x.newQuery))))return fail('new_public_query_required');
      if(x.freeAnswer!==undefined){if(!safe(x.freeAnswer,120))return fail('use_short_nonprivate_answer_summary');if(!x.newQuery)return fail('provide_reformulated_public_query');next=x.newQuery;}
      if(!x.skip&&s.facts.size>=24&&!s.facts.has(q.axis+'|confirmed_now'))return fail('fact_capacity');
      const resolution=x.skip?'skipped':x.choice?'chosen':'free';
      if(!x.skip)s.facts.set(q.axis+'|confirmed_now',{basis:'confirmed_now',key:q.axis,note:x.choice?q.options[x.choice-1]!.label:x.freeAnswer!});
      s.history.push({axis:q.axis,resolution,...(next?{nextQuery:next}:{})});s.next=next; s.question=undefined;commit();
      return {status:'answered',...meta(),resolution,...(next?{nextPublicQuery:next}:{continueWithoutQuestion:true}),networkRequestsByThisTool:0};
    }
    return fail('unknown_step');
  }
}
