#!/usr/bin/env node
// seo-loop / psi: Lighthouse scores and real-user field data (Core Web Vitals) from the PageSpeed Insights API.
//
//   node psi.mjs --base https://example.com [--url URL ...] [--urls file.txt] [--max 5] [--strategy mobile|desktop|both]
//                [--delay 2000] [--out FILE] [--agentic]   (--agentic adds Lighthouse's "agentic browsing" category)
//
// Without --url or --urls it reads the pages of <dataDir>/audit-latest.json (the first --max), else the home page.
// An API key is optional: set PSI_API_KEY in the environment (never on the command line, never in a file of the repo).
// Without a key Google tolerates only light use; its quota is not published as a number. What this script promises:
//   - a 429 (rate limited) stops the run: the URL is "RATE_LIMITED", the rest "NOT_RUN". A score is never set to 0;
//   - a page with no field data is said to have none (Chrome UX Report needs enough real visitors); origin-level data
//     is labelled as such, never passed off as the page's own;
//   - the key never appears in the output, the saved file or an error message.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet, sameSite, sleep } from './lib/http.mjs';
import { safe, localTestUrl } from './lib/html.mjs';

const API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
// Request values are the API's enum names (discovery document, revision 20261130); the answer keys are lower case.
const CATEGORIES = { PERFORMANCE: 'performance', ACCESSIBILITY: 'accessibility', BEST_PRACTICES: 'best-practices', SEO: 'seo', AGENTIC_BROWSING: 'agentic-browsing' };
// Field metrics: API key -> name and unit. CLS is sent multiplied by 100 (an integer): 10 means 0.10.
const FIELD = {
  LARGEST_CONTENTFUL_PAINT_MS: ['LCP', 'ms', 1],
  INTERACTION_TO_NEXT_PAINT: ['INP', 'ms', 1],
  CUMULATIVE_LAYOUT_SHIFT_SCORE: ['CLS', '', 100],
};
const VERDICT = { FAST: 'good', AVERAGE: 'needs improvement', SLOW: 'poor' };
const LAB = { 'largest-contentful-paint': 'LCP', 'cumulative-layout-shift': 'CLS', 'total-blocking-time': 'TBT', 'first-contentful-paint': 'FCP', 'speed-index': 'SI' };

function field(exp) {
  const m = exp?.metrics;
  if (!m || !Object.keys(m).length) return null;
  const out = {};
  for (const [k, [name, unit, div]] of Object.entries(FIELD))
    if (m[k] && Number.isFinite(m[k].percentile)) out[name] = { p75: m[k].percentile / div, unit, verdict: VERDICT[m[k].category] || 'unknown' };
  return Object.keys(out).length ? { overall: VERDICT[exp.overall_category] || 'unknown', metrics: out } : null;
}

// One API answer -> one result. Exported for the tests. A missing score stays null: null is "not measured", 0 is a score.
export function parsePsi(json, url, strategy) {
  const lh = json?.lighthouseResult;
  if (!lh) return { url, strategy, ok: false, error: 'NO_LIGHTHOUSE_RESULT' };
  if (lh.runtimeError?.code && lh.runtimeError.code !== 'NO_ERROR') return { url, strategy, ok: false, error: `LIGHTHOUSE_${safe(lh.runtimeError.code, 60)}`, detail: safe(lh.runtimeError.message || '', 200) };
  const scores = {};
  for (const c of Object.values(CATEGORIES)) {
    if (c === 'agentic-browsing' && !lh.categories?.[c]) continue; // asked for only with --agentic
    const s = lh.categories?.[c]?.score;
    scores[c] = Number.isFinite(s) ? Math.round(s * 100) : null;
  }
  if (Object.values(scores).every((v) => v === null)) return { url, strategy, ok: false, error: 'NO_SCORES', detail: 'Lighthouse answered without any category score' };
  const lab = {};
  for (const [k, name] of Object.entries(LAB)) {
    const v = lh.audits?.[k]?.numericValue;
    if (Number.isFinite(v)) lab[name] = name === 'CLS' ? Number(v.toFixed(3)) : Math.round(v);
  }
  const page = field(json.loadingExperience);
  // When the page has too few visitors, PSI may answer with the whole origin's data under the page's name.
  const le = json.loadingExperience || {};
  const isOrigin = (u) => /^https?:\/\/[^/]+\/?$/.test(u || '');
  const fallback = le.origin_fallback === true || (isOrigin(le.id) && !isOrigin(url));
  const origin = field(json.originLoadingExperience);
  // Lighthouse says when its own run is doubtful ("The page loaded too slowly to finish within the time limit", seen
  // live on 2026-12-02): the scores are kept, the warning goes with them.
  const warnings = (Array.isArray(lh.runWarnings) ? lh.runWarnings : []).map((w) => safe(w, 200));
  return {
    url,
    strategy,
    ok: true,
    scores,
    lab,
    warnings,
    field: page && !fallback ? page : null,
    originField: origin || (fallback ? page : null),
    fieldNote: page && !fallback ? 'page field data (real Chrome users, 75th percentile per the PSI about page, last 28 days)' : origin || fallback ? 'no field data for this page; origin-wide data shown separately' : 'no field data: too few real visitors in the Chrome UX Report. Lab scores only.',
  };
}

