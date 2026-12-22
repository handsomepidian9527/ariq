// Pure audit of a caller-provided observation inventory. No HTTP, credentials, files or persistence.
// A referenced URL is NOT proof that its neighbouring text is correct or supported.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { validateSearchQuery } from './privacy.ts';
import { detectPromptInjectionSignals, redactSecretsPreservingLines } from './untrusted.ts';

export type Role = 'capability'|'competitor'|'license'|'limitation'|'alternative';
export type Observation = {
  id:string; sourceUrl:string; role:Role; level:'lead'|'inspected'; priority:'material'|'context';
};
export type Disposition = {id:string;status:'cited'|'dismissed'|'unresolved';reason?:string};
export type CoverageCall = {
  activated:boolean; observations:Observation[]; dispositions?:Disposition[];
  answer?:string; expectedInventory?:string;
};

export function publicUrl(value:string):string|null {
  if(value.length>1024 || /[\s\\\u0000-\u001F\u007F]/.test(value))return null;
  try{
    const u=new URL(value),host=u.hostname.toLowerCase();
    if(u.protocol!=='https:'||u.username||u.password||u.port||isIP(host)||host.includes(':')||
       !host.includes('.')||host.endsWith('.')||/\.(?:local|localhost|internal|test|invalid|lan|home|corp|onion)$/.test(host)||
       !/^[a-z0-9.-]+$/.test(host) || /(?:^|&)\s*(?:.*token|.*secret|.*key|password|auth|signature|credential)=/i.test(u.search.slice(1)) ||
       redactSecretsPreservingLines(decodeURIComponent(u.href)).redacted)return null;
    return u.href;
  }catch{return null;}
}
function citedUrls(answer:string):Set<string>{
  // Parsed complete URL tokens, not substring membership (repo vs repo-malicious).
  const urls=new Set<string>();
  for(const m of answer.matchAll(/https:\/\/[^\s<>"'`\]\[\u3000-\u303f\uff01-\uff65]+/gu)){
    let raw=m[0].replace(/[.,!;:?]+$/g,'');
    while(raw.endsWith(')')&&(raw.match(/\)/g)?.length??0)>(raw.match(/\(/g)?.length??0))raw=raw.slice(0,-1);
    const u=publicUrl(raw);if(u)urls.add(u);
  }
  return urls;
}
const fail=(code:string)=>({status:'rejected' as const,code,verified:false as const});
export function auditCoverage(c:CoverageCall){
  if(c.activated!==true)return fail('not_activated');
  if(c.observations.length===0||c.observations.length>64||(c.answer?.length??0)>32768||(c.dispositions?.length??0)>64)return fail('bounds');
  const rows=new Map<string,Observation>(),links=new Set<string>();
  for(const o of c.observations){
    const url=publicUrl(o.sourceUrl);
    if(!/^[A-Za-z0-9_-]{1,32}$/.test(o.id)||rows.has(o.id)||!url)return fail('invalid_observation');
    rows.set(o.id,{id:o.id,sourceUrl:url,role:o.role,level:o.level,priority:o.priority});
    links.add(url);
  }
  const ordered=[...rows.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const inventory=createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  if(c.expectedInventory && c.expectedInventory!==inventory)return fail('inventory_changed');
  const notes=new Map<string,Disposition>();
  for(const n of c.dispositions??[]){
    if(!rows.has(n.id)||notes.has(n.id))return fail('invalid_disposition');
    if(n.status!=='cited'&&(!n.reason?.trim()||n.reason.length>200||!validateSearchQuery(n.reason).allowed||detectPromptInjectionSignals(n.reason).length))return fail('reason_required');
    notes.set(n.id,n);
  }
  if(c.answer===undefined){
    if(notes.size)return fail('draft_missing');
    return {status:'inventory' as const,inventory,material:ordered.filter(o=>o.priority==='material').map(o=>o.id),sourceCount:links.size,verified:false};
  }
  // The same URL can be relevant to several distinct claims. One reference must
  // not certify that all these claims were represented (even with a pinned URL).
  const multiplicity=new Map<string,number>();
  for(const o of ordered)multiplicity.set(o.sourceUrl,1+(multiplicity.get(o.sourceUrl)??0));
  const sharedSourceReview:string[]=[];
  const cited=citedUrls(c.answer),missing:string[]=[],unverified:string[]=[],referenced:string[]=[],excluded:string[]=[],unresolved:string[]=[],conflicts:string[]=[];
  for(const o of ordered){
    const d=notes.get(o.id);
    if(d?.status==='dismissed'){excluded.push(o.id);continue;}
    if(d?.status==='unresolved'){unresolved.push(o.id);continue;}
    if(cited.has(o.sourceUrl)){
      if((multiplicity.get(o.sourceUrl)??1)>1 && d?.status!=='cited'){
        if(o.priority==='material')sharedSourceReview.push(o.id);
        continue;
      }
      referenced.push(o.id);
      if(o.level==='lead'&&o.priority==='material')unverified.push(o.id);
    } else {
      if(d?.status==='cited')conflicts.push(o.id);
      if(o.priority==='material')missing.push(o.id);
    }
  }
  return {status:'audit' as const, inventory, inventoryBinding:c.expectedInventory?'matched_digest' as const:'ad_hoc' as const, referenced, missingMaterial:missing, referencedLeads:unverified,
    sharedSourceReview, excluded, unresolved, citationConflicts:conflicts, verified:false, semanticSupport:'not_evaluated' as const,
    caveat:'Only caller-supplied observations were checked; referenced URLs do not verify claims or completeness. Review material exclusions, unresolved items and unverified leads.'};
}
