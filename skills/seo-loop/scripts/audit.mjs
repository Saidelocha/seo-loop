#!/usr/bin/env node
// seo-loop / audit: reads a LIVE site from its sitemap and checks every page. Read-only, no dependency.
//
//   node audit.mjs --base https://example.com [--out FILE] [--max-pages 200] [--delay 150] [--thin 250]
//                  [--config seo-loop.config.json] [--profile default|b2b-service|blog] [--data seo]
//
// What it will and will not do:
//   - fetches only URLs on the site you name (same host, "www." ignored); other hosts in the sitemap are listed, not fetched;
//   - follows redirects by hand and refuses to leave the site;
//   - obeys robots.txt (the "seo-loop" group, else "*") and waits --delay ms between requests per worker;
//   - never writes to the site, never logs in, never submits a form;
//   - runs the modules listed in the config key "checks" (your own rules). Read them before the first run: they execute.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet, sameSite, sleep } from './lib/http.mjs';
import { parseRobots } from './lib/robots.mjs';
import { analyse, shingles, jaccard, norm, normFull, decode, safe } from './lib/html.mjs';
import { robotsChecks, sitemapChecks, hreflangChecks, jsonldChecks, perfChecks, thinCheck, keywordChecks } from './lib/checks.mjs';
import { siteHygiene, pageHygiene, imageChecks, linkChecks } from './lib/tech.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
if (!cfg.site) {
  console.error('Missing site. Pass --base https://example.com or set "site" in seo-loop.config.json');
  process.exit(1);
}
const BASE = cfg.site;
const R = cfg.rules;
const OUT = argOpt(argv, 'out', join(cfg.dataDir, 'audit-latest.json'));
const UA = 'seo-loop/0.2 (own-site audit)';
const get = (u) => safeGet(u, { origin: BASE, ua: UA });
const pathOf = (u) => {
  const x = new URL(u);
  return x.pathname + x.search; // robots.txt rules match the query string too
};
let robots; // set below; pages are fetched through the gate so that no redirect hop reaches a disallowed path
const gate = (x) => robots.isAllowed(pathOf(x));
const getPage = (u) => safeGet(u, { origin: BASE, ua: UA, gate });
const IMG_ACCEPT = { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' };
// Image size: HEAD first; when it gives no size (Cloudflare drops Content-Length on HEAD) or is refused, a GET for one
// byte whose headers alone are read: the body is cut at once.
const headImg = async (u) => {
  const r = await safeGet(u, { origin: BASE, ua: UA, gate, method: 'HEAD', reqHeaders: IMG_ACCEPT });
  if (r.status === 200 && r.headers.length) return r;
  if (r.status === 404 || r.status === 410 || r.error === 'GATED') return r;
  return safeGet(u, { origin: BASE, ua: UA, gate, headersOnly: true, reqHeaders: { ...IMG_ACCEPT, range: 'bytes=0-0' } });
};
// A link target: HEAD first, GET when the server refuses HEAD or the HEAD failed for a reason other than our own limits.
const probeLink = async (u) => {
  const r = await safeGet(u, { origin: BASE, ua: UA, gate, method: 'HEAD' });
  return r.status >= 400 || (r.status === 0 && !['GATED', 'OFF_ORIGIN'].includes(r.error)) ? getPage(u) : r; // some servers answer HEAD badly
};

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
        if (cfg.delayMs) await sleep(cfg.delayMs);
      }
    }),
  );
  return out;
}

const issues = [];
const add = (severity, code, url, msg) => issues.push({ severity, code, url, msg });
const addAll = (list) => list.forEach((i) => issues.push(i));

// Your own rules: modules exporting `default({ loc, html, a, base, rules })` (per page) and/or `site({ pages, base, rules })`.
// They are JavaScript that runs here, so they are loaded only when you pass --trust-checks, after reading them.
const custom = [];
if (cfg.checks.length && !argv.includes('--trust-checks')) {
  add('info', 'CUSTOM_CHECKS_SKIPPED', cfg.checks.join(', '), 'listed in the config but NOT run: read each module, then re-run with --trust-checks');
} else {
  for (const p of cfg.checks) {
    try {
      custom.push({ path: p, mod: await import(pathToFileURL(resolve(p)).href) });
    } catch (e) {
      add('error', 'CUSTOM_CHECK_LOAD', p, e.message);
    }
  }
}
const runCustom = (fn, arg, where) => {
  try {
    const r = fn(arg);
    return Array.isArray(r) ? r.map((i) => ({ severity: i.severity || 'warn', code: i.code || 'CUSTOM', url: i.url || where, msg: i.msg || '' })) : [];
  } catch (e) {
    return [{ severity: 'error', code: 'CUSTOM_CHECK_FAILED', url: where, msg: e.message }];
  }
};

