#!/usr/bin/env node
// seo-loop / keywords: one ranked list of keyword opportunities from what the site already knows.
//
//   node keywords.mjs merge [--out FILE]                 no network: reads <dataDir>/collected/*.json (see COLLECT.md),
//                                                         keywords.json, audit-latest.json, else the latest rank snapshot
//   node keywords.mjs suggest --seeds "a, b" --online [--provider google|duckduckgo] [--hl fr] [--gl vn] [--delay 1500]
//                                                         free autocomplete, opt-in, slow, writes collected/suggestions.json
//   node keywords.mjs targets [--max-new 5]              no network: proposes one target query per page from
//                                                         opportunities.json and audit-latest.json, writes
//                                                         keywords-proposed.json; keywords.json is never touched
//
// score = demand x gap x fit, written out so a human can check it:
//   demand  monthly searches (exact volume, else the middle of a range, else the site's own impressions per 30 days,
//           from the most recent period when several files cover the same query; never summed across periods);
//   gap     how far the site is from the top: (position - 1) / 19 up to 1; 1 when a complete Search Console table
//           does not show the query; when no complete table exists the position is "unknown" and the gap of 1 is
//           marked as assumed;
//   fit     share of the query's words found in the title or h1 of the best page; at least 0.5 when Search Console
//           already shows that page for the query, at least 0.75 when keywords.json maps the query to it.
// Queries that no page fits (fit under 0.5) are listed apart, scored demand x gap: the page does not exist yet.
// Volumes: a Google source beats a Bing one (Bing volumes are lower), then the more reliable method, then exact over range.
// No competitor data by design: no difficulty score. Unknown demand is listed apart, never scored as zero.
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet, sleep } from './lib/http.mjs';
import { safe, localTestUrl } from './lib/html.mjs';
import { readCollected, merge } from './lib/merge.mjs';
import { proposeTargets } from './lib/targets.mjs';

export { readCollected, merge };

function readJson(path) {
  try {
    return { ok: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (e) {
    return { error: e.message };
  }
}

function mergeCmd(cfg, argv) {
  const dir = join(cfg.dataDir, 'collected');
  const collected = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.json')).sort() : []) {
    const j = readJson(join(dir, f));
    if (j.ok?.kind === 'links') continue; // read by links.mjs gsc and health.mjs, not a keyword source
    collected.push(j.error ? { meta: { file: f, status: 'invalid', error: safe(j.error, 120) }, rows: [] } : readCollected(j.ok, f));
  }
  // No collected queries: fall back to the latest rank.mjs snapshot (a Search Console export).
  const snapDir = join(cfg.dataDir, 'snapshots');
  if (!collected.some((c) => c.meta.kind === 'queries' && ['ok', 'partial'].includes(c.meta.status)) && existsSync(snapDir)) {
    const last = readdirSync(snapDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1);
    const snap = last && readJson(join(snapDir, last)).ok;
    if (snap) collected.push(readCollected({ source: 'search-console', kind: 'queries', method: 'export', status: 'ok', rows: (snap.queries || []).map((q) => ({ query: q.q, impressions: q.impr, clicks: q.clicks, position: q.pos })) }, `snapshots/${last}`));
  }
  if (!collected.length) {
    console.error(`Nothing to merge: no file in ${dir} and no rank snapshot. Collect first (COLLECT.md).`);
    process.exit(2);
  }
  const kw = existsSync(cfg.keywords) ? readJson(cfg.keywords).ok || {} : {};
  const targets = kw.targets || [];
  const audit = readJson(join(cfg.dataDir, 'audit-latest.json')).ok;
  const res = merge(collected, { targets, exclude: Array.isArray(kw.exclude) ? kw.exclude : [], pages: audit?.pages || [], base: cfg.site || audit?.summary?.base || 'https://x.invalid' });
  if (!audit) res.warnings.push('no audit-latest.json: page fit is computed from keywords.json and Search Console pages only (run audit.mjs first)');
  const OUT = argOpt(argv, 'out', join(cfg.dataDir, 'opportunities.json'));
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ sources: collected.map((c) => c.meta), ...res }, null, 2) + '\n');

  const cell = (s) => safe(String(s ?? '-'), 100).replace(/\|/g, '/');
  console.log('# Keyword opportunities (demand x gap x fit; no competitor data)\n\n## Sources');
  for (const c of collected) console.log(`- ${cell(c.meta.file)}: ${cell(c.meta.source)} ${cell(c.meta.kind)} via ${cell(c.meta.method)}, ${cell(c.meta.status)}, ${c.meta.rows ?? 0} row(s)${c.meta.unverified ? ', UNVERIFIED' : ''}`);
  for (const w of res.warnings) console.log(`- WARNING: ${safe(w, 300)}`);
  const table = (title, rows, withPage) => {
    console.log(`\n## ${title}`);
    if (!rows.length) return console.log('None.');
    console.log(`\n| query | score | demand | from | position | gap |${withPage ? ' page | fit |' : ''}\n|---|---|---|---|---|---|${withPage ? '---|---|' : ''}`);
    for (const r of rows.slice(0, 25)) console.log(`| ${cell(r.query)}${r.unverified ? ' (unverified)' : ''} | ${r.score} | ${r.demand} | ${cell(r.demandFrom)} | ${r.position ?? (r.gapAssumed ? 'unknown (gap assumed)' : 'none seen')} | ${r.gap} |${withPage ? ` ${cell(r.page)} | ${r.fit} |` : ''}`);
    if (rows.length > 25) console.log(`\n... +${rows.length - 25} in ${OUT}`);
  };
  console.log('\nThe score counts shared words, not intent: read the top rows before acting, and rule out what is not your business with "exclude" in keywords.json.');
  table('Strengthen an existing page', res.strengthen, true);
  table('No page fits: write one only if it is truly your business', res.newPages, false);
  console.log(`\n## No demand data (${res.noDemand.length}): ideas to measure, not to rank`);
  for (const r of res.noDemand.slice(0, 15)) console.log(`- ${cell(r.query)}`);
  if (res.excluded.length) console.log(`\nExcluded by keywords.json (${res.excluded.length}): ${res.excluded.map((q) => cell(q)).join(', ')}`);
  console.log(`\nDetails: ${OUT}`);
}

