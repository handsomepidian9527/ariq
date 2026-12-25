import { describe, it, expect } from 'vitest';
import { DiscoverySessions } from '../../src/application/discovery-session.ts';
import { searchRepos } from '../../src/application/search-repos.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';

function arrange() {
  const requests:string[]=[];
  const source=new GitHubRestSource({version:'fixture',fetch:async(url)=>{
    const q=new URL(String(url)).searchParams.get('q')!.replace(/ is:public$/,'');requests.push(q);
    const item={full_name:'sample/one',description:'A research lead',html_url:'https://github.com/sample/one',stargazers_count:1,private:false,visibility:'public',created_at:'2020-01-01',pushed_at:'2020-01-02',topics:['example']};
    return Response.json({incomplete_results:q.startsWith('partial'),items:q.endsWith('hits')?[item]:[]});
  }});
  return {source,requests};
}
describe('GitHub incomplete_results is not an exhaustive negative',()=>{
  it('records per-query status independently while preserving provisional hits and request count',async()=>{
    const {source,requests}=arrange(),budget=new BudgetTracker('standard',{...DEPTH_PRESETS.standard});
    const v=await searchRepos({source,budget},{queries:['partial-empty','partial-hits','clean-empty','clean-hits']});
    expect(v.queryOutcomes.map(x=>x.status)).toEqual(['partial','partial','empty','ok']);
    expect(v.queryOutcomes.map(x=>x.resultCount)).toEqual([0,1,0,1]);expect(v.candidates.map(x=>x.name)).toEqual(['sample/one']);
    expect(v.gaps.join(' ')).toContain('incomplete');expect(requests.length).toBe(v.budget.used.requestsMade);expect(requests).toHaveLength(4);
  });
  it('does not let partial negative observations discard the unattempted eligible follow-up',async()=>{
    const {source,requests}=arrange(),sessions=new DiscoverySessions(source);
    const v=await sessions.call({activated:true,step:'start',topic:'public inventory',directions:[
      {label:'first',query:'partial-empty',followUp:'clean-hits'},{label:'second',query:'clean-empty'}],maxQueries:3});
    expect(v.runId).toBeTruthy();expect(v.caveat).toContain('unknown');
    const done=await sessions.call({activated:true,step:'continue',runId:v.runId,skip:true});
    expect(done.status).toBe('stopped');expect(done.reason).toBe('source_incomplete');
    expect(done.rankedIds).toEqual(['sample/one']);expect(requests).toHaveLength(3);
    expect(done.probes?.map(x=>x.status)).toEqual(['partial','empty','ok']);
  });
  it('reports partial leads when halted by the existing budget; no implicit retry',async()=>{
    const {source,requests}=arrange();
    const r=await new DiscoverySessions(source).call({activated:true,step:'start',topic:'public leads',directions:[
      {label:'one',query:'partial-hits'},{label:'two',query:'clean-hits'}],maxQueries:1});
    expect(r.reason).toBe('budget_limit');expect(r.caveat).toContain('unknown');
    expect(r.rankedIds).toEqual(['sample/one']);expect(requests).toHaveLength(1);
  });
});
