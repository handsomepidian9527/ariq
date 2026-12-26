// Runs planned queries against the public GitHub API without a token and records what came back.
// Never reads the answers. Resumable: finished searches are kept in the results file.
// Usage: node run.mjs <queries.json> <results.json> [arms, e.g. A,B,M,K,P,C]
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
const [queries, out, armsArg = 'A,B,M,K,P,C'] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(queries, 'utf8')), arms = armsArg.split(',');
const db = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {searches: {}, readmes: {}, tasks: {}};
const save = () => writeFileSync(out, JSON.stringify(db, null, 1) + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let last = 0;
async function search(q) {
  if (db.searches[q]?.status === 'ok') return db.searches[q];
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, last + 6300 - Date.now())); last = Date.now(); // anonymous limit: 10 per minute
    let r, j;
    try { r = await fetch(`https://api.github.com/search/repositories?per_page=10&q=${encodeURIComponent(q)}`, {headers: {accept: 'application/vnd.github+json', 'user-agent': 'unknown-unknowns-eval'}}); j = await r.json(); }
    catch (e) { r = {ok: false, status: 0, headers: new Headers()}; j = {message: e.message}; }
    const complete = r.ok && !j.incomplete_results;
    if (!complete && attempt < 4) { const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000 - Date.now(); await sleep(r.status === 403 || r.status === 429 ? Math.min(Math.max(reset, 5000), 70000) : 3000); continue; }
    // A failed or partial search is recorded as such and is never treated as an empty one.
    db.searches[q] = {attempts: attempt, status: complete ? 'ok' : r.ok ? 'partial' : `failed_${r.status}`, total: j.total_count ?? null, repos: (j.items ?? []).map(i => ({name: i.full_name.toLowerCase(), topics: i.topics ?? []}))};
    save(); return db.searches[q];
  }
}
async function readmeLinks(repo) {
  if (db.readmes[repo] && !db.readmes[repo].status.startsWith('failed')) return db.readmes[repo];
  // One request per README, whatever its file name, so that arm C stays within three.
  const r = await fetch(`https://api.github.com/repos/${repo}/readme`, {headers: {accept: 'application/vnd.github.raw+json', 'user-agent': 'unknown-unknowns-eval'}}).catch(() => ({ok: false, status: 0}));
  if (r.status === 403 || r.status === 429) { // anonymous limit: 60 per hour; nothing is recorded for this README
    const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000;
    console.error(`README requests refused by GitHub (HTTP ${r.status}). Run the same command again ${reset ? `after ${new Date(reset).toISOString()}` : 'later'} to continue.`);
    process.exit(1);
  }
  const body = r.ok ? await r.text() : null;
  const links = body === null ? [] : [...new Set([...body.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)/gi)].map(m => m[1].toLowerCase().replace(/\.git$/, '').replace(/\.$/, '')))];
  db.readmes[repo] = {status: r.ok ? 'ok' : r.status === 404 ? 'unavailable' : `failed_${r.status}`, links}; save(); return db.readmes[repo];
}
const GENERIC = new Set('hacktoberfest python python3 javascript typescript java php c cpp csharp go golang rust ruby swift kotlin nodejs node dotnet windows linux macos android ios library framework tool tools app awesome awesome-list open-source opensource free software'.split(' '));
const pivots = (query, repos) => { // most frequent topics not already covered by the query's own words
  const words = new Set(query.toLowerCase().split(/\s+/)), n = new Map();
  for (const r of repos) for (const t of r.topics) if (!GENERIC.has(t) && !t.split('-').every(p => words.has(p))) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 2).map(([t]) => `topic:${t}`);
};
for (const arm of arms) for (const {task, arms: planned} of plan) {
  const record = db.tasks[task] ??= {};
  if (arm === 'P' && record.P) { // already planned: the published results omit the topics it was planned from
    for (const q of record.P) await search(q);
  } else if (arm === 'P') {
    const first = await search(planned.A[0]);
    if (first.status !== 'ok') continue; // no plan from a failed or partial search; run again to finish
    const extra = pivots(planned.A[0], first.repos);
    record.P = [planned.A[0], ...extra, ...planned.A.slice(1)].slice(0, 3);
    for (const q of record.P) await search(q);
  } else if (arm === 'C') {
    const q = `awesome ${planned.B[0]}`, lists = (await search(q)).repos.slice(0, 2).map(r => r.name);
    record.C = {query: q, lists}; for (const l of lists) await readmeLinks(l);
  } else if (arm === 'R') { // see ADDENDUM.md: A's queries unchanged, README text searched as well
    record.R = planned.A.map(q => `${q} in:name,description,topics,readme`); for (const q of record.R) await search(q);
  } else { record[arm] = planned[arm]; for (const q of planned[arm]) await search(q); }
  save();
}
console.log(`done: ${Object.keys(db.searches).length} searches, ${Object.values(db.searches).filter(s => s.status !== 'ok').length} not ok`);
