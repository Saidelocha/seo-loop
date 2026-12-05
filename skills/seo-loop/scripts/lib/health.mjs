// The report card (pillar 13): pure functions, no network, no file. health.mjs reads what the other scripts wrote and
// hands it here as "sources". Each pillar gets a colour from its own findings only: red (an error), amber (a warning, or
// partly measured), green (nothing above info, every source read, complete and fresh), grey (not measured).
// A pillar that was not measured is never green, a partly measured or stale one never green. No overall score.
import { wordsOf, wordHit, fold, safe, norm } from './html.mjs';
import { verdictOf } from './judge.mjs';

export const PILLARS = {
  1: 'Crawl and indexation', 2: 'On-page', 3: 'Performance', 4: 'Technical hygiene', 5: 'Structured data', 6: 'International',
  7: 'Images', 8: 'Keywords and demand', 9: 'Rankings', 10: 'Content quality', 11: 'AI search', 12: 'Off-page', 0: 'Your own checks',
};
// Every source whose checks land on a pillar. Measured = all of them read; some of them = partly measured.
export const MEASURED_BY = {
  1: ['audit'], 2: ['audit'], 3: ['psi', 'audit'], 4: ['audit'], 5: ['audit'], 6: ['audit'], 7: ['audit'], 8: ['keywords', 'audit'],
  9: ['rank'], 10: ['content'], 11: ['content', 'audit'], 12: ['links'], 0: ['audit'],
};
// Info findings that say a check did not run, or ran on part of the site: the pillar is partly measured, never green.
export const PARTIAL = new Set(['TRUNCATED', 'TRUNCATED_SITEMAP_INDEX', 'LINK_CHECKS_TRUNCATED', 'IMG_CHECKS_TRUNCATED', 'ORPHANS_NOT_CHECKED',
  'HSTS_NOT_CHECKED', 'LINKS_UNCHECKED', 'IMG_WEIGHT_UNKNOWN', 'HTTP_PROBE_FAILED', 'PSI_NOT_MEASURED', 'GSC_LINKS_FAILED', 'GSC_LINKS_PARTIAL', 'GSC_QUERIES_PARTIAL', 'CUSTOM_CHECKS_SKIPPED',
  'LOW_VOLUME', 'ROBOTS_DISALLOWED', 'ROBOTS_DISALLOWED_REDIRECT', 'LINKS_ROBOTS_DISALLOWED', 'NOT_CHECKED', 'SUBSITEMAP_UNREADABLE', 'KEYWORD_TARGETS_NOT_CHECKED']);
// Of those, the ones that cut the whole source short: every pillar the source feeds is partly measured.
const SOURCE_WIDE = new Set(['TRUNCATED', 'TRUNCATED_SITEMAP_INDEX', 'SUBSITEMAP_UNREADABLE']);
const MAP = [
  [/^HTTP_(NOT_|PROBE|REDIRECT_)|^(NOT_HTTPS|HSTS_|NO_COMPRESSION|VIEWPORT_|MIXED_CONTENT)/, 4],
  [/^(HTTP|ROBOTS_|SUBSITEMAP_|TRUNCATED|LASTMOD_|NOINDEX_|REDIRECT_|OFF_ORIGIN|CANONICAL_|ORPHAN|BROKEN_INTERNAL|LINK_(CHECKS|REDIRECT|TO_)|LINKS_|FEW_INTERNAL|NO_ANSWER)/, 1],
  [/^(TITLE_|DESC_|H1_|NEAR_DUPLICATE|DUP_|THIN)/, 2],
  [/^(HTML_HEAVY|BLOCKING_SCRIPTS|PSI_)/, 3],
  [/^(JSONLD_|MISSING_JSONLD|FORBIDDEN_JSONLD|EMPTY_SAMEAS|COMPETING_ORG)/, 5],
  [/^HREFLANG_/, 6],
  [/^IMG_/, 7],
  [/^(KEYWORD_|TARGETS_)/, 8],
  [/^(TARGET_NOT_SEEN|RANK_|LOW_VOLUME|GSC_QUERIES_)/, 9],
  [/^(BYLINE_|AUTHOR_|DATE_|SOURCES_|NOT_CHECKED|ARTICLES_NONE)/, 10],
  [/^(AI_|LEAD_|ENTITY_|HEADLINE_)/, 11],
  [/^(LINK_LOST|GSC_LINKS_)/, 12],
];
export function pillarOf(i) {
  if (Number.isInteger(i.pillar) && Object.hasOwn(PILLARS, i.pillar)) return i.pillar; // a custom check may say where it belongs
  if (i.code === 'JUDGE_REFUSED') return /^(LEAD_ANSWERS|ENTITY_SAME)\b/.test(i.check || i.msg || '') ? 11 : 10;
  for (const [re, n] of MAP) if (re.test(i.code)) return n;
  return 0;
}

