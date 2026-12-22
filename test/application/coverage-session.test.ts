import {expect,it} from 'vitest';
import {CoverageSession} from '../../src/application/coverage-session.ts';
const o={id:'a',sourceUrl:'https://www.example.org/a',role:'capability',level:'inspected',priority:'material'} as const;
it('freezes before drafting, fetches nothing, isolates processes and expires without resurrection',()=>{
 let now=1;const s=new CoverageSession(()=>now),other=new CoverageSession(()=>now);
 const f=s.call({activated:true,observations:[o],retain:true});if(!('inventoryId'in f))throw Error('did not retain');
 expect(s.call({activated:true,inventoryId:f.inventoryId,answer:o.sourceUrl})).toMatchObject({referenced:['a']});
 expect(other.call({activated:true,inventoryId:f.inventoryId,answer:''})).toMatchObject({code:'unknown_or_expired_inventory'});
 expect(s.call({activated:true,inventoryId:f.inventoryId,observations:[o]})).toMatchObject({code:'mixed_inventory_sources'});
 now+=600_000;expect(s.call({activated:true,inventoryId:f.inventoryId,answer:''})).toMatchObject({code:'unknown_or_expired_inventory'});
});
it('retains no draft and enforces maximum 32 ephemeral inventories',()=>{
 const s=new CoverageSession(()=>0);
 expect(s.call({activated:true,retain:true,answer:'draft',observations:[o]})).toMatchObject({code:'retain_only_before_draft'});
 const a=s.call({activated:true,retain:true,observations:[o]});if(!('inventoryId'in a))throw Error();
 for(let i=0;i<32;i++)s.call({activated:true,retain:true,observations:[o]});
 expect(s.call({activated:true,inventoryId:a.inventoryId,answer:''})).toMatchObject({code:'unknown_or_expired_inventory'});
});