// 1. robots.txt and sitemap
const robotsRes = await get(`${BASE}/robots.txt`);
if (robotsRes.status === 0 || robotsRes.status === 429 || robotsRes.status >= 500) {
  // RFC 9309: an unreachable robots.txt or a server error means "do not crawl", not "everything is allowed".
  console.error(`robots.txt unavailable (HTTP ${robotsRes.status} ${robotsRes.error || ''}): not crawling. Try again later.`.replace('  ', ' '));
  process.exit(2);
}
robots = parseRobots(robotsRes.status === 200 ? robotsRes.text : ''); // a 4xx robots.txt means "no restrictions"
if (robotsRes.status !== 200) add('error', 'ROBOTS_MISSING', `${BASE}/robots.txt`, `HTTP ${robotsRes.status} ${robotsRes.error || ''}`.trim());
else {
  if (!robots.sitemaps.length) add('warn', 'ROBOTS_NO_SITEMAP', `${BASE}/robots.txt`, 'no Sitemap: line');
  addAll(robotsChecks(robotsRes.text, `${BASE}/robots.txt`));
}

const smRes = await get(`${BASE}/sitemap.xml`);
if (smRes.status !== 200) {
  console.error(`sitemap.xml: HTTP ${smRes.status} ${smRes.error || ''}`.trim());
  process.exit(2);
}
addAll(sitemapChecks(smRes.text, `${BASE}/sitemap.xml`));
const locsOf = (xml) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/g)].map((m) => decode(m[1]));
let locs = locsOf(smRes.text);
if (/<sitemapindex/i.test(smRes.text)) {
  const subList = locs.filter((u) => sameSite(u, BASE));
  if (subList.length > 20) add('warn', 'TRUNCATED_SITEMAP_INDEX', `${BASE}/sitemap.xml`, `${subList.length} sub-sitemaps, reading the first 20`);
  const subs = await pool(subList.slice(0, 20), 2, (u) => get(u));
  for (const [i, r] of subs.entries()) if (r.status !== 200) add('error', 'SUBSITEMAP_UNREADABLE', subList[i], `HTTP ${r.status} ${r.error || ''}`.trim());
  locs = subs.flatMap((r) => locsOf(r.text));
}
locs = [...new Set(locs)];
if (!locs.length) {
  console.error('No <loc> entry found in sitemap.xml (a gzipped sitemap, or an empty one?). Nothing to audit.');
  process.exit(2);
}
for (const l of locs.filter((u) => !sameSite(u, BASE))) add('warn', 'OFF_ORIGIN_IN_SITEMAP', l, 'listed in the sitemap, on another site: not fetched');
locs = locs.filter((u) => sameSite(u, BASE));
for (const l of locs.filter((u) => !robots.isAllowed(pathOf(u)))) add('info', 'ROBOTS_DISALLOWED', l, 'in the sitemap but disallowed by robots.txt: not fetched');
locs = locs.filter((u) => robots.isAllowed(pathOf(u)));
const complete = locs.length <= cfg.maxPages && !issues.some((i) => ['SUBSITEMAP_UNREADABLE', 'TRUNCATED_SITEMAP_INDEX'].includes(i.code));
if (!complete) {
  add('warn', 'TRUNCATED', BASE, `${locs.length} URLs, auditing the first ${cfg.maxPages} (raise --max-pages)`);
  locs = locs.slice(0, cfg.maxPages);
}

// 2. pages
const pages = await pool(locs, 4, async (loc) => {
  const r = await getPage(loc);
  const base = { loc, status: r.status, finalUrl: r.url };
  if (r.error === 'GATED') {
    add('info', 'ROBOTS_DISALLOWED_REDIRECT', loc, `redirects to ${r.url}, which robots.txt disallows: not fetched`);
    return base;
  }
  if (r.status !== 200) {
    add('error', 'HTTP', loc, `HTTP ${r.status} ${r.error || ''}`.trim());
    return base;
  }
  const a = analyse(r.text, BASE, r.url, r.headers);
  if (norm(r.url, BASE) !== norm(loc, BASE)) add('warn', 'REDIRECT_IN_SITEMAP', loc, `redirects to ${r.url}`);
  if (/\b(noindex|none)\b/.test(a.robots)) add('error', 'NOINDEX_IN_SITEMAP', loc, 'sitemap page carries noindex');
  if (!a.title) add('error', 'TITLE_MISSING', loc, 'no <title>');
  else if (a.title.length < R.titleMin || a.title.length > R.titleMax) add('warn', 'TITLE_LENGTH', loc, `${a.title.length} chars: "${a.title}"`);
  if (!a.description) add('error', 'DESC_MISSING', loc, 'no meta description');
  else if (a.description.length < R.descMin || a.description.length > R.descMax) add('warn', 'DESC_LENGTH', loc, `${a.description.length} chars`);
  if (!a.canonical) add('error', 'CANONICAL_MISSING', loc, 'no canonical');
  else if (normFull(a.canonical, r.url) !== normFull(loc, BASE)) add('error', 'CANONICAL_MISMATCH', loc, `canonical is ${safe(a.canonical, 200)}`); // a relative canonical resolves against the page, and the query string counts
  if (a.h1s.length !== 1) add('error', 'H1_COUNT', loc, `${a.h1s.length} h1`);
  if (a.ldCount === 0) add('warn', 'JSONLD_MISSING', loc, 'no JSON-LD block');
  if (a.ldBad) add('error', 'JSONLD_INVALID', loc, `${a.ldBad} unreadable JSON-LD block(s)`);
  if (a.imgNoAlt) add('error', 'IMG_NO_ALT', loc, `${a.imgNoAlt} <img> without an alt attribute`);
  addAll(thinCheck(loc, a.words.length, r.text, R));
  if (a.internalLinks < R.minInternalLinks) add('warn', 'FEW_INTERNAL_LINKS', loc, `${a.internalLinks} internal link(s)`);
  const rec = { ...base, title: a.title, description: a.description, h1: a.h1s[0] || '', canonical: a.canonical, words: a.words.length, internalLinks: a.internalLinks, _a: a, _sh: shingles(a.words) };
  addAll(perfChecks(rec, Buffer.byteLength(r.text), R));
  addAll(pageHygiene(loc, r, a, R));
  for (const c of custom) if (c.mod.default) addAll(runCustom(c.mod.default, { loc, html: r.text, a, base: BASE, rules: R }, loc));
  return rec;
});

