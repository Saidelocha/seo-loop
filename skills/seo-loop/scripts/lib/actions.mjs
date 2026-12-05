// The honest action list (brief 0.6, phase 1). Pure functions, no network, no file. It turns the card's findings, the
// judge's answers and the council's refutations into actions that say WHO acts, WHY (with the figure that proves it) and
// HOW RELIABLE the finding is, and it keeps the owner's earlier answers (decisions.json) so that a decided finding does
// not come back every month unless its measurement changed.
//   who:         claude (the run does it alone, on a branch), decide (the owner picks between options), owner (the owner does it)
//   reliability: signal (counted, enough volume), weak (under the project's volume threshold), unverified (a lone or
//                middling judge answer, an open refutation, no volume figure to judge it by)
import { createHash } from 'node:crypto';
import { safe } from './html.mjs';
import { weightOf } from './health.mjs';
import { t } from './i18n.mjs';

export const MIN_IMPRESSIONS = 200;
// Findings about one query: each is its own action, because the volume behind it differs from query to query.
const QUERY_CODES = new Set(['KEYWORD_NOT_IN_TITLE_H1', 'RANK_DROP', 'RANK_WRONG_PAGE']);
// The kinds of change LOOP.md lets the run make alone ("safe fixes"). Claude only when the project turned that class on.
const SAFE = new Set(['TITLE_MISSING', 'TITLE_LENGTH', 'DESC_MISSING', 'DESC_LENGTH', 'KEYWORD_PAGE_NOT_IN_SITEMAP', 'LASTMOD_MISSING', 'LASTMOD_FUTURE', 'CANONICAL_MISSING', 'HREFLANG_NO_SELF', 'VIEWPORT_MISSING', 'ROBOTS_NO_SITEMAP', 'IMG_NO_DIMENSIONS', 'IMG_NOT_LAZY', 'IMG_LAZY_ABOVE_FOLD', 'LINK_TO_REDIRECT', 'BROKEN_INTERNAL_LINK']);
// What only the owner can supply or change: a fact, a date, a source, hosting, a message to send.
const OWNER = /^(AUTHOR_|BYLINE_|SOURCES_|DATE_|LEAD_MISSING|LINK_LOST|PSI_|NOT_HTTPS|HSTS_|NO_COMPRESSION|HTML_HEAVY|BLOCKING_SCRIPTS|IMG_HEAVY|ROBOTS_MISSING|HTTP_NOT_REDIRECTED|MIXED_CONTENT)/;
const TIER = { signal: 0, unverified: 1, weak: 2 };
const qKey = (s) => String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
// A query finding is its own action: rank drops have no page, so the key alone would merge every query into one.
export const keyOf = (f) => (QUERY_CODES.has(f.code) && f.query ? `${f.code}|${f.query}|${f.url || ''}` : f.key);
const ids = (f) => [keyOf(f), f.judgeId, f.code].filter(Boolean); // most specific first
// What a "keep" on a judge question was taken on: the question still unverified. A later refusal is another measurement.
export const questionMeasure = (id) => createHash('sha256').update(`question|${id}|unverified`).digest('hex').slice(0, 12);
const day = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));

// A fingerprint of what a decision was taken on: the pages and the messages (which carry the figures).
export const measureOf = (fs) => createHash('sha256').update(JSON.stringify(fs.map((f) => [f.url || '', f.msg || '']).sort())).digest('hex').slice(0, 12);

