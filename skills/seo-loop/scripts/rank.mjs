#!/usr/bin/env node
// seo-loop / rank: ranking follow-up from Google Search Console exports. No API key, no dependency.
//
//   node rank.mjs ingest <folder> [--date YYYY-MM-DD]   reads Queries.csv / Pages.csv (a Performance export, unzipped)
//   node rank.mjs report
//
// Snapshots live in <dataDir>/snapshots/YYYY-MM-DD.json. Search Console lags by 2 to 3 days, and a small site has
// little volume: a position over a handful of impressions is noise, and the report says so.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { parseCsv, int, dec } from './lib/csv.mjs';
import { fold, norm, wordHit, wordsOf, safe } from './lib/html.mjs';

// An export holds several tables (Queries, Pages, Countries, Devices, Dates, ...). Only the queries table is a list of
// search queries: it is picked by its file name, or named with --queries.
const QUERY_FILE = /quer|requ[eê]te|consulta|abfrage|truy|b[uú]squeda|keyword|查询|クエリ/i;
const cell = (s) => safe(s, 120).replace(/\|/g, '/'); // text from an export is data: bounded, no table-breaking pipe

const [cmd, ...rest] = process.argv.slice(2);
const cfg = loadConfig(rest);
const SNAP = join(cfg.dataDir, 'snapshots');