// Rough priors, not measurements: impact and effort from 1 to 3. The owner can override them in rules.actionWeights.
const W = {
  NOINDEX_IN_SITEMAP: [3, 1], ROBOTS_MISSING: [3, 1], SUBSITEMAP_UNREADABLE: [3, 1], CANONICAL_MISMATCH: [3, 1], HTTP: [3, 1],
  AI_SEARCH_BLOCKED: [3, 1], TITLE_MISSING: [3, 1], HTTP_NOT_REDIRECTED: [3, 1], VIEWPORT_MISSING: [3, 1], NOT_HTTPS: [3, 2],
  CANONICAL_MISSING: [2, 1], BROKEN_INTERNAL_LINK: [2, 1], ORPHAN_PAGE: [2, 1], REDIRECT_IN_SITEMAP: [2, 1], DESC_MISSING: [2, 1],
  H1_COUNT: [2, 1], DUP_TITLE: [2, 1], DUP_DESCRIPTION: [2, 1], JSONLD_INVALID: [2, 1], NO_COMPRESSION: [2, 1], MIXED_CONTENT: [2, 1],
  KEYWORD_NOT_IN_TITLE_H1: [2, 1], KEYWORD_PAGE_NOT_IN_SITEMAP: [2, 1], AUTHOR_NOT_VISIBLE: [2, 1], TARGETS_NONE: [3, 1],
  NEAR_DUPLICATE: [3, 3], PSI_PERFORMANCE: [2, 3], PSI_FIELD: [3, 3], SOURCES_NONE: [2, 2], LEAD_MISSING: [2, 2], JUDGE_REFUSED: [2, 2],
  IMG_HEAVY: [2, 2], TARGET_NOT_SEEN: [2, 3], RANK_DROP: [2, 2], LINK_LOST: [2, 2], THIN: [2, 3],
  TITLE_LENGTH: [1, 1], DESC_LENGTH: [1, 1], HSTS_MISSING: [1, 1], IMG_NO_ALT: [1, 1], IMG_NO_DIMENSIONS: [1, 1],
};
export const weightOf = (code, sev, custom = {}) => {
  const c = Object.hasOwn(custom, code) ? custom[code] : null;
  if (Array.isArray(c) && c.length === 2 && c.every((n) => Number.isFinite(n) && n > 0)) return c;
  return Object.hasOwn(W, code) ? W[code] : sev === 'error' ? [2, 2] : [1, 2];
};

const F = (severity, code, url, msg, extra = {}) => ({ severity, code, url, msg, ...extra });
const num = Number.isFinite;

// Findings that no script wrote as findings: PageSpeed scores, Search Console positions, lost backlinks, missing targets.
export function psiFindings(psi) {
  const out = [];
  for (const r of psi.results || []) {
    if (!r?.ok) {
      out.push(F('info', 'PSI_NOT_MEASURED', r?.url || '', `${r?.strategy}: ${r?.error} (not measured, not zero)`));
      continue;
    }
    const s = r.scores?.performance;
    if (num(s) && s < 90) out.push(F(s < 50 ? 'error' : 'warn', 'PSI_PERFORMANCE', r.url, `${r.strategy}: Lighthouse performance ${s}${r.warnings?.length ? ' (run warning: doubtful)' : ''}`));
    for (const [k, m] of Object.entries(r.field?.metrics || {}))
      if (m?.verdict === 'poor' || m?.verdict === 'needs improvement') out.push(F(m.verdict === 'poor' ? 'error' : 'warn', 'PSI_FIELD', r.url, `${r.strategy}: real-user ${k} ${m.p75}${m.unit || ''} (${m.verdict})`));
  }
  return out;
}

