import {describe,it,expect} from 'vitest';
import {checkDecision,type Check} from '../../src/domain/decision.ts';
const standard:Check={activated:true,candidates:[{id:'cedar',version:'1'}],criteria:[{id:'reuse',kind:'license',basis:'required_now'}],receipts:[
 {id:'r1',candidate:'cedar',criterion:'reuse',sourceUrl:'https://example.org/license',locator:'Section 2',fact:'Redistribution is granted.',role:'license',version:'1',state:'inspected',direction:'supports'}]};
const make=()=>structuredClone(standard);
const checked=(c:Check)=>{const v=checkDecision(c);if(v.status!=='checked')throw new Error(v.code);return v;};
describe('decision table (caller classifications, not semantic verification)',()=>{
 it('reports a scoped and inspected licence grant without claiming it is verified',()=>{const v=checked(make());expect(v.observed.supported).toEqual(['cedar']);expect(v.verified).toBe(false);expect(v.semanticSupport).toBe('not_evaluated');});
 it.each([['lead','lead'],['metadata','wrong_source_role'],['implementation','wrong_source_role'],['other','other_or_unknown_version'],['unversioned','other_or_unknown_version']])('does not promote %s to support',(kind,reason)=>{const c=make(),r=c.receipts[0]!;if(kind==='lead')r.state='lead';else if(kind==='other')r.version='2';else if(kind==='unversioned')delete r.version;else r.role=kind as 'metadata';const v=checked(c);expect(v.excluded).toEqual([{id:'r1',reason}]);expect(v.observed.pending).toEqual(['cedar']);expect(v.nextEvidence?.criterion).toBe('reuse');});
 it('does not count repeated affirmations against a single contrary receipt',()=>{const c=make(),r=c.receipts[0]!;c.receipts.push({...r,id:'dup'},{...r,id:'r2',locator:'Section 3',fact:'Distribution is restricted.',direction:'blocks'});const v=checked(c);expect(v.matrix[0]!.state).toBe('conflicting');expect(v.observed.pending).toEqual(['cedar']);expect(v.excluded).toContainEqual({id:'dup',reason:'duplicate'});});
 it('keeps conditional limits visible even with support',()=>{const c=make();c.receipts.push({...c.receipts[0]!,id:'r2',fact:'Use depends on jurisdiction.',direction:'conditional'});expect(checked(c).matrix[0]!.state).toBe('unresolved');});
 it('does not equate mentioned URL with actual source-backed row',()=>{const c=make();c.receipts=[];expect(checked(c).observed.pending).toEqual(['cedar']);});
 it('a blocked hard gate does not hide a contradictory row on another',()=>{const c=make(),r=c.receipts[0]!;c.criteria.push({id:'dist',basis:'required_now',kind:'license'});c.receipts.push({...r,id:'r2',direction:'blocks'},{...r,id:'r3',criterion:'dist',direction:'blocks'});const v=checked(c);expect(v.observed.blocked).toEqual(['cedar']);expect(v.matrix[0]!.state).toBe('conflicting');});
 it('rejects unactivated and malformed inputs',()=>{const c=make();c.activated=false;expect(checkDecision(c).status).toBe('rejected');c.activated=true;c.receipts[0]!.candidate='ghost';expect(checkDecision(c).status).toBe('rejected');});
 it.each(['http://example.org','https://localhost/private','https://some.example/abc?access_token=test','https://127.0.0.1/a'])('rejects private/credential-like/non-HTTPS URI %s',(url)=>{const c=make();c.receipts[0]!.sourceUrl=url;expect(checkDecision(c).status).toBe('rejected');});
 it('rejects local paths in submitted paraphrases, without echo',()=>{const c=make();c.receipts[0]!.fact='see /home/person/confidential';expect(checkDecision(c)).toEqual({status:'rejected',code:'invalid_receipt',verified:false});});
 it('separates alternatives and criteria sharing a source',()=>{const c=make();c.candidates.push({id:'other',version:'1'});c.criteria.push({id:'native',basis:'required_now',kind:'capability'});expect(checked(c).matrix.map(x=>x.state)).toEqual(['reported_support','unresolved','unresolved','unresolved']);});
});
function prefs():Check{
 const c=make();c.candidates.push({id:'elm',version:'1'});c.criteria.push({id:'binding',basis:'open_preference',kind:'capability'});const r=c.receipts[0]!;
 c.receipts.push({...r,id:'r2',candidate:'elm'},{...r,id:'r3',criterion:'binding',role:'implementation'},{...r,id:'r4',criterion:'binding',candidate:'elm',role:'implementation',direction:'blocks'});return c;
}
describe('conditional clarification',()=>{
 it('offers exactly one skippable decision-changing branch',()=>{const v=checked(prefs());expect(v.question).toEqual({criterion:'binding',ifRequired:['cedar'],ifNotRequired:['cedar','elm'],skippable:true});});
 it('honors an explicit skip',()=>{const c=prefs();c.skipQuestion=true;const v=checked(c);expect(v.question).toBeNull();expect(v.observed.supported).toHaveLength(2);});
 it('does not turn missing evidence into a question',()=>{const c=prefs();c.receipts.pop();expect(checked(c).question).toBeNull();});
 it('does not ask about an option already blocked',()=>{const c=prefs();c.receipts[1]!.direction='blocks';expect(checked(c).question).toBeNull();});
 it('does not ask when answer cannot change shortlist',()=>{const c=prefs();c.receipts.at(-1)!.direction='supports';expect(checked(c).question).toBeNull();});
 it('history never filters or triggers a question',()=>{const c=prefs();c.criteria.at(-1)!.basis='historical';const v=checked(c);expect(v.observed.supported).toHaveLength(2);expect(v.ignoredHistory).toEqual(['binding']);expect(v.question).toBeNull();});
 it('an explicit current hard requirement can exclude an option',()=>{const c=prefs();c.criteria.at(-1)!.basis='required_now';expect(checked(c).observed.blocked).toEqual(['elm']);});
 it('does not hide lack of required gates',()=>{const c=make();c.criteria[0]!.basis='historical';const v=checked(c);expect(v.requiredCount).toBe(0);expect(v.observed.supported).toEqual([]);expect(v.observed.unassessed).toEqual(['cedar']);expect(v.question).toBeNull();});
});

it('does not generalize a versioned fact to an unspecified release',()=>{const c=make();delete c.candidates[0]!.version;const v=checked(c);expect(v.observed.supported).toEqual([]);expect(v.excluded[0]?.reason).toBe('unspecified_target_for_versioned_receipt');});
it('may clarify an open preference with no hard gates without claiming adoption facts',()=>{const c=prefs();c.criteria[0]!.basis='historical';const v=checked(c);expect(v.question?.criterion).toBe('binding');expect(v.observed.unassessed).toEqual(['cedar','elm']);});
