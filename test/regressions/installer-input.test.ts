import { it,expect } from 'vitest';
import { mkdtempSync,readdirSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
const install=resolve('scripts/install.mjs');
it.each([['--dryrun'],['--no-install'],['--target'],['--target','--dry-run'],['--scope','--dry-run'],['--host','--dry-run']])('fails closed without any writes on malformed CLI input %j',(...bad)=>{
 const d=mkdtempSync(join(tmpdir(),'ariq-args-'));
 try{ const out=spawnSync(process.execPath,[install,'--host','codex','--target',d,...bad],{cwd:d,encoding:'utf8'});
   expect(out.status).toBe(1);expect(out.stderr).toMatch(/No changes made/);expect(readdirSync(d)).toEqual([]);
 }finally{rmSync(d,{recursive:true,force:true});}
});
