#!/usr/bin/env node
// seo-loop / content: pillars 10 (content quality) and 11 (AI search). Script checks first, then a judge queue.
//
//   node content.mjs check   [--from seo/audit-latest.json] [--local DIR] [--max-pages 50]
//   node content.mjs verdict --answers FILE
//
// check    reads the pages the last audit fetched with HTTP 200 (same site only, robots.txt obeyed, one request at a
//          time), or the *.html files of --local DIR (x.html is read as <site>/x, index.html as <site>/), counts what a
//          script can count (lib/content.mjs) and writes <dataDir>/content-latest.json with the findings and the judge
//          items: the questions that need reading, each with its state (public page text only) and the evidence needed.
// verdict  reads a judge's answers, [{ "id": "...", "p": 0.97, "by": "judge name" }], and applies the thresholds:
//          An answer may carry "evidence" ({ "sourcePassage": "..." }) for a state field the check left null.
//          accept at 0.90 or above, refuse at 0.10 or below, anything between (or missing, or not a number) is
//          "unverified". A refused item becomes a finding; an unverified one is listed as such, never as a pass.
// It never writes to the site, never fetches another host, never sends a page to a judge itself: the user's AI asks the
// judge (council.md), then hands the answers to `verdict`.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet, sameSite, sleep } from './lib/http.mjs';
import { parseRobots } from './lib/robots.mjs';
import { norm, safe } from './lib/html.mjs';
import { pageFacts, contentChecks, entityChecks } from './lib/content.mjs';
import { judgeItems, entityItems, verdictOf, realEvidence, ACCEPT, REFUSE } from './lib/judge.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const cfg = loadConfig(argv.slice(1));
const OUT = argOpt(argv, 'out', join(cfg.dataDir, 'content-latest.json'));
const UA = 'seo-loop/0.3 (own-site content check)';
const die = (msg, code = 1) => {
  console.error(msg);
  process.exit(code);
};
const print = (issues) => {
  for (const i of issues) console.log(safe(`- ${i.severity} ${i.code} ${i.url.replace(cfg.site, '') || '/'}: ${i.msg}`, 400));
};