// decisions.json: { "decisions": [{ id, answer, date, source, measure? }] }. id is a finding code ("TITLE_LENGTH"), one
// finding ("TITLE_LENGTH|https://site/a") or a judge question id. The newest entry for an id wins. A bad entry or file is
// ignored AND said: nothing is applied from it, so more is shown, never less.
export function parseRegister(json, err = null) {
  const notes = err ? [`decisions.json: ${err}: no decision applied, every finding is shown`] : [];
  if (json === null || json === undefined) return { entries: [], notes };
  if (!json || !Array.isArray(json.decisions)) return { entries: [], notes: [...notes, 'decisions.json: not a register ({ "decisions": [ ... ] }): no decision applied'] };
  const best = new Map();
  json.decisions.forEach((e, i) => {
    if (!e || typeof e.id !== 'string' || !e.id || typeof e.answer !== 'string' || typeof e.source !== 'string' || !day(e.date)) return void notes.push(`decisions.json: entry ${i + 1} ignored (needs id, answer, source and a date like 2026-12-05)`);
    if (!best.has(e.id) || e.date >= best.get(e.id).date) best.set(e.id, { id: e.id, answer: safe(e.answer, 300), date: e.date, source: safe(e.source, 120), ...(typeof e.measure === 'string' ? { measure: e.measure } : {}) });
  });
  return { entries: [...best.values()], notes };
}

// The owner answers: the register gets the answer, with the measurement it was taken on.
export function recordDecision(register, { id, answer, source, findings = [], now = Date.now() }) {
  const scope = findings.filter((f) => ids(f).includes(id));
  const entry = { id, answer, date: new Date(now).toISOString().slice(0, 10), source, ...(scope.length ? { measure: measureOf(scope) } : {}) };
  return { version: 1, decisions: [...(register?.decisions || []).filter((e) => e.id !== id), entry] };
}

const en = t('en');
const whoOf = (code, o) => (['claude', 'decide', 'owner'].includes(o.who?.[code]) ? o.who[code] : SAFE.has(code) ? (o.fixClasses?.includes(code) ? 'claude' : 'owner') : OWNER.test(code) ? 'owner' : 'decide');
const brokenBy = (council) => {
  const r = (council?.verifiers || []).find((v) => v?.role === 'refutation');
  return new Map((Array.isArray(r?.broke) ? r.broke : []).filter((b) => b && typeof b.id === 'string').map((b) => [b.id, { reason: safe(b.reason || 'no reason given', 200), out: b.status === 'refuted' }]));
};