// Error answers from the API: never a result, never a zero.
export function apiError(r) {
  if (r.status === 0) return { error: r.error || 'UNREACHABLE' };
  let msg = '';
  try {
    msg = JSON.parse(r.text).error?.message || '';
  } catch {
    /* not JSON */
  }
  return { error: r.status === 429 ? 'RATE_LIMITED' : `HTTP_${r.status}`, detail: safe(msg, 200) };
}

const redact = (s, key) => (key ? String(s).split(key).join('[key]') : String(s));

async function main() {
  const argv = process.argv.slice(2);
  const cfg = loadConfig(argv);
  if (!cfg.site) {
    console.error('Missing site. Pass --base https://example.com or set "site" in seo-loop.config.json');
    process.exit(1);
  }
  const key = process.env.PSI_API_KEY || '';
  const api = argOpt(argv, 'api', API); // tests point this at a local fake
  const publicOnly = !argv.includes('--allow-private');
  const strategy = argOpt(argv, 'strategy', 'mobile');
  if (!['mobile', 'desktop', 'both'].includes(strategy)) {
    console.error('--strategy is mobile, desktop or both');
    process.exit(1);
  }
  const max = Number(argOpt(argv, 'max', 5));
  if (!Number.isInteger(max) || max < 1) {
    console.error('--max is a whole number of pages, 1 or more');
    process.exit(1);
  }
  if (api !== API && !localTestUrl(api)) {
    console.error('--api is for local tests only (http://127.0.0.1): the key is never sent anywhere but Google');
    process.exit(1);
  }
  const delay = Number(argOpt(argv, 'delay', key ? 500 : 2000));
  let urls = argv.flatMap((a, i) => (a === '--url' && argv[i + 1] ? [argv[i + 1]] : []));
  const file = argOpt(argv, 'urls', null);
  if (file) urls.push(...readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')));
  const auditFile = join(cfg.dataDir, 'audit-latest.json');
  if (!urls.length && existsSync(auditFile)) urls = JSON.parse(readFileSync(auditFile, 'utf8')).pages.filter((p) => p.status === 200).map((p) => p.loc);
  if (!urls.length) urls = [`${cfg.site}/`];
  const off = urls.filter((u) => !sameSite(u, cfg.site));
  if (off.length) console.log(`${off.length} URL(s) not on ${cfg.site} dropped`);
  urls = [...new Set(urls.filter((u) => sameSite(u, cfg.site)))].slice(0, max);

  if (!urls.length) {
    console.error(`No URL of ${cfg.site} to measure (all dropped): nothing was measured.`);
    process.exit(2);
  }
  const jobs = urls.flatMap((url) => (strategy === 'both' ? ['mobile', 'desktop'] : [strategy]).map((s) => ({ url, strategy: s })));
  const results = [];
  let stopped = false;
  for (const [i, job] of jobs.entries()) {
    if (stopped) {
      results.push({ ...job, ok: false, error: 'NOT_RUN' });
      continue;
    }
    if (i && delay) await sleep(delay);
    const q = new URLSearchParams({ url: job.url, strategy: job.strategy.toUpperCase() });
    for (const c of Object.keys(CATEGORIES)) if (c !== 'AGENTIC_BROWSING' || argv.includes('--agentic')) q.append('category', c);
    if (key) q.set('key', key);
    const r = await safeGet(`${api}?${q}`, { publicOnly, ua: 'seo-loop/0.2 (psi)', timeoutMs: 120000, maxBytes: 30_000_000, maxHops: 0 });
    if (r.status !== 200) {
      const e = apiError(r);
      results.push({ ...job, ok: false, error: redact(e.error, key), detail: redact(e.detail || '', key) });
      if (r.status === 429) stopped = true; // hammering a rate limit only extends it
      continue;
    }
    let json;
    try {
      json = JSON.parse(r.text);
    } catch {
      results.push({ ...job, ok: false, error: 'BAD_JSON' });
      continue;
    }
    results.push(parsePsi(json, job.url, job.strategy));
  }

  const OUT = argOpt(argv, 'out', join(cfg.dataDir, 'psi-latest.json'));
  mkdirSync(dirname(OUT), { recursive: true });
  const failed = results.filter((r) => !r.ok).length;
  writeFileSync(OUT, JSON.stringify({ site: cfg.site, at: new Date().toISOString(), keyUsed: Boolean(key), failed, results }, null, 2));

  console.log(`# PageSpeed Insights: ${cfg.site} (${jobs.length} run(s), ${failed} failed, ${key ? 'with' : 'without'} an API key)`);
  const ag = results.some((r) => r.ok && r.scores['agentic-browsing'] !== undefined); // column only when asked and answered
  console.log(`\n| page | device | perf | a11y | best pr. | SEO |${ag ? ' agentic |' : ''} field LCP | field INP | field CLS | note |\n|---|---|---|---|---|---|${ag ? '---|' : ''}---|---|---|---|`);
  const cell = (v) => (v === null || v === undefined ? '-' : v);
  const fm = (f, k) => (f?.metrics[k] ? `${f.metrics[k].p75}${f.metrics[k].unit} (${f.metrics[k].verdict})` : '-');
  for (const r of results) {
    const path = safe(r.url.replace(cfg.site, '') || '/', 80);
    if (!r.ok) console.log(`| ${path} | ${r.strategy} | FAILED: ${safe(r.error, 120)} | | | |${ag ? ' |' : ''} | | | not measured, not zero |`);
    else console.log(`| ${path} | ${r.strategy} | ${cell(r.scores.performance)} | ${cell(r.scores.accessibility)} | ${cell(r.scores['best-practices'])} | ${cell(r.scores.seo)} |${ag ? ` ${cell(r.scores['agentic-browsing'])} |` : ''} ${fm(r.field, 'LCP')} | ${fm(r.field, 'INP')} | ${fm(r.field, 'CLS')} | ${r.field ? 'page data' : r.originField ? 'origin data only' : 'no field data'}${r.warnings.length ? ', RUN WARNING' : ''} |`);
  }
  for (const r of results.filter((x) => x.warnings?.length)) console.log(`\nLighthouse warned on ${safe(r.url, 120)} (${r.strategy}): ${r.warnings.join(' | ')}. Treat those scores as doubtful.`);
  const limited = results.find((r) => r.error === 'RATE_LIMITED');
  if (limited) console.log(`\nRate limited by Google (${limited.detail || 'HTTP 429'}): stopped at the first 429. Without a key the anonymous quota is shared by everyone and is often spent for the day: set PSI_API_KEY (free, from your own Google Cloud project), or try later.`);
  if (results.some((r) => r.ok && !r.field)) console.log('\nNo field data means too few real Chrome visitors for Google to report: the lab scores are a simulation, not what visitors live.');
  console.log(`\nDetails: ${OUT}`);
  if (failed) process.exitCode = 3;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