if (cmd === 'check') {
  const local = argOpt(argv, 'local', null);
  const BASE = cfg.site || (local ? 'https://example.com' : '');
  if (!BASE) die('Missing site. Pass --base https://example.com or set "site" in seo-loop.config.json');
  const max = Number(argOpt(argv, 'max-pages', 50));
  if (!Number.isInteger(max) || max < 1) die('--max-pages must be a whole number of 1 or more');
  const pages = []; // { url, html } or { url, error }
  if (local) {
    if (!existsSync(local)) die(`No folder ${local}`);
    for (const f of readdirSync(local).filter((x) => x.endsWith('.html')).sort().slice(0, max))
      pages.push({ url: f === 'index.html' ? `${BASE}/` : `${BASE}/${f.replace(/\.html$/, '')}`, html: readFileSync(join(local, f), 'utf8') });
  } else {
    const from = argOpt(argv, 'from', join(cfg.dataDir, 'audit-latest.json'));
    if (!existsSync(from)) die(`No ${from}: run audit.mjs first (content.mjs reads the pages the audit fetched).`);
    let audit;
    try {
      audit = JSON.parse(readFileSync(from, 'utf8'));
    } catch (e) {
      die(`Cannot read ${from}: ${e.message}`);
    }
    const urls = (audit.pages || []).filter((p) => p.status === 200 && sameSite(p.loc, BASE)).map((p) => p.loc).slice(0, max);
    const rob = await safeGet(`${BASE}/robots.txt`, { origin: BASE, ua: UA });
    if (rob.status === 0 || rob.status === 429 || rob.status >= 500) die(`robots.txt unavailable (HTTP ${rob.status} ${rob.error || ''}): not reading.`, 2);
    const robots = parseRobots(rob.status === 200 ? rob.text : '');
    const gate = (x) => robots.isAllowed(new URL(x).pathname + new URL(x).search);
    for (const [i, u] of urls.entries()) {
      if (i && cfg.delayMs) await sleep(cfg.delayMs);
      const r = await safeGet(u, { origin: BASE, ua: UA, gate });
      pages.push(r.status === 200 ? { url: u, html: r.text } : { url: u, error: r.error || `HTTP ${r.status}` });
    }
  }
  for (const p of pages) if (!p.error && !String(p.html).trim()) p.error = 'empty body';
  if (!pages.length) die('No page to read.', 2);

  const R = cfg.rules;
  const facts = pages.filter((p) => !p.error).map((p) => pageFacts(p.html, p.url, BASE, R));
  const issues = [];
  for (const p of pages.filter((x) => x.error)) issues.push({ severity: 'error', code: 'NOT_CHECKED', url: p.url, msg: `not read (${safe(p.error, 80)}): no content check ran on it` });
  for (const f of facts) issues.push(...contentChecks(f, R));
  issues.push(...entityChecks(facts, R));
  if (facts.length && !facts.some((f) => f.isArticle)) issues.push({ severity: 'info', code: 'ARTICLES_NONE', url: BASE, msg: 'no page read is an article (Article JSON-LD, og:type article, or rules.articlePaths): byline, date and source checks did not run' });
  let targets = [];
  if (existsSync(cfg.keywords)) {
    let kw;
    try {
      kw = JSON.parse(readFileSync(cfg.keywords, 'utf8'));
    } catch (e) {
      die(`Cannot read ${cfg.keywords}: ${e.message}`);
    }
    targets = (kw.targets || []).filter((t) => t.page && t.query).map((t) => ({ url: norm(t.page, BASE), query: safe(t.query, 200) }));
  }
  const judge = [...judgeItems(facts.map((f) => ({ ...f, url: norm(f.url, BASE) })), targets), ...entityItems(issues)];
  const count = (s) => issues.filter((i) => i.severity === s).length;
  const summary = { base: BASE, at: new Date().toISOString(), pages: pages.length, read: facts.length, articles: facts.filter((f) => f.isArticle).length, errors: count('error'), warnings: count('warn'), info: count('info'), judgeItems: judge.length, thresholds: { accept: ACCEPT, refuse: REFUSE } };
  const slim = facts.map(({ visible, ...f }) => f);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ summary, pages: slim, issues, judge, verdicts: [] }, null, 2) + '\n');
  console.log(`# seo-loop content: ${BASE}: ${facts.length} of ${pages.length} pages read (${summary.articles} articles), ${summary.errors} errors, ${summary.warnings} warnings, ${summary.info} notes`);
  print(issues);
  console.log(`\n${judge.length} question(s) need reading: ask a judge with council.md, then \`content.mjs verdict --answers FILE\`.`);
  console.log(`Details: ${OUT}`);
} else if (cmd === 'verdict') {
  const file = argOpt(argv, 'answers', null);
  if (!file || !existsSync(file)) die('usage: content.mjs verdict --answers FILE (a JSON list of { "id", "p", "by" })');
  if (!existsSync(OUT)) die(`No ${OUT}: run content.mjs check first.`);
  let data;
  try {
    data = JSON.parse(readFileSync(OUT, 'utf8'));
  } catch (e) {
    die(`Cannot read ${OUT}: ${e.message}`);
  }
  if (!data || !Array.isArray(data.judge) || !Array.isArray(data.issues) || !data.summary) die(`${OUT} is not a content.mjs check output: run content.mjs check again.`);
  let answers;
  try {
    answers = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    die(`Cannot read ${file}: ${e.message}`);
  }
  if (!Array.isArray(answers)) die(`${file} must be a JSON list`);
  // Several answers for one item: kept only if they agree on the verdict; otherwise the item is unverified.
  const byId = new Map();
  for (const a of answers) if (a && typeof a.id === 'string') byId.set(a.id, [...(byId.get(a.id) || []), a]);
  const unknown = answers.filter((a) => !a || !data.judge.some((j) => j.id === a?.id)).length;
  data.verdicts = data.judge.map((j) => {
    const all = byId.get(j.id);
    if (!all) return { id: j.id, check: j.check, page: j.page, verdict: 'not judged' };
    const a = all.at(-1);
    if (new Set(all.map((x) => verdictOf(x.p))).size > 1) return { id: j.id, check: j.check, page: j.page, p: null, verdict: 'unverified', why: `${all.length} answers disagree (${all.map((x) => x.p).join(', ')})` };
    // Evidence a verifier had to fetch (a source passage) comes with the answer; still missing means not judged.
    const evidence = a.evidence && typeof a.evidence === 'object' ? Object.fromEntries(Object.entries(a.evidence).filter(([k]) => Object.hasOwn(j.state, k)).map(([k, v]) => [k, realEvidence(v) ? safe(v, 2000) : null])) : {};
    const neededMissing = Object.values({ ...j.state, ...evidence }).some((v) => v === null || v === '');
    const v = neededMissing ? 'unverified' : verdictOf(a.p);
    return { id: j.id, check: j.check, page: j.page, p: typeof a.p === 'number' ? a.p : null, by: safe(a.by || '', 60), answers: all.length, verdict: v, ...(Object.keys(evidence).length ? { evidence } : {}), ...(neededMissing ? { why: 'evidence missing in state (null): not judged on what it needs' } : {}) };
  });
  // A refused item is a finding. Earlier JUDGE_REFUSED findings are replaced, so running verdict twice adds nothing.
  data.issues = data.issues.filter((i) => i.code !== 'JUDGE_REFUSED');
  for (const x of data.verdicts.filter((v) => v.verdict === 'refuse')) {
    const j = data.judge.find((y) => y.id === x.id);
    data.issues.push({ severity: 'warn', code: 'JUDGE_REFUSED', url: x.page, judgeId: x.id, msg: `${x.check} refused (p=${x.p}, ${x.by || 'judge'}): ${safe(j.no, 160)}` });
  }
  for (const s of ['error', 'warn', 'info']) data.summary[s === 'warn' ? 'warnings' : s === 'error' ? 'errors' : 'info'] = data.issues.filter((i) => i.severity === s).length;
  writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n');
  const n = (v) => data.verdicts.filter((x) => x.verdict === v).length;
  console.log(`# verdicts: ${n('accept')} accepted, ${n('refuse')} refused, ${n('unverified')} unverified, ${n('not judged')} not judged${unknown ? `, ${unknown} answer(s) with an unknown id ignored` : ''}`);
  for (const x of data.verdicts.filter((v) => v.verdict !== 'accept')) console.log(safe(`- ${x.verdict} ${x.check} ${x.page.replace(cfg.site, '') || '/'}${x.p !== undefined && x.p !== null ? ` (p=${x.p})` : ''}${x.why ? `: ${x.why}` : ''}`, 300));
} else {
  die('usage: content.mjs check [--from FILE] [--local DIR] | verdict --answers FILE');
}
