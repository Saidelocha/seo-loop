#!/usr/bin/env node
// seo-loop / health: the report card. No network: it reads what the other scripts wrote under <dataDir>.
//
//   node health.mjs [--top 5] [--max-age 35] [--no-save] [--now ISO]
//
// Reads audit-latest.json (pillars 1, 2, 4 to 7), psi-latest.json (3), keywords.json (8), snapshots/ or collected/gsc-queries-*.json (9),
// content-latest.json (10, 11, and the judge answers), backlinks.json and collected/gsc-links-*.json (12), and
// council.json (council.md). Writes <dataDir>/health/<time>.json (the card, compared next time) and health-latest.md.
// A source for another site, unreadable or failed is "not measured", never a clean result. Without a council run after
// the newest measurement the card withholds any verdict and says so.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safe, norm } from './lib/html.mjs';
import { buildActions, parseRegister } from './lib/actions.mjs';
import { offersOf } from './lib/answers.mjs';
import { researchOf } from './lib/research.mjs';
import { stateOf } from './lib/pillars-state.mjs';
import { fewSources } from './lib/linksites.mjs';
import { card, councilStatus, diff, psiFindings, rankFindings, servedPageFindings, linkFindings, dateOk, PILLARS } from './lib/health.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const nowArg = argOpt(argv, 'now', null);
const now = nowArg === null ? Date.now() : Date.parse(nowArg);
if (!Number.isFinite(now)) {
  console.error('--now is an ISO date, for example 2026-12-03T12:00:00Z');
  process.exit(1);
}
const top = Number(argOpt(argv, 'top', 5));
const maxAgeDays = Number(argOpt(argv, 'max-age', cfg.rules.healthMaxAgeDays ?? 35));
if (!Number.isInteger(top) || top < 1 || !Number.isFinite(maxAgeDays) || maxAgeDays <= 0) {
  console.error('--top is a whole number of 1 or more, --max-age a number of days above 0');
  process.exit(1);
}
const D = cfg.dataDir;
const mtime = (p) => new Date(statSync(p).mtimeMs).toISOString();
function read(path) {
  if (!existsSync(path)) return { missing: true };
  try {
    return { ok: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (e) {
    return { error: `unreadable (${safe(e.message, 80)})` };
  }
}
let site = cfg.site;
// A file that does not say which site it measured is not taken for this one.
const sameSite = (b) => typeof b === 'string' && b !== '' && (!site || norm(b, b) === norm(site, site));
const sources = {};
const fail = (name, why) => (sources[name] = { ok: false, error: why });

// audit
const a = read(join(D, 'audit-latest.json'));
if (a.ok?.summary && Array.isArray(a.ok.issues)) {
  if (!site) site = a.ok.summary.base;
  if (sameSite(a.ok.summary.base)) sources.audit = { ok: true, at: a.ok.summary.at, issues: a.ok.issues };
  else fail('audit', a.ok.summary.base ? `audit-latest.json measures ${safe(a.ok.summary.base, 80)}, not ${site}` : 'audit-latest.json does not say which site it measured');
} else if (!a.missing) fail('audit', a.error || 'audit-latest.json has no summary or issues');
if (!site) {
  console.error('Missing site. Pass --base https://example.com or set "site" in seo-loop.config.json');
  process.exit(1);
}
// PageSpeed
const p = read(join(D, 'psi-latest.json'));
if (p.ok) {
  const okRuns = (p.ok.results || []).filter((r) => r?.ok && Object.values(r.scores || {}).some(Number.isFinite)).length;
  if (!sameSite(p.ok.site)) fail('psi', `psi-latest.json measures ${safe(p.ok.site || 'an unnamed site', 80)}`);
  else if (!okRuns) fail('psi', 'every PageSpeed run failed: not measured, not zero');
  else sources.psi = { ok: true, at: p.ok.at, issues: psiFindings(p.ok) };
} else if (!p.missing) fail('psi', p.error);
// content and the judge
const c = read(join(D, 'content-latest.json'));
let judge = null;
if (c.ok?.summary) {
  if (!sameSite(c.ok.summary.base)) fail('content', `content-latest.json measures ${safe(c.ok.summary.base || 'an unnamed site', 80)}`);
  else {
    sources.content = { ok: true, at: c.ok.summary.at, issues: c.ok.issues || [] };
    judge = { items: c.ok.judge || [], verdicts: c.ok.verdicts || [] };
  }
} else if (!c.missing) fail('content', c.error || 'content-latest.json has no summary');
// keywords (targets)
const k = read(cfg.keywords);
const targets = Array.isArray(k.ok?.targets) ? k.ok.targets.filter((t) => t && typeof t === 'object') : [];
if (k.ok && typeof k.ok === 'object') {
  const iss = targets.some((t) => t.status === 'live') ? [] : [{ severity: 'warn', code: 'TARGETS_NONE', url: '', msg: 'no live target query in keywords.json: run keywords.mjs targets, then keep the lines that are your business' }];
  sources.keywords = { ok: true, at: mtime(cfg.keywords), issues: iss };
} else fail('keywords', k.missing ? 'no keywords.json: run keywords.mjs targets' : k.error || 'keywords.json is not an object');
// rankings
let rankQueries = []; // the queries behind the rank source: their impressions say how far a finding about one can be trusted
const snapDir = join(D, 'snapshots');
const snaps = existsSync(snapDir) ? readdirSync(snapDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
if (snaps.length) {
  const cur = read(join(snapDir, snaps.at(-1)));
  const prev = snaps.length > 1 ? read(join(snapDir, snaps.at(-2))).ok : null;
  if (Array.isArray(cur.ok?.queries) && cur.ok.queries.length) {
    sources.rank = { ok: true, at: `${snaps.at(-1).slice(0, 10)}T00:00:00Z`, issues: rankFindings(cur.ok, prev, targets) };
    rankQueries = cur.ok.queries;
  }
  else fail('rank', `${snaps.at(-1)}: ${cur.error || 'no query in the snapshot'}`);
}
// Search Console queries collected from the browser (COLLECT.md): used when newer than the last snapshot. Rows split by
// page are summed back into one line per query (impressions added, position weighted by impressions).
// The host a Search Console property covers. A URL-prefix property with a path (https://example.com/blog/) covers only
// part of the site: it never stands for the whole of it.
const hostOf = (u) => {
  const s = String(u || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').toLowerCase();
  return /^[^/]+\/?$/.test(s) ? s.replace(/\/$/, '') : `partial:${s}`;
};
const siteHost = hostOf(new URL(site).host);
const colQ = existsSync(join(D, 'collected')) ? readdirSync(join(D, 'collected')).filter((f) => /^gsc-queries-.*\.json$/.test(f)).sort().reverse() : [];
const dateOf = (x) => (x.period?.end ? `${x.period.end}T00:00:00Z` : x.collectedAt);
// Only dated files of this site, newest first: an undated file never stands for "now".
const qFiles = colQ.map((f) => ({ f, j: read(join(D, 'collected', f)).ok }))
  .filter(({ j }) => j?.kind === 'queries' && ['ok', 'partial'].includes(j.status) && hostOf(j.site) === siteHost && Array.isArray(j.rows) && dateOk(dateOf(j), now))
  .sort((a, b) => (dateOf(a.j) < dateOf(b.j) ? 1 : -1));
const asSnap = (j) => {
  const m = new Map();
  for (const r of j.rows) {
    if (typeof r?.query !== 'string' || !Number.isFinite(r.impressions) || r.impressions < 0) continue;
    const x = m.get(r.query) || { q: r.query, impr: 0, clicks: 0, w: 0, wi: 0 };
    x.impr += r.impressions;
    x.clicks += Number.isFinite(r.clicks) ? r.clicks : 0;
    if (Number.isFinite(r.position) && r.position > 0) {
      x.w += r.position * r.impressions;
      x.wi += r.impressions;
    }
    m.set(r.query, x);
  }
  return { queries: [...m.values()].map(({ w, wi, ...x }) => ({ ...x, pos: wi && w ? Math.round((w / wi) * 10) / 10 : null })) };
};
if (qFiles.length) {
  const { f, j } = qFiles[0];
  const days = (x) => (Date.parse(x.period?.end) - Date.parse(x.period?.start)) / 86400000;
  const at = dateOf(j);
  const cur = asSnap(j);
  // The previous file is compared only over a window of the same length.
  if (cur.queries.length && (!sources.rank || at > sources.rank.at)) {
    const before = qFiles.slice(1).find((x) => Math.abs(days(x.j) - days(j)) <= 2);
    const iss = [...rankFindings(cur, before ? asSnap(before.j) : null, targets), ...servedPageFindings(j.rows, targets, site)];
    if (j.status === 'partial') iss.push({ severity: 'info', code: 'GSC_QUERIES_PARTIAL', url: '', msg: `${f}: partial collection (${safe(j.error || 'no reason given', 120)})` });
    sources.rank = { ok: true, at, issues: iss };
    rankQueries = cur.queries;
  }
}
// off-page
const bl = read(cfg.backlinks);
const colDir = join(D, 'collected');
const gscFile = existsSync(colDir) ? readdirSync(colDir).filter((f) => /^gsc-links-.*\.json$/.test(f)).sort().at(-1) : null;
const g = gscFile ? read(join(colDir, gscFile)) : { missing: true };
const gSite = g.ok && hostOf(g.ok.site) === siteHost;
const gOk = g.ok && ['ok', 'partial'].includes(g.ok.status) && gSite;
const blTargets = Array.isArray(bl.ok?.targets) ? bl.ok.targets.length : 0;
if (blTargets || gOk) {
  const iss = bl.ok ? linkFindings(bl.ok) : [];
  if (gscFile && !gOk) iss.push({ severity: 'info', code: 'GSC_LINKS_FAILED', url: '', msg: `${gscFile}: ${g.error || (g.ok && !gSite ? `for ${safe(g.ok.site, 60)}` : g.ok?.status) || 'unreadable'}: not used, not zero` });
  if (gOk && g.ok.status === 'partial') iss.push({ severity: 'info', code: 'GSC_LINKS_PARTIAL', url: '', msg: `${gscFile}: partial collection (${safe(g.ok.error || 'no reason given', 120)})` });
  // Read is not many: a handful of linking sites (rules.minLinkingSites, minus rules.ownSites) leaves the pillar thin.
  const few = fewSources(bl.ok, gOk ? g.ok : null, site, { ownSites: cfg.rules.ownSites || [], min: cfg.rules.minLinkingSites ?? 3 });
  if (few.finding) iss.push(few.finding);
  sources.links = { ok: true, at: gOk ? g.ok.collectedAt || mtime(join(colDir, gscFile)) : mtime(cfg.backlinks), issues: iss };
} else if (!bl.missing || gscFile) fail('links', bl.error || (gscFile ? `${gscFile}: not usable` : 'backlinks.json lists no target'));

if (!Object.values(sources).some((s) => s.ok)) {
  console.error(`Nothing measured under ${D}: run audit.mjs first (this is not a clean bill of health).`);
  process.exit(2);
}

const weights = cfg.rules.actionWeights && typeof cfg.rules.actionWeights === 'object' ? cfg.rules.actionWeights : {};
const res = card(sources, { judge, now, maxAgeDays, weights, top });
const councilFile = read(join(D, 'council.json')).ok || null;
for (const [n, p] of Object.entries(res.pillars)) p.state = stateOf(p, res.findings.filter((f) => f.pillar === Number(n)));
const council = councilStatus(councilFile, sources, now);
// What the owner already decided (decisions.json) and what the judge and the council said: actions that say who acts, why, how reliable.
const dec = read(join(D, 'decisions.json'));
const plan = buildActions({
  findings: res.findings, queries: rankQueries, judge, council: councilFile, register: parseRegister(dec.ok ?? null, dec.error ?? null),
  opts: { minImpressions: cfg.rules.minImpressions, fixClasses: cfg.loop?.fixes?.classes, who: cfg.rules.actionWho, weights },
});
const at = new Date(now).toISOString();
const snap = {
  version: 1, at, site,
  sources: Object.fromEntries(Object.entries(sources).map(([n, s]) => [n, { ok: s.ok, at: s.at || null, error: s.error || null }])),
  pillars: res.pillars, actions: plan.actions, decided: plan.decided, go: plan.go, dropped: plan.dropped, notes: plan.notes, council,
  findings: res.findings.map(({ severity, code, url, pillar, key, source }) => ({ severity, code, url, pillar, key, source })),
};
const HDIR = join(D, 'health');
const prevFile = existsSync(HDIR) ? readdirSync(HDIR).filter((f) => f.endsWith('.json')).sort().at(-1) : null;
const prev = prevFile ? read(join(HDIR, prevFile)).ok : null;
const change = diff(prev?.site === site ? prev : null, snap);

const L = [];
const ICON = { red: 'RED', amber: 'AMBER', green: 'green', grey: 'not measured' };
L.push(`# seo-loop health: ${safe(site, 120)} (${at.slice(0, 10)})`, '');
if (council.status === 'run') L.push(safe(`Council run ${council.at}: ${council.detail}.`, 300));
else L.push(`VERDICT WITHHELD: council ${council.status} (${safe(council.detail, 200)}). Every colour below is the scripts' reading, not a checked result: run the three verifiers (council.md).`);
L.push('', '| # | pillar | colour | errors | warnings | notes | state |', '|---|---|---|---|---|---|---|');
for (const [n, x] of Object.entries(res.pillars))
  L.push(`| ${n} | ${x.name} | ${ICON[x.colour]} | ${x.errors} | ${x.warnings} | ${safe(x.notes.join('; '), 300).replace(/\|/g, '/')} | ${x.state} |`);
L.push('', `## Actions: ${Math.min(top, plan.actions.length)} of ${plan.actions.length} (who acts, why, how reliable; order = reliability, then impact over effort, rough priors: override in rules.actionWeights)`);
if (!plan.actions.length) L.push('None above info.');
for (const [i, x] of plan.actions.slice(0, top).entries())
  L.push(safe(`${i + 1}. ${x.code} [${x.who}, ${x.reliability}] (${PILLARS[x.pillar]}, ${x.count} finding(s)): ${x.why} (${x.reliabilityWhy})${x.urls[0] ? ` [${x.urls[0].replace(site, '') || '/'}]` : ''}`, 500));
if (plan.actions.length > top) L.push(`... ${plan.actions.length - top} more in the saved card (--top ${plan.actions.length} to list them).`);
if (plan.decided.length) {
  L.push('', `## Decided (${plan.decided.length}): not actions unless the measurement changes`);
  for (const d of plan.decided) L.push(safe(`- ${d.code} (${d.count}): ${d.answer} (${d.source}, ${d.date})${d.measured ? '' : ' [no measurement recorded: stands until removed from decisions.json]'}`, 400));
}
for (const g of plan.go) L.push(safe(`You said go: ${g.code} (${g.date}): the run prepares it next time.`, 300));
for (const d of plan.dropped) L.push(safe(`Left out by the refutation verifier: ${d.code}: ${d.reason}`, 300));
for (const n of plan.notes) L.push(safe(n, 300));
L.push('', `## Since the last card${prev ? ` (${safe(String(prev.at).slice(0, 10), 10)})` : ''}`);
if (prev && prev.site !== site) L.push(`The previous card is for ${safe(prev.site, 80)}: not compared.`);
for (const l of change.lines) L.push(safe(l.startsWith('+') || l.startsWith('-') ? `${l[0]} ${l.slice(2).replace(site, '')}` : l, 300));
L.push('', '## Sources');
for (const [n, s] of Object.entries(sources)) L.push(`- ${n}: ${s.ok ? `read, measured ${safe(String(s.at || 'date unknown').slice(0, 10), 12)}` : `NOT USED: ${safe(s.error, 160)}`}`);
const md = L.join('\n') + '\n';
console.log(md);
if (!argv.includes('--no-save')) {
  mkdirSync(HDIR, { recursive: true });
  writeFileSync(join(HDIR, `${at.replace(/[:.]/g, '-')}.json`), JSON.stringify(snap, null, 1) + '\n');
  writeFileSync(join(D, 'health-latest.md'), md);
  writeFileSync(join(D, 'research-latest.json'), JSON.stringify({ version: 1, at, site, fiches: researchOf({ queries: rankQueries, targets: Array.isArray(targets) ? targets : [], min: cfg.rules.minImpressions }) }, null, 1) + '\n');
  // What the online page may ask (answers.mjs accepts nothing else): one offer per decision, with the measure it is offered on.
  writeFileSync(join(D, 'decisions-open.json'), JSON.stringify({ version: 1, at, site, offers: [...offersOf(plan.actions, res.findings), ...(Array.isArray(read(join(D, 'decisions-open.json')).ok?.offers) ? read(join(D, 'decisions-open.json')).ok.offers.filter((o) => o?.kind === 'fact') : [])] }, null, 1) + '\n');
  console.log(`Saved: ${join(HDIR, `${at.replace(/[:.]/g, '-')}.json`)} and ${join(D, 'health-latest.md')}`);
}
