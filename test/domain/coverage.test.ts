import {it,expect} from 'vitest';
import {auditCoverage,type Observation} from '../../src/domain/coverage.ts';
const o:Observation={id:'x',sourceUrl:'https://official.example.org/tools/one',role:'competitor',level:'lead',priority:'material'};
const a=(answer?:string,fields={})=>auditCoverage({activated:true,observations:[o],answer,...fields});
it('does not infer verification from citation coverage',()=>{
 expect(a('Source: <'+o.sourceUrl+'>')).toMatchObject({verified:false,referenced:['x'],referencedLeads:['x'],semanticSupport:'not_evaluated'});
 expect(a('The competitor does not exist.')).toMatchObject({referenced:[],missingMaterial:['x']});
});
it('requires exact URL token not prefix or suggested citation',()=>{
 expect(a(o.sourceUrl+'-two',{dispositions:[{id:'x',status:'cited'}]})).toMatchObject({citationConflicts:['x'],missingMaterial:['x']});
 expect(a('[Source]('+o.sourceUrl+').')).toMatchObject({referenced:['x']});
});
it('freezes canonical inventory across reordering, rejects duplicate IDs and transfer to a changed inventory',()=>{
 const frozen=a();if(!('inventory'in frozen))throw Error();
 expect(a('x',{expectedInventory:frozen.inventory})).toMatchObject({status:'audit'});
 expect(a('x',{expectedInventory:'f'.repeat(64)})).toMatchObject({code:'inventory_changed'});
 expect(a('x',{observations:[o,o]})).toMatchObject({code:'invalid_observation'});
});
it('requires scoped explanations, distinguishes unresolved, dismissal and absent material',()=>{
 expect(a('',{dispositions:[{id:'x',status:'unresolved'}]})).toMatchObject({code:'reason_required'});
 expect(a('',{dispositions:[{id:'x',status:'unresolved',reason:'no primary confirmation'}]})).toMatchObject({unresolved:['x'],excluded:[]});
 expect(a('',{dispositions:[{id:'x',status:'dismissed',reason:'requires paid hosting'}]})).toMatchObject({excluded:['x'],referenced:[]});
 expect(a('',{observations:[{...o,priority:'context'}]})).toMatchObject({missingMaterial:[]});
});
it('never reflects author draft; restricts private, signed, credential-bearing or malformed receipt URLs',()=>{
 for(const url of ['http://foo.example.org','file:///tmp/a','https://127.1','https://internal.local','https://auth:pw@foo.example.org','https://foo.example.org/x?token=secret','https://x.example.org/%Z','https://[::1]']){
 expect(a('private draft',{observations:[{...o,sourceUrl:url}]})).toMatchObject({code:'invalid_observation'});}
 expect(JSON.stringify(a('private draft'))).not.toContain('private draft');
});
it('does not automatically mark several distinct material claims at one source as covered',()=>{
 const r=a(o.sourceUrl,{observations:[o,{...o,id:'y',role:'license'}]});
 expect(r).toMatchObject({referenced:[],sharedSourceReview:['x','y'],semanticSupport:'not_evaluated'});
});
