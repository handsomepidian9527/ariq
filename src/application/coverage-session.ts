// Optional short-lived receipts scoped to this stdio process. No cross-user or
// cross-project storage, reading/writing of files, network or draft retention.
import { randomUUID } from 'node:crypto';
import { auditCoverage, type CoverageCall, type Observation } from '../domain/coverage.ts';
type Request=Omit<CoverageCall,'observations'>&{observations?:Observation[];inventoryId?:string;retain?:boolean};
export class CoverageSession {
  private cache=new Map<string,{observations:Observation[];expires:number}>();
  constructor(private readonly now=()=>Date.now()){}
  call(c:Request){
    const now=this.now();for(const [k,v] of this.cache)if(v.expires<=now)this.cache.delete(k);
    const no=(code:string)=>({status:'rejected',code,verified:false} as const);
    if(!c.activated)return no('not_activated');
    if(c.inventoryId && (c.observations!==undefined||c.retain))return no('mixed_inventory_sources');
    const prev=c.inventoryId?this.cache.get(c.inventoryId):undefined;
    if(c.inventoryId&&!prev)return no('unknown_or_expired_inventory');
    const obs=c.observations??prev?.observations;if(!obs)return no('no_inventory');
    if(c.retain && c.answer!==undefined)return no('retain_only_before_draft');
    const out=auditCoverage({...c,observations:obs});
    if(out.status==='audit'&&prev)return {...out,inventoryBinding:'frozen_handle' as const};
    if(out.status!=='inventory'||!c.retain)return out;
    if(this.cache.size>=32)this.cache.delete(this.cache.keys().next().value!);
    const id=randomUUID();this.cache.set(id,{observations:obs.map(o=>({...o})),expires:now+600_000});
    return {...out,inventoryId:id,expiresInSeconds:600};
  }
}
