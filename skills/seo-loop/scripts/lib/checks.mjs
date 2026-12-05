// Built-in checks beyond the basic tags. Every function returns a list of { severity, code, url, msg }.
// Add your own as modules (see ADAPT.md): the config key "checks" lists their paths.
import { norm, wordHit, wordsOf } from './html.mjs';
import { parseRobots } from './robots.mjs';

const I = (severity, code, url, msg, extra = {}) => ({ severity, code, url, msg, ...extra });

// THIN counts words, and a form, a chat or a tool page says little by design. Such a page is not judged by word count:
// one whose path is listed in rules.thinSkip (exact path, or everything under it), or one whose HTML holds a <form> or a
// <textarea>. An info line says which, never a silent pass. A form drawn by JavaScript is not in the HTML: list it.
const pathIn = (path, list) =>
  list.some((e) => {
    const x = String(e).replace(/\/+$/, '') || '/';
    return path === x || (x !== '/' && path.startsWith(`${x}/`));
  });
export function thinCheck(loc, words, html, R) {
  if (words >= R.thin) return [];
  const path = new URL(loc).pathname.replace(/\/+$/, '') || '/';
  if (pathIn(path, Array.isArray(R.thinSkip) ? R.thinSkip : []))
    return [I('info', 'THIN_SKIPPED', loc, `${words} words, under ${R.thin}: listed in rules.thinSkip, not judged by word count`)];
  if (/<(form|textarea)\b/i.test(String(html).replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')))
    return [I('info', 'THIN_FORM_PAGE', loc, `${words} words, under ${R.thin}: the page holds a form, not judged by word count (list it in rules.thinSkip, or add text if it is meant to rank)`)];
  return [I('warn', 'THIN', loc, `${words} words (threshold ${R.thin})`)];
}

// Target keywords (keywords.json) against the audited pages. kw is { ok: <parsed file> }, { missing: true } or
// { error }. Without a readable file the checks did not run, and the audit says so: fewer findings must never read as
// fewer problems.
export function keywordChecks(kw, pages, base, file) {
  const issues = [];
  const coverage = [];
  if (kw.missing) return { issues: [I('info', 'KEYWORD_TARGETS_NOT_CHECKED', file, 'no keywords.json in the data folder: target keyword checks NOT run (keywords.mjs targets proposes one)')], coverage };
  if (kw.error || !kw.ok || typeof kw.ok !== 'object') return { issues: [I('error', 'KEYWORD_FILE_UNREADABLE', file, `${kw.error || 'not a JSON object'}: target keyword checks NOT run`)], coverage };
  for (const t of Array.isArray(kw.ok.targets) ? kw.ok.targets : []) {
    if (!t?.page) continue;
    const p = pages.find((x) => norm(x.loc, base) === norm(t.page, base));
    if (!p) {
      if (t.status === 'live') issues.push(I('error', 'KEYWORD_PAGE_NOT_IN_SITEMAP', t.page, `"${t.query}": page not in the audited sitemap`));
      coverage.push({ query: t.query, page: t.page, inSitemap: false });
      continue;
    }
    const hay = wordsOf(`${p.title} ${p.h1}`);
    const missing = wordsOf(t.query).filter((w) => w.length > 2 && !wordHit(hay, w));
    if (missing.length) issues.push(I('warn', 'KEYWORD_NOT_IN_TITLE_H1', t.page, `"${t.query}": title and h1 lack ${missing.join(', ')}`, { query: t.query }));
    coverage.push({ query: t.query, page: t.page, inSitemap: true, missing });
  }
  return { issues, coverage };
}

// AI crawlers split in two families that look alike: the ones that ANSWER a user (and cite you) and the ones that TRAIN.
// Blocking one family costs nothing from the other. Which you allow is your decision; the audit only reports it.
export const AI_SEARCH_BOTS = ['oai-searchbot', 'chatgpt-user', 'claude-searchbot', 'claude-user', 'perplexitybot'];
export const AI_TRAINING_BOTS = ['gptbot', 'claudebot', 'anthropic-ai', 'google-extended', 'ccbot', 'applebot-extended', 'meta-externalagent', 'bytespider'];

export function robotsChecks(robotsText, robotsUrl) {
  const out = [];
  const r = parseRobots(robotsText);
  const blockedSearch = AI_SEARCH_BOTS.filter((b) => !r.forAgent(b).isAllowed('/'));
  if (blockedSearch.length) out.push(I('warn', 'AI_SEARCH_BLOCKED', robotsUrl, `answer-engine crawlers blocked from "/": ${blockedSearch.join(', ')}. They fetch pages to answer and cite; blocking them removes you from those answers`));
  const blockedTrain = AI_TRAINING_BOTS.filter((b) => !r.forAgent(b).isAllowed('/'));
  out.push(I('info', 'AI_TRAINING_POLICY', robotsUrl, `training crawlers blocked: ${blockedTrain.join(', ') || 'none'}; allowed: ${AI_TRAINING_BOTS.filter((b) => !blockedTrain.includes(b)).join(', ') || 'none'} (your choice, separate from search)`));
  // A named group ignores "*" entirely: every Disallow of "*" must be repeated in it.
  const star = r.groups.find((g) => g.agents.includes('*'));
  if (star) {
    const starRules = star.rules.filter((x) => !x.allow).map((x) => x.raw);
    for (const g of r.groups) {
      if (g.agents.includes('*') || g.rules.some((x) => !x.allow && x.raw === '/')) continue;
      const missing = starRules.filter((x) => !g.rules.some((y) => !y.allow && y.raw === x));
      if (missing.length) out.push(I('warn', 'ROBOTS_GROUP_NOT_SUPERSET', robotsUrl, `group "${g.agents.join(', ')}" does not repeat the Disallow rules of "*" (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', ...' : ''}); groups do not inherit`));
    }
  }
  return out;
}

export function sitemapChecks(xml, smUrl) {
  const out = [];
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const mods = entries.map((e) => (e.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/) || [])[1]).filter(Boolean);
  if (entries.length && !mods.length) out.push(I('info', 'LASTMOD_MISSING', smUrl, 'no <lastmod> in the sitemap'));
  const future = mods.filter((d) => Date.parse(d) > Date.now() + 864e5);
  if (future.length) out.push(I('warn', 'LASTMOD_FUTURE', smUrl, `${future.length} <lastmod> in the future (for example ${future[0]})`));
  return out;
}

const LANG_RE = /^(x-default|[a-z]{2,3}(-[a-z0-9]{2,8})*)$/i; // language tags are case-insensitive (en-US, EN-us)

export function hreflangChecks(pages, base) {
  const out = [];
  const byUrl = new Map(pages.map((p) => [norm(p.loc, base), p]));
  for (const p of pages) {
    const alts = p._a?.alternates || [];
    if (!alts.length) continue;
    for (const a of alts) if (!LANG_RE.test(a.lang)) out.push(I('error', 'HREFLANG_BAD_CODE', p.loc, `invalid hreflang "${a.lang}"`));
    if (!alts.some((a) => norm(a.href, base) === norm(p.loc, base))) out.push(I('warn', 'HREFLANG_NO_SELF', p.loc, 'the page does not list itself among its alternates'));
    if (!alts.some((a) => a.lang === 'x-default')) out.push(I('info', 'HREFLANG_NO_XDEFAULT', p.loc, 'no x-default alternate'));
    for (const a of alts) {
      const other = byUrl.get(norm(a.href, base));
      if (!other || other === p) continue;
      const back = (other._a?.alternates || []).some((b) => norm(b.href, base) === norm(p.loc, base));
      if (!back) out.push(I('error', 'HREFLANG_NOT_RECIPROCAL', p.loc, `${a.href} does not link back (alternates must be reciprocal)`));
    }
  }
  return out;
}

const typesOf = (n) => [].concat(n['@type'] || []).map(String);
const isOrg = (t) => ['Organization', 'Corporation', 'NGO', 'EmploymentAgency'].includes(t);

export function jsonldChecks(pages, rules, base) {
  const out = [];
  const seen = new Map(); // @id -> { sig, loc }
  for (const p of pages) {
    const nodes = p._a?.ldNodes || [];
    if (!nodes.length) continue;
    const types = [...new Set([...nodes.flatMap(typesOf), ...(p._a.ldTypesAll || [])])]; // nested nodes count for forbid and require
    if (rules.noCompetingOrgNodes) {
      const orgOnly = nodes.some((n) => typesOf(n).some(isOrg) && !typesOf(n).includes('LocalBusiness'));
      const lb = nodes.some((n) => typesOf(n).includes('LocalBusiness') && !typesOf(n).some(isOrg));
      if (orgOnly && lb) out.push(I('warn', 'COMPETING_ORG_NODES', p.loc, 'an Organization node and a separate LocalBusiness node describe the same entity: use one node with both types'));
    }
    for (const n of nodes) if (Array.isArray(n.sameAs) && n.sameAs.length === 0) out.push(I('warn', 'EMPTY_SAMEAS', p.loc, '"sameAs": [] claims the entity has no profiles; omit the key instead'));
    for (const t of rules.forbidTypes || []) if (types.includes(t)) out.push(I('error', 'FORBIDDEN_JSONLD_TYPE', p.loc, `JSON-LD type "${t}" is forbidden by your rules`));
    for (const r of rules.requireTypes || []) {
      if (new URL(p.loc).pathname.startsWith(r.pathPrefix) && !r.types.some((t) => types.includes(t))) out.push(I('warn', 'MISSING_JSONLD_TYPE', p.loc, `expected one of ${r.types.join(', ')} under ${r.pathPrefix}`));
    }
    for (const n of nodes) {
      if (!n['@id']) continue;
      const id = norm(n['@id'], base) + (String(n['@id']).includes('#') ? '#' + String(n['@id']).split('#')[1] : '');
      const sig = typesOf(n).sort().join('+'); // types only: a localised name on a multilingual site is not a conflict
      const prev = seen.get(id);
      if (prev && prev.sig !== sig) out.push(I('warn', 'JSONLD_ID_CONFLICT', p.loc, `@id ${n['@id']} describes "${sig}" here but "${prev.sig}" on ${prev.loc}: one @id, one entity`));
      else if (!prev) seen.set(id, { sig, loc: p.loc });
    }
  }
  return out;
}

export function perfChecks(p, htmlBytes, rules) {
  const out = [];
  const a = p;
  if (htmlBytes > rules.maxHtmlBytes) out.push(I('warn', 'HTML_HEAVY', a.loc, `${Math.round(htmlBytes / 1024)} KB of HTML (budget ${Math.round(rules.maxHtmlBytes / 1024)} KB)`));
  if (a._a.blockingScripts) out.push(I('warn', 'BLOCKING_SCRIPTS', a.loc, `${a._a.blockingScripts} script(s) in <head> without async or defer`));
  if (a._a.imgNoDims) out.push(I('warn', 'IMG_NO_DIMENSIONS', a.loc, `${a._a.imgNoDims} <img> without width and height (layout shift)`));
  return out;
}