// findings: the card's findings (with their source and extras); queries: [{ q, impr, pos }] from Search Console;
// judge: { items, verdicts }; council: council.json; register: parseRegister(); opts: { minImpressions, fixClasses, who, weights }
export function buildActions({ findings = [], queries = [], judge = null, council = null, register = { entries: [], notes: [] }, opts = {} }) {
  const min = Number.isFinite(opts.minImpressions) && opts.minImpressions > 0 ? opts.minImpressions : MIN_IMPRESSIONS;
  const vol = new Map(queries.filter((x) => x && typeof x.q === 'string').map((x) => [qKey(x.q), x]));
  const verdicts = new Map((judge?.verdicts || []).map((v) => [v.id, v]));
  const broke = brokenBy(council);
  const entries = new Map((register.entries || []).map((e) => [e.id, e]));
  const live = findings.filter((f) => f.severity === 'error' || f.severity === 'warn');
  const decided = new Map();
  const goQ = new Map(); // answered "go" on the page: leaves "to decide", waits for the run to prepare it (not a closed decision)
  const reopened = new Map();
  const groups = new Map();
  for (const f of live) {
    const cands = ids(f).map((i) => entries.get(i)).filter(Boolean);
    const holds = (c) => (c.measure ? c.measure === measureOf(live.filter((g) => ids(g).includes(c.id))) : !(f.judgeId && c.id === f.judgeId));
    const e = cands.find(holds);
    if (e) {
      const book = e.answer === 'go' && e.source === 'page' ? goQ : decided;
      const d = book.get(e.id) || { id: e.id, code: f.code, answer: e.answer, date: e.date, source: e.source, count: 0, measured: Boolean(e.measure) };
      d.count += 1;
      book.set(e.id, d);
      continue;
    }
    if (cands.length) reopened.set(f.code, cands[0]);
    const id = QUERY_CODES.has(f.code) ? keyOf(f) : f.judgeId || f.code;
    const g = groups.get(id) || { id, code: f.code, pillar: f.pillar, severity: f.severity, fs: [] };
    if (f.severity === 'error') g.severity = 'error';
    g.fs.push(f);
    groups.set(id, g);
  }
  const actions = [];
  const dropped = [];
  for (const g of groups.values()) {
    const f = g.fs[0];
    const [impact, effort] = weightOf(g.code, g.severity, opts.weights || {});
    let why = safe(g.fs.length > 1 ? `${g.fs.length} pages: ${f.msg}` : f.msg, 240);
    let reliability = 'signal';
    let key = 'script';
    let args = { source: f.source || 'audit' };
    if (f.judgeId) {
      const v = verdicts.get(f.judgeId);
      const n = Number.isInteger(v?.answers) ? v.answers : 1;
      if (v?.verdict === 'refuse' && n >= 2) [key, args] = ['judge-many', { n, p: v.p }];
      else [reliability, key, args] = ['unverified', 'judge-one', { p: v ? v.p : '?' }];
    } else if (QUERY_CODES.has(g.code) && f.query) {
      const x = vol.get(qKey(f.query));
      if (!x || !Number.isFinite(x.impr)) [reliability, key, args] = ['unverified', 'no-volume', {}];
      else {
        why = safe(`${f.msg}. Search Console: ${x.impr} impressions at position ${Number.isFinite(x.pos) ? x.pos.toFixed(1) : 'unknown'}.`, 300);
        [reliability, key, args] = [x.impr < min ? 'weak' : 'signal', x.impr < min ? 'under-min' : 'over-min', { impr: x.impr, min }];
      }
    }
    const b = broke.get(g.id) || broke.get(g.code);
    if (b?.out) {
      dropped.push({ id: g.id, code: g.code, reason: b.reason });
      continue;
    }
    if (b) [reliability, key, args] = ['unverified', 'open-refutation', { reason: b.reason }];
    const e = reopened.get(g.code);
    if (e) why = safe(`${why} (back: earlier answer "${e.answer}" of ${e.date}, the measurement changed)`, 400);
    actions.push({ id: g.id, kind: 'finding', code: g.code, pillar: g.pillar, severity: g.severity, who: whoOf(g.code, opts), why, reliability, reliabilityKey: key, reliabilityArgs: args, reliabilityWhy: en(`rel.${key}`, args), count: g.fs.length, urls: g.fs.map((x) => x.url), msg: f.msg, impact, effort, score: Math.round((impact / effort) * 100) / 100, ...(e ? { reopened: { answer: e.answer, date: e.date } } : {}) });
  }
  // A judge answer between 0.10 and 0.90 is a question for the owner, never a pass.
  const items = new Map((judge?.items || []).map((i) => [i.id, i]));
  for (const v of judge?.verdicts || []) {
    if (v.verdict !== 'unverified' || !items.has(v.id)) continue;
    const it = items.get(v.id);
    if (entries.has(v.id) && (!entries.get(v.id).measure || entries.get(v.id).measure === questionMeasure(v.id))) {
      const e = entries.get(v.id);
      (e.answer === 'go' && e.source === 'page' ? goQ : decided).set(v.id, { id: v.id, code: v.check, answer: e.answer, date: e.date, source: e.source, count: 1, measured: false });
      continue;
    }
    const n = Number.isInteger(v.answers) ? v.answers : 1;
    actions.push({ id: v.id, kind: 'question', code: v.check, pillar: it.pillar, severity: 'question', who: 'decide', reliability: 'unverified', qm: questionMeasure(v.id), reliabilityKey: 'question', reliabilityArgs: {}, reliabilityWhy: en('rel.question'), why: safe(`the judge answered ${Number.isFinite(v.p) ? v.p : 'with no single value'} (${n} answer${n > 1 ? 's' : ''}) to "${it.question}" for ${v.page}: not a pass, not a refusal`, 300), count: 1, urls: [v.page], msg: safe(it.question, 200), impact: 1, effort: 1, score: 1 });
  }
  const sev = (a) => (a.severity === 'error' ? 0 : 1);
  actions.sort((a, b) => TIER[a.reliability] - TIER[b.reliability] || b.score - a.score || sev(a) - sev(b) || b.count - a.count || (a.id < b.id ? -1 : 1));
  return { actions, decided: [...decided.values()], go: [...goQ.values()], dropped, notes: register.notes || [] };
}
