// Guard operations relative to a user-selected anchor; no OS-level ancestor traversal.
// This is a cooperative installer, not a sandbox against concurrent local attackers.
import * as fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
export const hash = x => createHash('sha256').update(x).digest('hex');
export const stat = p => {try {return fs.lstatSync(p);} catch(e) {if(e.code==='ENOENT')return null;throw e;}};
export function inside(anchor,p,leaf='file') {
  const rel=path.relative(anchor,p);
  if(!rel || rel==='..' || rel.startsWith('..'+path.sep)||path.isAbsolute(rel)) throw Error('Outside selected scope');
  let q=anchor;
  if(!stat(q)?.isDirectory()) throw Error('Scope anchor must be an existing real directory');
  const parts=rel.split(path.sep);
  for(let i=0;i<parts.length;i++) {
    q=path.join(q,parts[i]);const s=stat(q);if(!s)continue;
    if(i===parts.length-1 && leaf==='file'){
      if(!s.isFile() || s.nlink!==1) throw Error('Refusing non-regular or linked file: '+rel);
    }else if(!s.isDirectory())throw Error('Refusing symbolic link or non-directory inside installation anchor: '+rel);
  }
}
export function snapshot(anchor,p) {
  inside(anchor,p);
  const s=stat(p);
  if(!s)return null;
  if(s.size>8*1024*1024)throw Error('File exceeds scope-manager size limit');
  return {bytes:fs.readFileSync(p),mode:s.mode&0o777};
}
const equal=(a,b)=>a===null||b===null?a===b:(process.platform==='win32'?((a.mode&0o200)===(b.mode&0o200)):a.mode===b.mode)&&a.bytes.equals(b.bytes);
export function tree(root) {
  const files=new Map();
  function visit(dir) {
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,e.name);
      if(e.isDirectory())visit(p);
      else if(e.isFile())files.set(path.relative(root,p).split(path.sep).join('/'),p);
      else throw Error('Non-regular item inside skill; no changes');
    }
  }
  if(stat(root)){if(!stat(root).isDirectory())throw Error('Skill path is not a real directory');visit(root);}
  return files;
}
// Every write compares the current preimage, then swaps a sibling temp file.
// Reverse mutations on handled failures only if their own postimage still matches.
export class Transaction {
  constructor(anchor){this.anchor=anchor;this.ops=[];this.dirs=[];}
  plan(p,after,before=snapshot(this.anchor,p)){this.ops.push({p,before,after});}
  put(p,expected,value) {
    const current=snapshot(this.anchor,p);
    if(!equal(current,expected))throw Error('Concurrent modification detected; not overwriting '+path.relative(this.anchor,p));
    if(equal(current,value))return;
    const st=stat(p);
    if(st && (!(st.mode&0o200) || (typeof process.getuid==='function' && st.uid!==process.getuid())))
      throw Error('Not replacing a read-only file or file owned by another user');
    if(value===null){fs.unlinkSync(p);return;}
    const missing=[];
    for(let d=path.dirname(p);d!==this.anchor&&!stat(d);d=path.dirname(d))missing.unshift(d);
    for(const d of missing){inside(this.anchor,d,'dir');fs.mkdirSync(d,{mode:0o700});this.dirs.push(d);}
    const tmp=path.join(path.dirname(p),'.ariq-txn-'+randomUUID());
    try {
      fs.writeFileSync(tmp,value.bytes,{mode:0o600,flag:'wx'});
      fs.chmodSync(tmp,value.mode);
      if(!equal(snapshot(this.anchor,p),expected))throw Error('Preimage changed; preserved.');
      fs.renameSync(tmp,p);
    }finally{if(stat(tmp))fs.unlinkSync(tmp);}
  }
  async commit(validate) {
    const applied=[];
    try{
      for(const o of this.ops){this.put(o.p,o.before,o.after);applied.push(o);}
      return await validate();
    }catch(e){
      let blocked=false;
      for(const o of applied.reverse()){try{this.put(o.p,o.after,o.before);}catch{blocked=true;}}
      for(const d of this.dirs.reverse()){try{fs.rmdirSync(d);}catch{/* not empty/owned */}}
      throw Error(e.message+'; '+(blocked?'rollback incomplete: conflicting edits were preserved':'transaction rolled back'));
    }
  }
}
