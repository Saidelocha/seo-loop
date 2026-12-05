// Keyword opportunities: the pure part of keywords.mjs (no file, no network), so the same inputs give the same output.
// See keywords.mjs for the formula; COLLECT.md for the shape of collected files.
import { norm, safe, wordHit, wordsOf } from './html.mjs';

const RELIABILITY = ['api', 'export', 'page-text', 'screenshot']; // most to least reliable (COLLECT.md)
const KINDS = ['queries', 'volumes', 'suggestions'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
// Merge key: lower case, accents KEPT (in Vietnamese "ca" and "cá" are two queries); folding is only for page fit.
const key = (s) => safe(s, 200).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

// One collected file -> { meta, rows, rejected }. A row that does not match the fixed shape is rejected and counted,
// never coerced: a missing volume is "unknown", not 0.
export function readCollected(json, file) {
  const meta = { file, source: safe(json?.source || '?', 40), kind: json?.kind, method: json?.method, status: json?.status, error: safe(json?.error || '', 200), rows: 0, rejected: 0 };
  if (!KINDS.includes(meta.kind)) return { meta: { ...meta, status: 'invalid', error: `kind must be one of ${KINDS.join(', ')}` }, rows: [] };
  if (!RELIABILITY.includes(meta.method)) return { meta: { ...meta, status: 'invalid', error: `method must be one of ${RELIABILITY.join(', ')}` }, rows: [] };
  if (!['ok', 'partial'].includes(meta.status)) return { meta: { ...meta, status: meta.status === 'failed' ? 'failed' : 'invalid' }, rows: [] };
  meta.unverified = meta.method === 'screenshot' || json.unverified === true;
  const days = json.period?.start && json.period?.end ? Math.round((Date.parse(json.period.end) - Date.parse(json.period.start)) / 864e5) + 1 : null;
  meta.periodDays = Number.isFinite(days) && days > 0 ? days : null;
  meta.periodEnd = meta.periodDays ? String(json.period.end) : '';
  const rows = [];
  for (const r of Array.isArray(json.rows) ? json.rows : []) {
    let row = null;
    if (meta.kind === 'queries' && typeof r?.query === 'string' && num(r.impressions) !== null) row = { k: key(r.query), text: safe(r.query, 120), impressions: r.impressions, clicks: num(r.clicks), position: num(r.position), page: typeof r.page === 'string' ? r.page : null };
    if (meta.kind === 'volumes' && typeof r?.keyword === 'string') {
      const lo = num(r.volumeMin);
      const hi = num(r.volumeMax);
      const v = num(r.volume) ?? (lo !== null && hi !== null && hi >= lo ? Math.round((lo + hi) / 2) : null);
      if (v !== null) row = { k: key(r.keyword), text: safe(r.keyword, 120), volume: v, range: num(r.volume) === null };
    }
    if (meta.kind === 'suggestions' && typeof r?.suggestion === 'string') row = { k: key(r.suggestion), text: safe(r.suggestion, 120) };
    if (row && row.k) rows.push(row);
    else meta.rejected++;
  }
  meta.rows = rows.length;
  return { meta, rows };
}

const rank = (m) => RELIABILITY.indexOf(m);
const isBing = (s) => Number(/bing/i.test(s || ''));
const fitOf = (q, words) => {
  const qw = wordsOf(q).filter((w) => w.length > 2);
  const use = qw.length ? qw : wordsOf(q);
  const joined = words.join(''); // "selftape" is found in a title that says "Self-tape"
  return use.length ? use.filter((w) => wordHit(words, w) || (w.length >= 6 && joined.includes(w))).length / use.length : 0;
};
const r2 = (x) => Math.round(x * 100) / 100;

// Pure merge, exported for the tests: same inputs, same output, byte for byte.
// `exclude`: phrases the owner rules out (keywords.json "exclude"), because the score cannot judge intent: on a real
// talent agency, "die casting southeast asia" (metal foundry) came first on shared words alone.
export function merge(collected, { targets = [], pages = [], base = 'https://x.invalid', exclude = [] } = {}) {
  const own = new Map();
  const vol = new Map();
  const ideas = new Map();
  const warnings = [];
  let queriesComplete = false;
  // Queries files oldest period first: for a query seen in several periods, the latest one wins.
  const end = (c) => (c.meta.kind === 'queries' ? c.meta.periodEnd || '' : '');
  for (const { meta, rows } of [...collected].sort((a, b) => (end(a) < end(b) ? -1 : end(a) > end(b) ? 1 : 0))) {
    if (meta.status !== 'ok' && meta.status !== 'partial') {
      warnings.push(`${meta.file}: ${meta.status}${meta.error ? ` (${meta.error})` : ''}: NOT used, its rows are not zeros`);
      continue;
    }
    if (meta.status === 'partial') warnings.push(`${meta.file}: partial collection: missing rows are unknown, not zero`);
    if (meta.rejected) warnings.push(`${meta.file}: ${meta.rejected} row(s) rejected (wrong shape)`);
    if (meta.unverified) warnings.push(`${meta.file}: read from a screenshot or marked unverified: its numbers are unverified`);
    if (meta.kind === 'queries' && !meta.periodDays) warnings.push(`${meta.file}: no period: impressions used as a monthly figure as they are`);
    if (meta.kind === 'queries' && meta.status === 'ok') queriesComplete = true;
    const fileOwn = new Map(); // one query can have one row per page: summed inside a file, never across files
    for (const r of rows) {
      if (meta.kind === 'queries') {
        const o = fileOwn.get(r.k) || { text: r.text, impressions: 0, posW: 0, posImpr: 0, pages: new Set(), unverified: meta.unverified, periodKnown: Boolean(meta.periodDays) };
        o.impressions += meta.periodDays ? (r.impressions * 30) / meta.periodDays : r.impressions;
        if (r.position !== null) (o.posW += r.position * r.impressions), (o.posImpr += r.impressions);
        if (r.page) o.pages.add(norm(r.page, base));
        fileOwn.set(r.k, o);
      } else if (meta.kind === 'volumes') {
        const prev = vol.get(r.k);
        const cmp = prev ? isBing(meta.source) - isBing(prev.source) || rank(meta.method) - rank(prev.method) || Number(r.range) - Number(prev.range) : -1;
        const better = cmp < 0;
        if (better) vol.set(r.k, { text: r.text, volume: r.volume, range: r.range, source: meta.source, method: meta.method, unverified: meta.unverified });
      } else if (!ideas.has(r.k)) ideas.set(r.k, r.text);
    }
    for (const [k, o] of fileOwn) own.set(k, o);
  }
  const mapped = new Map(targets.filter((t) => t.page).map((t) => [key(t.query), norm(t.page, base)]));
  // Pages known by their words (the audit) or only by their URL (keywords.json, Search Console): both can be the best page.
  const docs = new Map(pages.filter((p) => p.status === 200).map((p) => [norm(p.loc, base), wordsOf(`${p.title || ''} ${p.h1 || ''}`)]));
  for (const u of [...mapped.values(), ...[...own.values()].flatMap((o) => [...o.pages])].sort()) if (!docs.has(u)) docs.set(u, []);
  const strengthen = [];
  const newPages = [];
  const noDemand = [];
  const banned = exclude.map((x) => key(String(x))).filter(Boolean);
  const excluded = [];
  for (const k of [...new Set([...own.keys(), ...vol.keys(), ...ideas.keys()])].sort()) {
    if (banned.some((b) => k.includes(b))) {
      excluded.push(k);
      continue;
    }
    const o = own.get(k);
    const v = vol.get(k);
    const text = o?.text || v?.text || ideas.get(k);
    const demand = v ? v.volume : o ? Math.round(o.impressions) : null;
    const demandFrom = v ? (v.range ? `range middle (${v.source})` : `volume (${v.source})`) : o ? `own impressions${o.periodKnown ? '' : ', period unknown'}` : null;
    const position = o && o.posImpr ? r2(o.posW / o.posImpr) : null;
    const gapAssumed = position === null && !(queriesComplete || o);
    const gap = position === null ? 1 : r2(Math.min(1, Math.max(0, (position - 1) / 19)));
    let best = { url: null, fit: 0 };
    for (const [url, words] of docs) {
      let f = fitOf(text, words);
      if (o?.pages.has(url)) f = Math.max(f, 0.5);
      if (mapped.get(k) === url) f = Math.max(f, 0.75);
      f = r2(f);
      if (f > best.fit || (f === best.fit && f > 0 && url < best.url)) best = { url, fit: f };
    }
    const row = { query: text, demand, demandFrom, position, gap, gapAssumed, page: best.url, fit: best.fit, unverified: Boolean(o?.unverified || v?.unverified) };
    if (demand === null) noDemand.push(row);
    else if (best.fit >= 0.5) strengthen.push({ ...row, score: r2(demand * gap * best.fit) });
    else newPages.push({ ...row, page: null, score: r2(demand * gap) });
  }
  const byScore = (a, b) => b.score - a.score || (a.query < b.query ? -1 : 1);
  if (!queriesComplete) warnings.push('no complete Search Console table: positions of queries it does not show are unknown, their gap of 1 is assumed');
  return { strengthen: strengthen.sort(byScore), newPages: newPages.sort(byScore), noDemand, excluded, warnings };
}
