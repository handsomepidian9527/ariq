import { describe, it, expect } from 'vitest';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { resolveBudgetLimits } from '../../src/domain/depth.ts';
import { classifyLicense } from '../../src/domain/health.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { resolveOptionalToken } from '../../src/infrastructure/github/token.ts';
import { listTree } from '../../src/application/list-tree.ts';
import { searchCode } from '../../src/application/search-code.ts';
import { inspectRepo } from '../../src/application/inspect-repo.ts';
const pin='d'.repeat(40), repo='demo/offline';
const meta={full_name:repo,html_url:'https://github.com/'+repo,created_at:'2025-01-01',pushed_at:'2025-01-01',license:{spdx_id:'MIT'},archived:false,stargazers_count:0,private:false,visibility:'public'};
function fixture(fn:(url:URL)=>Response,max=40,auth=false) {
  const requests:string[]=[];
  const deps={source:new GitHubRestSource({token:auth?'test-only':null,version:'fixture',fetch:async input=>{
    const url=new URL(String(input));requests.push(url.pathname);return fn(url);
  }}),budget:new BudgetTracker('standard',resolveBudgetLimits('standard',{maxRequests:max}))};
  return {deps,requests};
}
describe('discovery is not verification',()=>{
  it.each([0,1])('never pins indexed positive or negative evidence (n=%i)',async(n)=>{
    const items=Array.from({length:n},()=>({path:'new.ts',html_url:'https://github.com/demo/offline/blob/main/new.ts',repository:{full_name:repo,private:false}}));
    const {deps}=fixture(url=>Response.json(url.pathname==='/repos/'+repo?meta:{items,total_count:items.length}),40,true);
    const res=await searchCode(deps,{repo,ref:pin,query:'format'});
    expect(res.pinnedCommitSha).toBeNull();expect(res.verificationRef).toBe(pin);expect(res.evidenceScope).toBe('default_branch_index');
  });
  it('reports matching count before UI cap and immutable, encoded links on incomplete path scans',async()=>{
    const {deps}=fixture(()=>Response.json({truncated:true,tree:Array.from({length:32},(_,i)=>({type:'blob',path:'doc/format #%'+i+'.ts'}))}));
    const res=await searchCode(deps,{repo,ref:pin,query:'format'});
    expect(res.evidenceScope).toBe('pinned_paths');expect(res.pinnedCommitSha).toBe(pin);expect(res.totalCount).toBe(32);
    expect(res.matches).toHaveLength(25);expect(res.matches[0]?.url).toContain('doc/format%20%23%25');expect(res.note).toMatch(/lower bound/);
  });
  it.each([404,409])('does not convert HTTP %s to verified tree absence',async(status)=>{
    const {deps}=fixture(()=>Response.json({}, {status})); expect((await listTree(deps,{repo,ref:pin})).status).toBe('failed');
  });
  it.each([[{tree:[],truncated:false},'empty'],[{tree:[],truncated:true},'failed'],[{},'failed']] as const)('only calls complete empty listings empty',async(body,status)=>{
    const {deps}=fixture(()=>Response.json(body)); expect((await listTree(deps,{repo,ref:pin})).status).toBe(status);
  });
  it.each([[{},404],[{workflow_runs:[{head_sha:'e'.repeat(40)}]},200],[{workflow_runs:[{}]},200],[{},200]] as const)('does not fabricate commit-scoped CI',async(body,status)=>{
    const {deps}=fixture(()=>Response.json(body,{status})); await expect(deps.source.ciRuns(repo,pin)).rejects.toThrow();
  });
  it('does not reject a verified empty workflow list',async()=>{
    const {deps}=fixture(()=>Response.json({workflow_runs:[]}));await expect(deps.source.ciRuns(repo,pin)).resolves.toEqual([]);
  });
  it('acquires a shared slot before every send across concurrent inspect tasks',async()=>{
    const {deps,requests}=fixture(url=>url.pathname.endsWith('/offline')?Response.json(meta):Response.json([]),2);
    const res=await inspectRepo(deps,{repo,ref:pin,includeCi:true});
    expect(requests).toHaveLength(2);expect(res.budget.used.requestsMade).toBe(2);expect(res.gaps.join(' ')).toMatch(/budget/i);
  });
  it('keeps live metadata but emits no moving-branch evidence if an immutable commit cannot be resolved',async()=>{
    const {deps,requests}=fixture(url=>url.pathname.endsWith('/offline')?Response.json({...meta,license:null}):
      url.pathname.includes('/commits/main')?Response.json({},{status:404}):Response.json([]));
    const r=await inspectRepo(deps,{repo,ref:'main',readmeMode:'full',includeCi:true});
    expect(r.candidate?.name).toBe(repo);expect(r.licenseMetadataScope).toBe('live_repository');expect(r.pinnedCommitSha).toBeNull();
    expect(r.licenseExcerpt).toBeNull();expect(r.readme).toBeNull();expect(r.topLevelTreeStatus).toBe('failed');
    expect(r.ciRuns.status).toBe('failed');expect(requests.some(x=>/\/git\/trees\/|\/contents\/|\/readme$|\/actions\/runs/.test(x))).toBe(false);
  });
  it('explicit anonymous mode suppresses env, disk, and gh credentials',async()=>{
    const token=await resolveOptionalToken({ARIQ_ANONYMOUS:'1',GITHUB_TOKEN:'demo-token',ARIQ_GITHUB_TOKEN:'must-not-use'},async()=>{throw Error('unexpected');});
    expect(token).toBeNull();
  });
  it.each(['SSPL-1.0','Elastic-2.0'])('distinguishes %s from reusable open-source licenses',spdx=>{
    expect(classifyLicense(spdx).warning).toMatch(/source-available.*not an OSI-approved/i);expect(classifyLicense('GPL-3.0-only').kind).toBe('copyleft');
  });
});
