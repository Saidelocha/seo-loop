// Proposes target queries from what the site already shows: one query per page, at most one page per query.
// Pure function. It never writes keywords.json: the owner reads the proposal, keeps, edits or drops each line.
//   1. a page Search Console already shows for real queries: the query with the most demand x fit for that page
//      (demand 0 is a stray query seen once or twice: never a target);
//   2. a page with no such query: the first part of its title (else its h1), marked "from page text": no demand known;
//      titles are usually written for search, h1s often as a headline ("The role properly cast" is not a query);
//   3. queries with demand above 0 that no page fits: "planned", page null, only if they are truly the owner's business.
import { norm, wordsOf } from './html.mjs';

const SEPS = String.fromCodePoint(0x2013, 0x2014, 0xb7); // en dash, em dash, middle dot
const SPLIT = new RegExp(`\\s[|${SEPS}:-]\\s`);
// The words a page says it is about: the title before " | Brand" and before a subtitle after ":", else a short h1.
export function pageQuery(p) {
  const t = String(p.title || '').split(SPLIT)[0].split(/:\s/)[0].trim();
  const h1 = String(p.h1 || '').trim();
  const pick = wordsOf(t).length >= 2 ? t : h1 && wordsOf(h1).length <= 8 ? h1 : t;
  return pick ? pick.toLowerCase().replace(/[?!.]+$/, '').slice(0, 120) : '';
}
// Pages that answer no search: legal, contact, account. The owner can replace the pattern with rules.noTargetPaths.
export const NO_TARGET = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(legal|terms|privacy|cookies?|contact|imprint|impressum|mentions-legales|login|account|cart|checkout|search|404)(\/|$)/i;

export function proposeTargets(opps, pages, existing = [], base, { maxNew = 5, skip = NO_TARGET } = {}) {
  const taken = new Set(existing.filter((t) => t.page).map((t) => norm(t.page, base)));
  const usedQ = new Set(existing.map((t) => wordsOf(t.query).join(' ')));
  const out = [];
  const skipped = [];
  const live = pages.filter((p) => p.status === 200 && (p.title || p.h1)).sort((a, b) => (a.loc < b.loc ? -1 : 1));
  for (const p of live) {
    const url = norm(p.loc, base);
    if (taken.has(url)) continue;
    if (skip.test(new URL(url).pathname)) {
      skipped.push(new URL(url).pathname);
      continue;
    }
    const cands = (opps.strengthen || [])
      .filter((r) => r.page === url && !r.unverified && r.demand > 0 && !usedQ.has(wordsOf(r.query).join(' ')))
      .sort((a, b) => b.demand * b.fit - a.demand * a.fit || (a.query < b.query ? -1 : 1));
    const c = cands[0];
    if (c) {
      usedQ.add(wordsOf(c.query).join(' '));
      taken.add(url);
      out.push({ query: c.query, page: new URL(url).pathname, status: 'live', from: c.demandFrom, demand: c.demand, position: c.position, fit: c.fit });
      continue;
    }
    const q = pageQuery(p);
    if (!q || usedQ.has(wordsOf(q).join(' '))) continue;
    usedQ.add(wordsOf(q).join(' '));
    taken.add(url);
    out.push({ query: q, page: new URL(url).pathname, status: 'live', from: 'page text', demand: null, check: 'no demand known: measure it (COLLECT.md, Keyword Planner) before adopting it' });
  }
  for (const r of opps.newPages || []) {
    const k = wordsOf(r.query).join(' ');
    if (r.unverified || !(r.demand > 0) || !k || usedQ.has(k) || out.filter((x) => x.status === 'planned').length >= maxNew) continue;
    usedQ.add(k);
    out.push({ query: r.query, page: null, status: 'planned', from: r.demandFrom, demand: r.demand, check: 'no page fits: write one only if it is truly your business' });
  }
  return { targets: out, skipped };
}