const hit = (words, q) => words.length > 0 && words.every((w) => wordHit(wordsOf(q), w));
// A position of 0 or a missing one is "unknown", never a rank: no drop is computed from it.
const pos = (x) => (num(x?.pos) && x.pos >= 1 ? x.pos : null);
export function rankFindings(cur, prev, targets = []) {
  const out = [];
  const qs = Array.isArray(cur.queries) ? cur.queries : [];
  const total = qs.reduce((s, x) => s + (num(x.impr) ? x.impr : 0), 0);
  if (total < 200) out.push(F('info', 'LOW_VOLUME', '', `${total} impressions in the export: positions are noise, read trends over 4 weeks`));
  for (const t of targets.filter((x) => x?.status === 'live' && x.query))
    if (!qs.some((x) => hit(wordsOf(t.query), String(x.q)))) out.push(F('warn', 'TARGET_NOT_SEEN', t.page || '', `"${t.query}": no impression in this export`));
  if (prev) {
    const before = new Map((prev.queries || []).map((x) => [fold(String(x.q)), x]));
    for (const x of qs) {
      const b = before.get(fold(String(x.q)));
      if (b && x.impr >= 10 && pos(x) && pos(b) && pos(x) - pos(b) >= 5) out.push(F('warn', 'RANK_DROP', '', `"${x.q}": position ${pos(b).toFixed(1)} to ${pos(x).toFixed(1)} (${x.impr} impressions)`, { query: x.q }));
    }
  }
  return out;
}

// Google can rank a query on another page than the one keywords.json names for it (the home page instead of the country
// page, say). Search Console rows split by page (COLLECT.md) show which page earned the impressions; a row without a
// page says nothing, so nothing is reported from it. Queries are matched whole, case and spaces ignored, accents kept.
const qKey = (s) => String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
export function servedPageFindings(rows, targets = [], base) {
  const out = [];
  for (const t of targets.filter((x) => x?.status === 'live' && x.query && x.page)) {
    const want = norm(t.page, base);
    const by = new Map();
    for (const r of Array.isArray(rows) ? rows : [])
      if (typeof r?.page === 'string' && typeof r.query === 'string' && qKey(r.query) === qKey(t.query) && num(r.impressions) && r.impressions > 0) {
        const p = norm(r.page, base);
        by.set(p, (by.get(p) || 0) + r.impressions);
      }
    if (!by.size) continue;
    const [top, impr] = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    const own = by.get(want) || 0;
    if (top !== want && impr > own)
      out.push(F('warn', 'RANK_WRONG_PAGE', t.page, `"${safe(t.query, 120)}": Search Console shows ${safe(top, 200)} (${impr} impressions), not the target ${safe(want, 200)} (${own}). Link the target from the page Google picked, or make that page the target`, { query: t.query }));
  }
  return out;
}

export function linkFindings(backlinks) {
  return (backlinks.targets || []).filter((t) => /no longer found/.test(t?.note || '')).map((t) => F('warn', 'LINK_LOST', t.linkUrl || t.url || '', `${t.name}: ${t.note}`));
}

// A date the card can trust: ISO 8601, not in the future (a day of grace for time zones).
export const dateOk = (s, now) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(s) && Date.parse(s) <= now + 86400000;

