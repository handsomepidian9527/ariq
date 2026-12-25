// Scores recorded results against accepted answers. No network, no model, no judgement calls.
// Usage: node score.mjs <queries.json> <results.json> <answers.json> [--json]
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function mcnemar(wins, losses) { // exact two-sided
  const n = wins + losses; if (!n) return 1;
  let tail = 0, c = 1;
  for (let i = 0; i <= Math.min(wins, losses); i++) { tail += c; c = c * (n - i) / (i + 1); }
  return Math.min(1, 2 * tail / 2 ** n);
}
export function score(plan, db, answers, baseline = 'A') {
  const truth = new Map(answers.map(a => [a.task, new Set([a.repo, a.linkedAs])]));
  const arms = ['K', 'A', 'B', 'P', 'M', 'C', 'R'].filter(a => plan.every(p => db.tasks[p.task]?.[a]));
  const out = {};
  for (const arm of arms) {
    const hits = [], shown = []; let empty = 0, unusable = 0;
    for (const {task} of plan) {
      const want = truth.get(task); if (!want) throw new Error(`no answer for ${task}`);
      const queries = arm === 'C' ? [db.tasks[task].C.query] : db.tasks[task][arm];
      const seen = new Set();
      for (const q of queries) {
        const s = db.searches[q]; if (!s) throw new Error(`${task}/${arm}: "${q}" was never run`);
        if (s.status !== 'ok') unusable++; else if (!s.repos.length) empty++;
        for (const r of s.repos) seen.add(r.name);
      }
      if (arm === 'C') for (const l of db.tasks[task].C.lists) {
        const r = db.readmes[l]; if (!r) throw new Error(`${task}/C: README of ${l} was never read`);
        if (r.status !== 'ok') unusable++;
        for (const x of r.links) seen.add(x);
      }
      shown.push(seen.size); if ([...want].some(r => seen.has(r))) hits.push(task);
    }
    out[arm] = {hits, hitRate: hits.length / plan.length, meanShown: shown.reduce((a, b) => a + b, 0) / plan.length, empty, unusable};
  }
  for (const arm of arms) if (arm !== baseline && out[baseline]) {
    const a = new Set(out[baseline].hits), x = new Set(out[arm].hits);
    const wins = [...x].filter(t => !a.has(t)), losses = [...a].filter(t => !x.has(t));
    Object.assign(out[arm], {wins, losses, net: wins.length - losses.length, p: mcnemar(wins.length, losses.length)});
  }
  return out;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [q, r, a] = process.argv.slice(2, 5).map(f => JSON.parse(readFileSync(f, 'utf8')));
  const s = score(q, r, a);
  if (process.argv.includes('--json')) console.log(JSON.stringify(s, null, 1));
  else {
    console.log('arm  hits  shown/task  empty  unusable  wins  losses  net  p');
    for (const [k, v] of Object.entries(s)) console.log([k.padEnd(3), `${v.hits.length}/${q.length}`.padStart(6), v.meanShown.toFixed(1).padStart(10), String(v.empty).padStart(6), String(v.unusable).padStart(9), String(v.wins?.length ?? '-').padStart(5), String(v.losses?.length ?? '-').padStart(7), String(v.net ?? '-').padStart(4), v.p === undefined ? '-' : v.p.toFixed(3)].join('  '));
  }
}