function ingest(dir) {
  const date = argOpt(rest, 'date', new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    console.error('--date must look like 2026-01-31');
    process.exit(1);
  }
  const snap = { date, queries: [], pages: [] };
  for (const f of readdirSync(dir).filter((x) => x.toLowerCase().endsWith('.csv'))) {
    const rows = parseCsv(readFileSync(join(dir, f), 'utf8'));
    if (rows.length < 2 || rows[0].length < 5) continue; // not a Performance table (query or page, clicks, impressions, CTR, position)
    // A table whose first column holds URLs is the pages table (any language); the queries table is picked by file name.
    const isPages = rows.slice(1, 6).every((r) => /^https?:\/\//i.test(r[0]));
    const kind = isPages ? 'pages' : QUERY_FILE.test(f) || f === argOpt(rest, 'queries', null) ? 'queries' : null;
    if (!kind) continue;
    for (const r of rows.slice(1)) {
      const pct = String(r[3]).includes('%');
      const rec = { clicks: int(r[1]), impr: int(r[2]), ctr: dec(r[3]) / (pct ? 100 : 1), pos: dec(r[4]) };
      snap[kind].push(kind === 'queries' ? { q: r[0], ...rec } : { p: r[0], ...rec });
    }
  }
  if (!snap.queries.length) {
    console.error(`No queries table found in ${dir}. Its file name should contain "queries" (or its translation); otherwise pass --queries <file name>.`);
    process.exit(2);
  }
  mkdirSync(SNAP, { recursive: true });
  writeFileSync(join(SNAP, `${date}.json`), JSON.stringify(snap, null, 1));
  console.log(`Snapshot ${date}: ${snap.queries.length} queries, ${snap.pages.length} pages -> ${join(SNAP, `${date}.json`)}`);
}

function report() {
  if (!existsSync(SNAP)) {
    console.error('No snapshot yet. Run: rank.mjs ingest <folder>');
    process.exit(2);
  }
  const files = readdirSync(SNAP).filter((f) => f.endsWith('.json')).sort();
  const load = (f) => JSON.parse(readFileSync(join(SNAP, f), 'utf8'));
  const cur = load(files.at(-1));
  const prev = files.length > 1 ? load(files.at(-2)) : null;
  const targets = existsSync(cfg.keywords) ? JSON.parse(readFileSync(cfg.keywords, 'utf8')).targets || [] : [];
  const byQ = (s) => new Map(s.queries.map((x) => [fold(x.q), x]));
  const curQ = byQ(cur);
  const prevQ = prev ? byQ(prev) : new Map();
  const total = cur.queries.reduce((s, x) => s + x.impr, 0);
  const hit = (words, q) => {
    const qw = wordsOf(q);
    return words.every((w) => wordHit(qw, w)); // whole words with a light stem: "ai" does not match "paid"
  };

  console.log(`# Positions: snapshot ${cur.date}${prev ? ` (against ${prev.date})` : ' (first snapshot, nothing to compare)'}`);
  console.log(`\n${cur.queries.length} queries, ${total} impressions.${total < 200 ? ' WARNING: very low volume, positions are noise; read trends over 4 weeks.' : ''}`);

  console.log('\n## Target keywords\n\n| target | page | impressions | position | change | clicks | query seen |\n|---|---|---|---|---|---|---|');
  for (const t of targets) {
    const words = wordsOf(t.query);
    const m = cur.queries.filter((x) => hit(words, x.q)).sort((a, b) => b.impr - a.impr)[0];
    if (!m) {
      console.log(`| ${cell(t.query)} | ${cell(t.page || '-')} | 0 | not seen | | | |`);
      continue;
    }
    const before = prevQ.get(fold(m.q));
    const d = before ? before.pos - m.pos : null;
    console.log(`| ${cell(t.query)} | ${cell(t.page || '-')} | ${m.impr} | ${m.pos.toFixed(1)} | ${d === null ? '' : (d > 0 ? '+' : '') + d.toFixed(1)} | ${m.clicks} | ${cell(m.q)} |`);
  }

  const list = (title, arr, fmt) => {
    console.log(`\n## ${title}`);
    if (!arr.length) return console.log('None.');
    for (const x of arr.slice(0, 12)) console.log('- ' + safe(fmt(x), 300));
  };
  list('Within reach of page 1 (position 8 to 20, 10+ impressions): strengthen the page', cur.queries.filter((x) => x.pos >= 8 && x.pos <= 20 && x.impr >= 10).sort((a, b) => b.impr - a.impr), (x) => `${x.q}: position ${x.pos.toFixed(1)}, ${x.impr} impressions`);
  list('Ranking well, rarely clicked (position 5 or better, CTR under 3%): rewrite title and description', cur.queries.filter((x) => x.pos <= 5 && x.impr >= 20 && x.ctr < 0.03).sort((a, b) => b.impr - a.impr), (x) => `${x.q}: position ${x.pos.toFixed(1)}, CTR ${(x.ctr * 100).toFixed(1)}%, ${x.impr} impressions`);
  const tw = targets.map((t) => wordsOf(t.query));
  list('Queries with no target page (page ideas, 5+ impressions)', cur.queries.filter((x) => x.impr >= 5 && !tw.some((ws) => hit(ws, x.q))).sort((a, b) => b.impr - a.impr), (x) => `${x.q}: ${x.impr} impressions, position ${x.pos.toFixed(1)}`);
  const auditFile = join(cfg.dataDir, 'audit-latest.json');
  if (existsSync(auditFile)) {
    const seen = new Set(cur.pages.map((x) => norm(x.p, x.p)));
    const quiet = JSON.parse(readFileSync(auditFile, 'utf8')).pages.filter((p) => p.status === 200 && !seen.has(norm(p.loc, p.loc)));
    list('Sitemap pages with no impressions in this export (not indexed yet, or no demand)', quiet, (p) => p.loc);
  }
  if (prev) {
    const mv = cur.queries.filter((x) => x.impr >= 10 && prevQ.get(fold(x.q))).map((x) => ({ ...x, d: prevQ.get(fold(x.q)).pos - x.pos }));
    list('Biggest gains', mv.filter((x) => x.d > 0).sort((a, b) => b.d - a.d), (x) => `${x.q}: +${x.d.toFixed(1)} places (position ${x.pos.toFixed(1)})`);
    list('Biggest drops', mv.filter((x) => x.d < 0).sort((a, b) => a.d - b.d), (x) => `${x.q}: ${x.d.toFixed(1)} places (position ${x.pos.toFixed(1)})`);
  }
}

if (cmd === 'ingest' && rest[0] && !rest[0].startsWith('--')) ingest(rest[0]);
else if (cmd === 'report') report();
else {
  console.error('usage: rank.mjs ingest <folder> [--date YYYY-MM-DD] | rank.mjs report');
  process.exit(1);
}