// sources: { name: { ok, at, error?, issues: [...] } }; judge: { items, verdicts }; opts: { now, maxAgeDays, weights, top }
export function card(sources, { judge = null, now = Date.now(), maxAgeDays = 35, weights = {}, top = 5 } = {}) {
  const findings = [];
  for (const [name, s] of Object.entries(sources))
    if (s.ok) for (const i of s.issues || []) findings.push({ ...i, source: name, pillar: pillarOf(i), key: `${i.code}|${i.url || ''}` });
  const stale = (s) => (!dateOk(s.at, now) ? 'date unknown or invalid' : now - Date.parse(s.at) > maxAgeDays * 86400000 ? `measured ${s.at.slice(0, 10)}, older than ${maxAgeDays} days` : null);
  // Judge: an item with no answer is "not asked", an answer between the thresholds "unverified": neither is a pass.
  const judged = {};
  if (judge && sources.content?.ok) {
    const byId = new Map((judge.verdicts || []).map((v) => [v.id, ['accept', 'refuse', 'unverified'].includes(v.verdict) ? v.verdict : verdictOf(v.p)]));
    for (const n of [10, 11]) {
      const mine = (judge.items || []).filter((it) => it.pillar === n);
      if (!mine.length) continue;
      const c = { accept: 0, refuse: 0, unverified: 0, 'not asked': 0 };
      for (const it of mine) c[byId.get(it.id) || 'not asked'] += 1;
      judged[n] = c;
    }
  }
  const pillars = {};
  for (const n of Object.keys(PILLARS).map(Number)) {
    const own = findings.filter((f) => f.pillar === n);
    if (n === 0 && !own.length) continue;
    const need = MEASURED_BY[n];
    const read = need.filter((s) => sources[s]?.ok);
    const errors = own.filter((f) => f.severity === 'error').length;
    const warnings = own.filter((f) => f.severity === 'warn').length;
    let colour = errors ? 'red' : warnings ? 'amber' : 'green';
    const notes = [];
    const partial = [];
    for (const s of need.filter((x) => !sources[x]?.ok)) notes.push(sources[s] ? `${s} not measured: ${sources[s].error || 'unreadable'}` : `no ${s} data`);
    if (!read.length) {
      if (colour === 'green') colour = 'grey';
      else notes.push('findings from other sources only');
    } else if (read.length < need.length && colour === 'green') colour = 'amber'; // the missing source is named in the notes
    for (const s of read) {
      const why = stale(sources[s]);
      if (why) partial.push(`${s} stale (${why})`);
      const cut = [...new Set((sources[s].issues || []).filter((i) => SOURCE_WIDE.has(i.code)).map((i) => i.code))];
      if (cut.length) partial.push(`${s} cut short (${cut.join(', ')})`);
    }
    const gaps = [...new Set(own.filter((f) => PARTIAL.has(f.code)).map((f) => f.code))];
    if (gaps.length) partial.push(`checks not run or cut short: ${gaps.join(', ')}`);
    const j = judged[n];
    if (j) {
      if (j['not asked'] || j.unverified) partial.push(`judge: ${j['not asked']} not asked, ${j.unverified} unverified (council.md)`);
      if (j.refuse && !own.some((f) => f.code === 'JUDGE_REFUSED')) colour = colour === 'red' ? 'red' : 'amber';
    }
    if (read.length && partial.length) {
      notes.push(`partly measured: ${partial.join('; ')}`);
      if (colour === 'green') colour = 'amber';
    }
    // "complete": read from every source, fresh, no check cut short. Only a complete pillar can show a finding as fixed.
    pillars[n] = { name: PILLARS[n], colour, measured: read.length === need.length, complete: read.length === need.length && !partial.length, read, errors, warnings, info: own.length - errors - warnings, notes, ...(j ? { judge: j } : {}) };
  }
  // Actions: one per code, best impact over effort first; errors before warnings on a tie, then the most pages.
  const groups = new Map();
  for (const f of findings.filter((x) => x.severity === 'error' || x.severity === 'warn')) {
    const g = groups.get(f.code) || { code: f.code, pillar: f.pillar, severity: f.severity, urls: [], msg: f.msg };
    if (f.severity === 'error') g.severity = 'error';
    g.urls.push(f.url);
    groups.set(f.code, g);
  }
  const actions = [...groups.values()]
    .map((g) => {
      const [impact, effort] = weightOf(g.code, g.severity, weights);
      return { ...g, count: g.urls.length, impact, effort, score: Math.round((impact / effort) * 100) / 100 };
    })
    .sort((a, b) => b.score - a.score || (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || b.count - a.count || (a.code < b.code ? -1 : 1))
    .slice(0, top);
  return { pillars, findings, actions };
}

// The council (council.md) is "run" only when each of the three verifiers reported once, with a result, after the newest
// measurement. "could not run" is a report, not a run: the verdict stays withheld.
const ROLES = ['facts', 'reproduction', 'refutation'];
const RESULTS = ['confirmed', 'refuted', 'fixed', 'unverified', 'could not run'];
export function councilStatus(council, sources, now = Date.now()) {
  if (!council || typeof council !== 'object') return { status: 'not run', detail: 'no council.json' };
  const v = Array.isArray(council.verifiers) ? council.verifiers : [];
  const bad = ROLES.filter((r) => v.filter((x) => x?.role === r).length !== 1 || !RESULTS.includes(v.find((x) => x?.role === r).result));
  if (bad.length) return { status: 'not run', detail: `council.json: ${bad.join(', ')} missing, repeated or without a known result` };
  if (!dateOk(council.at, now)) return { status: 'not run', detail: 'council.json: date missing, invalid or in the future' };
  const results = Object.fromEntries(ROLES.map((r) => [r, v.find((x) => x.role === r).result]));
  const notRun = ROLES.filter((r) => results[r] === 'could not run');
  if (notRun.length) return { status: 'incomplete', detail: `${notRun.join(', ')} could not run` };
  const read = Object.entries(sources).filter(([, s]) => s.ok);
  const undated = read.filter(([, s]) => !dateOk(s.at, now)).map(([n]) => n);
  if (undated.length) return { status: 'stale', detail: `cannot tell if the council saw the latest ${undated.join(', ')}: no valid date` };
  const newest = Math.max(0, ...read.map(([, s]) => Date.parse(s.at)));
  if (Date.parse(council.at) < newest) return { status: 'stale', detail: `council ran ${council.at.slice(0, 10)}, before the newest measurement: run it again` };
  return { status: 'run', at: council.at.slice(0, 10), results, detail: ROLES.map((r) => `${r}: ${results[r]}`).join(', ') };
}

// What changed since the previous card. A finding counts as fixed only if its pillar was complete both times and its
// own source was read both times: a check that did not run has not been fixed, it has not been looked at.
export function diff(prev, cur, max = 10) {
  if (!prev) return { first: true, lines: ['First card: nothing to compare.'] };
  const lines = [];
  for (const [n, p] of Object.entries(cur.pillars)) {
    const o = prev.pillars?.[n];
    if (o && o.colour !== p.colour) lines.push(`${n} ${p.name}: ${o.colour} -> ${p.colour}`);
    if (!o) lines.push(`${n} ${p.name}: new on the card (${p.colour})`);
  }
  const ok = (c, f) => c.pillars?.[f.pillar]?.complete && (!f.source || (c.pillars[f.pillar].read || []).includes(f.source));
  const keys = (c) => new Map((c.findings || []).filter((f) => f.severity !== 'info').map((f) => [f.key, f]));
  const a = keys(prev);
  const b = keys(cur);
  const added = [...b.values()].filter((f) => !a.has(f.key));
  const fixed = [...a.values()].filter((f) => !b.has(f.key) && ok(prev, f) && ok(cur, f));
  const unknown = [...a.values()].filter((f) => !b.has(f.key) && !(ok(prev, f) && ok(cur, f)));
  const list = (sign, arr) => {
    for (const f of arr.slice(0, max)) lines.push(`${sign} ${f.severity} ${f.code} ${f.url || ''}`.trim());
    if (arr.length > max) lines.push(`${sign} ... +${arr.length - max}`);
  };
  list('+', added);
  list('-', fixed);
  if (unknown.length) lines.push(`${unknown.length} earlier finding(s) not seen this time on a pillar not fully measured: unknown, not fixed`);
  if (!lines.length) lines.push('No change.');
  return { first: false, added: added.length, fixed: fixed.length, unknown: unknown.length, lines: lines.map((l) => safe(l, 300)) };
}
