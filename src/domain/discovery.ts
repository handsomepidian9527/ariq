// Original TypeScript implementation of published retrieval algorithms; no new dependency.
// These are candidates from public metadata, never verified source/license findings.
export interface DiscoveryHit { id: string; title?: string; description?: string; topics?: string[]; url?: string }
export interface Stream { lane: string; query?: string; hits: DiscoveryHit[] }
export type Mode = 'rrf'|'mmr'|'xquad';
export interface RankInput { streams: Stream[]; mode:Mode; limit:number; preferences?:string[] }
export interface RankedHit extends DiscoveryHit { lanes:string[]; ranks:Record<string,number>; rrf:number }
const norm=(s:string)=>s.trim().toLowerCase().normalize('NFKC');
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;

/** One reciprocal vote per distinct query and candidate; lane tags are provenance, not votes. */
export function rankDiscovery(input:RankInput):RankedHit[] {
  const docs=new Map<string,RankedHit>(); const seenQueries=new Set<string>();
  for(const stream of input.streams){
    const query=norm(stream.query??stream.lane); if(!query||seenQueries.has(query))continue;
    seenQueries.add(query); const seen=new Set<string>(); let rank=0;
    for(const h of stream.hits){
      const id=norm(h.id); if(!id||seen.has(id))continue;
      seen.add(id);rank++;
      const d=docs.get(id)??{...h,id,lanes:[],ranks:Object.create(null) as Record<string,number>,rrf:0};
      d.ranks[query]=rank;if(!d.lanes.includes(stream.lane))d.lanes.push(stream.lane);
      d.rrf+=1/(60+rank);docs.set(id,d);
    }
  }
  const pool=[...docs.values()].sort((a,b)=>b.rrf-a.rrf||cmp(a.id,b.id));
  const k=Math.max(0,Math.min(pool.length,Math.floor(input.limit)));
  if(!k||input.mode==='rrf')return pool.slice(0,k);
  // Keep the strongest consensus lead. A single high-ranked minority result is
  // still eligible; restrict reranking tails (lane incidence is not relevance).
  const top=pool[0]!.rrf;
  const preferred=new Set((input.preferences??[]).map(norm));
  const laneNames=[...new Set(pool.flatMap(d=>d.lanes))];
  const weight=(l:string)=>preferred.has(norm(l))?2:1;
  const totalWeight=laneNames.reduce((a,l)=>a+weight(l),0)||1;
  const tokens=(d:RankedHit)=>new Set((d.description+' '+(d.topics??[]).join(' ')+' '+(d.title??'')).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(x=>x!=='undefined')??[]);
  const vocab=new Map(pool.map(d=>[d.id,tokens(d)]));
  const similarity=(a:RankedHit,b:RankedHit)=>{
    const x=vocab.get(a.id)!,y=vocab.get(b.id)!;let n=0;for(const t of x)if(y.has(t))n++;
    return n/(x.size+y.size-n||1);
  };
  const mass=(d:RankedHit,l:string)=>laneProbability.get(d.id)?.get(l)??0;
  const laneProbability=new Map<string,Map<string,number>>();
  for(const d of pool){
    const m=new Map<string,number>();
    for(const st of input.streams){
      const q=norm(st.query??st.lane),r=d.ranks[q];
      if(r!=null && d.lanes.includes(st.lane))m.set(st.lane,Math.max(m.get(st.lane)??0,1/Math.sqrt(r)));
    }
    laneProbability.set(d.id,m);
  }
  const selected:RankedHit[]=[pool.shift()!];
  while(selected.length<k){
    const score=(d:RankedHit)=>{
      const rel=d.rrf/top;
      if(input.mode==='mmr')return .65*rel-.35*Math.max(...selected.map(x=>similarity(d,x)));
      let gain=0;
      for(const l of laneNames)gain+=(weight(l)/totalWeight)*mass(d,l)*selected.reduce((r,x)=>r*(1-mass(x,l)),1);
      return .55*rel+.45*gain;
    };
    let best=0,bestScore=-Infinity;
    for(const [i,d] of pool.entries()){
      if(d.rrf/top<.40 && Math.min(...Object.values(d.ranks))>3)continue;
      const sc=score(d);if(sc>bestScore){bestScore=sc;best=i;}
    }
    selected.push(pool.splice(best,1)[0]!);
  }
  return selected;
}