// 2b. site hygiene (HTTPS, http:// redirect, HSTS), images, links
const home = await getPage(`${BASE}/`);
addAll(siteHygiene(BASE, home, /^https:/i.test(BASE) ? await getPage(`${BASE.replace(/^https:/i, 'http:')}/`) : null));
addAll(await imageChecks(pages, (urls) => pool(urls, 4, headImg), R, BASE));
addAll(await linkChecks(pages, (urls) => pool(urls, 4, probeLink), R, BASE, { complete, unseen: issues.filter((i) => i.code.startsWith('ROBOTS_DISALLOWED')).length }));

// 3. duplicate titles and descriptions
for (const field of ['title', 'description']) {
  const seen = new Map();
  for (const p of pages) {
    if (!p[field]) continue;
    if (!seen.has(p[field])) seen.set(p[field], []);
    seen.get(p[field]).push(p.loc);
  }
  for (const [v, urls] of seen) if (urls.length > 1) add('error', `DUP_${field.toUpperCase()}`, urls.join(' | '), `"${v.slice(0, 80)}"`);
}

// 4. near-identical pages: the guard against templated clones (doorway / scaled content)
const similar = [];
const real = pages.filter((p) => p._sh && p.words >= 40); // thin pages are compared too: templated thin pages are the doorway case
for (let i = 0; i < real.length; i++)
  for (let j = i + 1; j < real.length; j++) {
    const s = jaccard(real[i]._sh, real[j]._sh);
    if (s >= 0.35) similar.push({ a: real[i].loc, b: real[j].loc, score: Number(s.toFixed(2)) });
  }
similar.sort((x, y) => y.score - x.score);
for (const s of similar) add(s.score >= 0.5 ? 'error' : 'warn', 'NEAR_DUPLICATE', `${s.a} | ${s.b}`, `similarity ${s.score}`);

// 5. site-level checks: hreflang, structured data graph, your own
const okPages = pages.filter((p) => p._a);
addAll(hreflangChecks(okPages, BASE));
addAll(jsonldChecks(okPages, R, BASE));
for (const c of custom) if (c.mod.site) addAll(runCustom(c.mod.site, { pages: okPages.map(({ _sh, ...p }) => p), base: BASE, rules: R }, BASE));

// 6. target keywords (keywords.json); a missing or unreadable file is reported, never skipped in silence
let kwFile = { missing: true };
if (existsSync(cfg.keywords)) {
  try {
    kwFile = { ok: JSON.parse(readFileSync(cfg.keywords, 'utf8')) };
  } catch (e) {
    kwFile = { error: e.message };
  }
}
const { issues: kwIssues, coverage } = keywordChecks(kwFile, pages, BASE, cfg.keywords);
addAll(kwIssues);

// 7. output
const out = pages.map(({ _sh, _a, ...p }) => p);
const count = (s) => issues.filter((i) => i.severity === s).length;
const summary = { base: BASE, profile: cfg.profile, at: new Date().toISOString(), pages: out.length, errors: count('error'), warnings: count('warn'), info: count('info') };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ summary, pages: out, issues, similar, coverage }, null, 2));

console.log(`# seo-loop audit: ${BASE} (profile ${cfg.profile}): ${summary.pages} pages, ${summary.errors} errors, ${summary.warnings} warnings, ${summary.info} notes`);
const byCode = new Map();
for (const i of issues) {
  const k = `${i.severity}:${i.code}`;
  if (!byCode.has(k)) byCode.set(k, []);
  byCode.get(k).push(i);
}
for (const [k, list] of [...byCode].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
  console.log(`\n## ${k} (${list.length})`);
  // The report quotes text from the audited site: it is data, so control characters are stripped and lines are bounded.
  for (const i of list.slice(0, 8)) console.log(safe(`- ${i.url.replace(BASE, '') || '/'}: ${i.msg}`, 400));
  if (list.length > 8) console.log(`- ... +${list.length - 8}`);
}
if (!issues.length) console.log('\nNothing to report.');
console.log(`\nDetails: ${OUT}`);
