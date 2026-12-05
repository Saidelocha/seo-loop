// Monthly research sheets (brief 0.6, phase 4): the queries with real demand that no target page serves, and the target pages
// within reach of page 1. Pure, deterministic: every figure comes from Search Console, nothing is invented.
import { MIN_IMPRESSIONS } from './actions.mjs';

const key = (s) => String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
export function researchOf({ queries = [], targets = [], min = MIN_IMPRESSIONS, max = 20 }) {
  const m = Number.isFinite(min) && min > 0 ? min : MIN_IMPRESSIONS;
  const byQuery = new Map(targets.filter((t) => t && typeof t.query === 'string').map((t) => [key(t.query), t]));
  const fiches = [];
  for (const x of queries) {
    if (!x || typeof x.q !== 'string' || !(x.impr >= m)) continue;
    const t = byQuery.get(key(x.q));
    const pos = Number.isFinite(x.pos) ? x.pos : null;
    const at = `${x.impr} impressions${pos === null ? '' : ` at position ${pos.toFixed(1)}`}`;
    if (!t) fiches.push({ kind: 'no-page', query: x.q, impr: x.impr, pos, why: `${at}, and no target page: a page idea`, proposal: 'planned page (an article draft)' });
    else if (pos !== null && pos >= 8 && pos <= 20) fiches.push({ kind: 'near-page-1', query: x.q, page: t.page || null, impr: x.impr, pos, why: `${at}: within reach of page 1`, proposal: 'add a fact that belongs to the page, link to it from a strong page' });
  }
  return fiches.sort((a, b) => b.impr - a.impr || (a.query < b.query ? -1 : 1)).slice(0, max);
}
