// Samples 50 dev and 50 holdout tasks from Software Recommendations Stack Exchange. Answers go to separate files.
// Questions already recorded in data/ are skipped. Writes nothing unless both sets are complete.
// Usage: node sample.mjs <outDir> [seed] [windows, 1-120]
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [out, seedArg = '20261225', windowsArg = '40'] = process.argv.slice(2);
if (!out) throw new Error('usage: node sample.mjs <outDir> [seed] [windows]');
mkdirSync(out, {recursive: true});
const NEEDED = 100;
const used = new Set(['dev', 'holdout'].flatMap(s => JSON.parse(readFileSync(new URL(`data/${s}-questions.json`, import.meta.url), 'utf8'))).map(q => Number(q.question.split('/').pop())));
const API = 'https://api.stackexchange.com/2.3';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let state = Number(seedArg) >>> 0;
const random = () => { // mulberry32
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
async function api(path) {
  const r = await fetch(API + path); const j = await r.json();
  if (!r.ok) throw new Error(`Stack Exchange ${r.status}: ${j.error_message}`);
  await sleep((j.backoff ?? 0) * 1000 + 250);
  return j;
}
const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const text = html => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const RESERVED = new Set(['features', 'topics', 'about', 'orgs', 'sponsors', 'marketplace', 'apps', 'search', 'settings', 'site']);
const roots = html => { // links whose path is exactly /owner/repo
  const all = new Set();
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    const m = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:#.*)?$/i.exec(decode(href));
    if (m && !RESERVED.has(m[1].toLowerCase())) all.add(`${m[1]}/${m[2]}`.toLowerCase());
  }
  return [...all];
};
const squash = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const base = '/search/advanced?site=softwarerecs&accepted=True&order=asc&sort=creation&pagesize=100';
const {total} = await api(`${base}&filter=total`);
// Split the whole date range into windows so that sampling is not limited to the oldest 2,500 questions.
const start = Date.UTC(2014, 1, 1) / 1000, end = Date.UTC(2026, 0, 1) / 1000, width = (end - start) / 120;
const windows = shuffle([...Array(120).keys()]).slice(0, Number(windowsArg));
const candidates = [];
for (const w of windows) {
  const from = Math.floor(start + w * width), to = Math.floor(from + width);
  for (let page = 1, more = true; more; page++) {
    const {items, has_more} = await api(`${base}&fromdate=${from}&todate=${to}&page=${page}&filter=withbody`);
    more = has_more;
    const byAnswer = new Map(items.filter(q => !used.has(q.question_id)).map(q => [q.accepted_answer_id, q]));
    if (!byAnswer.size) continue;
    const {items: answers} = await api(`/answers/${[...byAnswer.keys()].join(';')}?site=softwarerecs&pagesize=100&filter=withbody`);
    for (const a of answers) {
      const q = byAnswer.get(a.answer_id), found = roots(a.body);
      if (!q || found.length !== 1) continue;
      const title = decode(q.title), body = text(q.body), name = squash(found[0].split('/')[1]);
      if (!name || squash(title + body).includes(name)) continue;
      candidates.push({id: q.question_id, answerId: a.answer_id, title, body, repo: found[0]});
    }
  }
}
candidates.sort((a, b) => a.id - b.id); shuffle(candidates);
const resolve = async c => { // follows renames; a repository that is gone is not eligible
  const r = await fetch(`https://github.com/${c.repo}`, {method: 'HEAD', redirect: 'follow'}).catch(() => null);
  if (!r?.ok) return null;
  const now = new URL(r.url).pathname.slice(1).toLowerCase();
  return now.split('/').length === 2 ? {...c, repo: now, linkedAs: c.repo} : null;
};
const picked = [];
for (let i = 0; i < candidates.length && picked.length < NEEDED; i += 5) {
  picked.push(...(await Promise.all(candidates.slice(i, i + 5).map(resolve))).filter(Boolean));
  await sleep(300);
}
if (picked.length < NEEDED) throw new Error(`only ${picked.length} of ${NEEDED} tasks found in ${windows.length} of 120 date windows; nothing was written. Raise the window count.`);
picked.length = NEEDED;
const tag = i => `${i < 50 ? 'D' : 'H'}${String((i % 50) + 1).padStart(2, '0')}`;
for (const set of ['D', 'H']) {
  const rows = picked.map((p, i) => ({task: tag(i), ...p})).filter(p => p.task[0] === set);
  const name = set === 'D' ? 'dev' : 'holdout';
  writeFileSync(join(out, `${name}-questions.json`), JSON.stringify(rows.map(({task, id, title, body}) => ({task, id, title, body: body.slice(0, 600)})), null, 1));
  writeFileSync(join(out, `${name}-answers.json`), JSON.stringify(rows.map(({task, answerId, repo, linkedAs}) => ({task, answerId, repo, linkedAs})), null, 1));
}
console.log(JSON.stringify({total, windows: windows.length, eligible: candidates.length, picked: picked.length}));
