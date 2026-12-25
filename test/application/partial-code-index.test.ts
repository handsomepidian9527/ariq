import { describe, expect, it } from 'vitest';
import { searchCode } from '../../src/application/search-code.ts';
import { GitHubRestSource } from '../../src/infrastructure/github/github-rest-source.ts';
import { DEPTH_PRESETS } from '../../src/domain/depth.ts';
import { BudgetTracker } from '../../src/domain/budget.ts';

describe('timed-out default-branch code search',()=>{
  for (const hit of [false,true]) it('preserves incomplete evidence, hit='+hit,async()=>{
    let requests=0;
    const source=new GitHubRestSource({version:'fixture',token:'unit-test-only',fetch:async url=>{
      requests++;if(new URL(String(url)).pathname==='/repos/example/test')return Response.json({private:false,visibility:'public'});
      return Response.json({incomplete_results:true,items:hit?[{path:'src/main.ts',html_url:'https://github.com/example/test/blob/main/src/main.ts',repository:{full_name:'example/test',private:false}}]:[],total_count:hit?1:0});
    }});
    const budget=new BudgetTracker('standard',{...DEPTH_PRESETS.standard}),sha='a'.repeat(40);
    const v=await searchCode({source,budget},{repo:'example/test',query:'timer',ref:sha});
    expect(v.status).toBe('partial');expect(v.matches).toHaveLength(hit?1:0);
    expect(v.evidenceScope).toBe('default_branch_index');expect(v.pinnedCommitSha).toBeNull();expect(v.verificationRef).toBe(sha);
    expect(v.gaps.join(' ')).toContain('incomplete');expect(requests).toBe(3); // the search, with a visibility lookup before and after
  });
});
