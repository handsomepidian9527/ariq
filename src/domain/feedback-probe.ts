// An original bounded local feedback heuristic. Not an RM3 implementation.
// No embeddings or external synonym lookup. Only metadata already returned
// from the current explicit search can affect one remaining search slot.
import type { Stream } from './discovery.ts';
import { validateSearchQuery } from './privacy.ts';

const common=new Set('with from tool tools open source opensource awesome github examples example project projects library libraries framework frameworks workflow workflows automation app application typescript javascript python rust java cpp golang go csharp c kotlin swift html css linux windows macos web cli sdk api'.split(' '));
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
export interface FeedbackProbe {query:string;term:string;sources:string[]}
export function feedbackProbe(base:string,streams:Stream[],previous:Iterable<string>):FeedbackProbe|null{
  // Never strip restrictions, negations, quoted literals, private text, or search operators.
  if(!validateSearchQuery(base).allowed||!/^\p{L}[\p{L}\p{N} -]{1,130}$/u.test(base)||/(?:^|\s)(?:not|without|except|exclude|excluding|only|and|or|no|never|non-|non\s|-\S)/i.test(base))return null;
  const words=norm(base).split(' ').filter(Boolean);if(words.length>8)return null;
  const anchor=words.find(w=>!common.has(w)&&w.length>=3);if(!anchor)return null;
  // Qualifier vocabulary is not exhaustively enumerable. Never discard unrecognized
  // modifiers (e.g. offline, low-memory, two-word product names or a platform).
  // Without a short, plain two-term technical seed there is no safe tightening.
  if(words.length>2)return null;
  const blocked=new Set([...words,...words.join('-').split('-')]);
  const votes=new Map<string,Map<string,string>>();
  for(const s of streams)for(const d of s.hits.slice(0,5)){
    if(!/^[a-z0-9-]+\/[a-z0-9._-]+$/.test(d.id))continue;
    const owner=d.id.split('/')[0]!;
    for(const term of new Set(d.topics??[])){
      if(!/^[a-z][a-z0-9-]{2,38}$/.test(term)||blocked.has(term)||term.split('-').every(part=>blocked.has(part))||common.has(term))continue;
      const owners=votes.get(term)??new Map<string,string>();if(!owners.has(owner))owners.set(owner,d.id);votes.set(term,owners);
    }
  }
  const seen=new Set([...previous].map(norm));
  const choices=[...votes].filter(([,owners])=>owners.size>=2).sort((a,b)=>b[1].size-a[1].size||(a[0]<b[0]?-1:1));
  for(const [term,owners] of choices){
    // Keep both original terms unless the new term is visibly a morphological variant
    // of the last: e.g. subset / subsetting. Avoid shortening semantic constraints.
    const tail=words.at(-1)!;
    const variant=term.length>=4 && tail!==term && (tail===term+'s'||tail===term+'ing'||tail===term+term.slice(-1)+'ing'||tail===term+'ting'||tail===term+'ted');
    const query=(variant?anchor:words.join(' '))+' '+term;
    if(!seen.has(norm(query))&&validateSearchQuery(query).allowed)return {query,term,sources:[...owners.values()].sort().slice(0,3)};
  }
  return null;
}
