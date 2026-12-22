import {it,expect} from 'vitest';
import {rankDiscovery,type Stream} from '../../src/domain/discovery.ts';
const s=(lane:string,ids:string[]):Stream=>({lane,hits:ids.map(id=>({id}))});
it('counts distinct query directions, not repeated rows, IDs or query clones',()=>{
 const ranked=rankDiscovery({streams:[s('x',['A','a','B']),s('X',['a']),s('y',['b'])],mode:'rrf',limit:3});
 expect(ranked.map(x=>x.id)).toEqual(['b','a']);expect(ranked[0]!.rrf).toBeCloseTo(1/62+1/61);
});
it.each(['rrf','mmr','xquad'] as const)('retains top, unique stable IDs and low-ranking candidates without stars: %s',mode=>{
 const streams=[s('q1',['one','two','three','four']),s('q2',['one','alternate','four'])];
 const result=rankDiscovery({streams,mode,limit:20});
 expect(result[0]!.id).toBe('one');expect(new Set(result.map(x=>x.id)).size).toBe(5);
 expect(rankDiscovery({streams,mode,limit:0})).toEqual([]);
});
it('MMR chooses a different capability rather than a near-identical summary',()=>{
 const streams=[{lane:'all',hits:[
 {id:'first',description:'scale measure time'},{id:'near',description:'scale measure time'},
 {id:'alternate',description:'design artifacts'}]}];
 expect(rankDiscovery({streams,mode:'mmr',limit:2}).map(d=>d.id)).toEqual(['first','alternate']);
});