function targetsCmd(cfg, argv) {
  const audit = readJson(join(cfg.dataDir, 'audit-latest.json')).ok;
  if (!Array.isArray(audit?.pages)) {
    console.error('No audit-latest.json: run audit.mjs first (the proposal needs the pages of the site).');
    process.exit(2);
  }
  const maxNew = Number(argOpt(argv, 'max-new', 5));
  if (!Number.isInteger(maxNew) || maxNew < 0) {
    console.error('--max-new is a whole number, 0 or more');
    process.exit(1);
  }
  const o = readJson(join(cfg.dataDir, 'opportunities.json'));
  const opps = o.ok || { strengthen: [], newPages: [] };
  const kw = existsSync(cfg.keywords) ? readJson(cfg.keywords).ok || {} : {};
  const existing = Array.isArray(kw.targets) ? kw.targets : [];
  let skip;
  try {
    skip = cfg.rules.noTargetPaths ? new RegExp(cfg.rules.noTargetPaths, 'i') : undefined;
  } catch {
    console.error('rules.noTargetPaths is not a valid regular expression');
    process.exit(1);
  }
  const { targets: list, skipped } = proposeTargets(opps, audit.pages, existing, cfg.site || audit.summary?.base, { maxNew, skip });
  const OUT = argOpt(argv, 'out', join(cfg.dataDir, 'keywords-proposed.json'));
  if (resolve(OUT) === resolve(cfg.keywords)) {
    console.error('--out cannot be keywords.json: the proposal never replaces your targets');
    process.exit(1);
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ _note: 'A proposal, not your targets. Keep, edit or drop each line, then copy the ones you keep into keywords.json.', usedOpportunities: Boolean(o.ok), kept: existing.length, skipped, targets: list }, null, 2) + '\n');
  const cell = (s) => safe(String(s ?? '-'), 100).replace(/\|/g, '/');
  console.log(`# Proposed target queries (${list.length}; ${existing.length} existing target(s) left as they are)`);
  if (!o.ok) console.log('\nNo opportunities.json: every proposal comes from page text, with no demand known. Collect Search Console first (COLLECT.md), then keywords.mjs merge, then run this again.');
  console.log('\n| query | page | status | from | demand | check |\n|---|---|---|---|---|---|');
  for (const t of list) console.log(`| ${cell(t.query)} | ${cell(t.page)} | ${t.status} | ${cell(t.from)} | ${t.demand ?? 'unknown'} | ${cell(t.check || '')} |`);
  if (skipped.length) console.log(`\nNo target proposed for ${skipped.length} page(s) that answer no search (rules.noTargetPaths): ${skipped.map((s) => cell(s)).join(', ')}`);
  console.log(`\nNothing was written to keywords.json. Proposal: ${OUT}`);
}

