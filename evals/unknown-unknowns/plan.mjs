// Turns "task|q1|q2|q3" text files into queries.json and adds the mechanical arms K and M.
// Usage: node plan.mjs <questions.json> <A.txt> <B.txt> <out.json>
import {readFileSync, writeFileSync} from 'node:fs';
const [questions, a, b, out] = process.argv.slice(2);
const read = f => Object.fromEntries(readFileSync(f, 'utf8').trim().split('\n').map(l => { const [t, ...q] = l.split('|'); if (q.length !== 3) throw new Error(`bad line: ${l}`); return [t, q]; }));
const STOP = new Set('a an and any are as at be by can could do does for from good how i in into is it like looking me my of on one or other recommend recommended software something that the there this to tool tools app application use used using what which with without you your'.split(' '));
const A = read(a), B = read(b);
const long = Object.entries(B).flatMap(([t, q]) => q.filter(x => x.trim().split(/\s+/).length > 3).map(x => `${t}: ${x}`));
if (long.length) throw new Error(`arm B allows 1-3 words per query:\n${long.join('\n')}`);
const rows = JSON.parse(readFileSync(questions, 'utf8')).map(({task, title}) => {
  const w = title.toLowerCase().replace(/[^a-z0-9+#.\s-]/g, ' ').split(/\s+/).map(x => x.replace(/^[.-]+|[.-]+$/g, '')).filter(x => x && !STOP.has(x));
  if (!A[task] || !B[task]) throw new Error(`missing queries for ${task}`);
  const K = [w.slice(0, 3), w.slice(1, 4), w.slice(0, 2)].map(x => x.join(' '));
  return {task, arms: {K, A: A[task], B: B[task], M: [A[task][0], A[task][1], B[task][0]]}};
});
writeFileSync(out, JSON.stringify(rows, null, 1) + '\n');