const PROVIDERS = {
  google: (q, hl, gl) => `https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&q=${encodeURIComponent(q)}`,
  duckduckgo: (q, hl, gl) => `https://duckduckgo.com/ac/?type=list&kl=${encodeURIComponent(`${gl}-${hl}`)}&q=${encodeURIComponent(q)}`, // region-language, e.g. vn-vi
};

async function suggestCmd(cfg, argv) {
  if (!argv.includes('--online')) {
    console.error('suggest makes requests to a search engine: add --online to confirm. These endpoints are free but not documented for this use; keep it rare.');
    process.exit(1);
  }
  const seeds = [...new Set(argOpt(argv, 'seeds', '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (!seeds.length || seeds.length > 20) {
    console.error('--seeds "first seed, second seed" (1 to 20 seeds)');
    process.exit(1);
  }
  const provider = argOpt(argv, 'provider', 'google');
  if (!PROVIDERS[provider]) {
    console.error(`--provider is ${Object.keys(PROVIDERS).join(' or ')}`);
    process.exit(1);
  }
  const hl = argOpt(argv, 'hl', 'en');
  const gl = argOpt(argv, 'gl', 'us');
  const delay = Math.max(1500, Number(argOpt(argv, 'delay', 1500)) || 1500);
  const api = argOpt(argv, 'api', null); // tests only: a local fake that takes ?q= (refused unless it is a local address)
  if (api && !localTestUrl(api)) {
    console.error('--api is for local tests only (http://127.0.0.1)');
    process.exit(1);
  }
  const rows = [];
  const errors = [];
  for (const [i, seed] of seeds.entries()) {
    if (i) await sleep(delay);
    const url = api ? `${api}?q=${encodeURIComponent(seed)}` : PROVIDERS[provider](seed, hl, gl);
    const r = await safeGet(url, { publicOnly: !argv.includes('--allow-private'), ua: 'seo-loop/0.2 (suggest)', maxBytes: 200_000, maxHops: 2 });
    let list = null;
    try {
      const j = r.status === 200 ? JSON.parse(r.text) : null;
      if (Array.isArray(j?.[1])) list = j[1].filter((s) => typeof s === 'string');
    } catch {
      /* not the expected shape */
    }
    if (!list) {
      errors.push(`${safe(seed, 60)}: ${r.status ? `HTTP ${r.status}` : r.error}${r.status === 200 ? ' (unexpected shape)' : ''}`);
      break; // a refusal, a consent page or any surprise: stop, do not insist
      continue;
    }
    for (const s of list.slice(0, 20)) rows.push({ seed: safe(seed, 120), suggestion: safe(s, 120) });
  }
  const status = errors.length ? (rows.length ? 'partial' : 'failed') : 'ok';
  let out = join(cfg.dataDir, 'collected', 'suggestions.json');
  if (status === 'failed' && existsSync(out)) out = out.replace(/\.json$/, '-failed.json'); // a failure never erases earlier data
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ source: `autocomplete-${provider}`, kind: 'suggestions', method: 'api', collectedAt: new Date().toISOString(), requestedLanguage: hl, requestedLocation: gl, note: 'requested, not guaranteed: on 2026-12-02 both endpoints answered vi/vn requests with suggestions from other countries', status, error: errors.join('; '), rows }, null, 2) + '\n');
  console.log(`${rows.length} suggestion(s) from ${seeds.length} seed(s), status ${status}${errors.length ? `; failed: ${errors.join('; ')}` : ''} -> ${out}`);
  if (status !== 'ok') process.exitCode = 3;
}

const [cmd, ...rest] = process.argv.slice(2);
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const cfg = loadConfig(rest);
  if (cmd === 'merge') mergeCmd(cfg, rest);
  else if (cmd === 'suggest') await suggestCmd(cfg, rest);
  else if (cmd === 'targets') targetsCmd(cfg, rest);
  else {
    console.error('usage: keywords.mjs merge [--out FILE] | keywords.mjs suggest --seeds "a, b" --online | keywords.mjs targets [--max-new 5]');
    process.exit(1);
  }
}
