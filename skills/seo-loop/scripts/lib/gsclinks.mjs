// Pillar 12: the Search Console Links report, read in the user's own browser (COLLECT.md, source 2) and saved as
// `collected/gsc-links-<date>.json`. This file only READS that JSON: no network.
//
// What Google says about the report (Search Console Help 9049606, read 2026-12-03): it "shows a sample" of links;
// tables are limited to 1,000 rows; it "doesn't specify if a link is marked as nofollow"; duplicate links are combined,
// your pages are grouped by canonical URL, linking sites by root domain (www, m. and other subdomains removed).
// Consequences written into the reader: a site or page that is not listed is NOT proof of no link; a listed site is not
// proof of a followed link; a failed collection is refused, never read as zero.
import { safe } from './html.mjs';
import { sameSite } from './http.mjs';

// Column names as the report's full views show them, read on a real Domain property on 2026-12-03:
//   Top linked pages (external): "Target page", "Incoming links", "Linking sites"   -> page, links, sites
//   Top linking sites:           "Site", "Linking pages", "Target pages"             -> site, linkingPages, targetPages
// (the summary card shows one number per site: the linking pages, not a count of links). The internal and text full
// views were not read that day: their single summary number is kept as `links`.
export const TABLES = {
  'external-pages': { key: 'page', nums: ['links', 'sites'] }, // Top linked pages (external)
  'external-sites': { key: 'site', nums: ['linkingPages', 'targetPages'] }, // Top linking sites
  'external-text': { key: 'text', nums: [] }, // Top linking text
  'internal-pages': { key: 'page', nums: ['links'] }, // Internal links, top linked pages
};
const CAP = 1000; // rows per table in the interface (Help 9049606)
const isCount = (v) => Number.isInteger(v) && v >= 0;
const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return String(u || '').toLowerCase().replace(/^www\./, '').replace(/\/.*$/, '');
  }
};

// Returns { ok, refused, warnings, rows, rejected, tables } where tables maps a table name to its accepted rows.
export function readLinks(data, base) {
  const out = { ok: false, refused: '', warnings: [], rows: 0, rejected: 0, tables: {} };
  if (!data || typeof data !== 'object') return { ...out, refused: 'not a JSON object' };
  if (data.source !== 'search-console' || data.kind !== 'links') return { ...out, refused: `source/kind is ${safe(data.source, 40)}/${safe(data.kind, 40)}, expected search-console/links` };
  if (data.status === 'failed') return { ...out, refused: `collection failed: ${safe(data.error || 'no reason given', 200)}` };
  if (!['ok', 'partial'].includes(data.status)) return { ...out, refused: `unknown status "${safe(data.status, 40)}"` };
  if (!Array.isArray(data.rows)) return { ...out, refused: 'no rows list' };
  if (!data.site) return { ...out, refused: 'no "site" in the file: cannot tell which property it was read from' };
  if (!base) return { ...out, refused: 'no site configured to compare the file with' };
  // A Domain property ("sc-domain:example.com") covers every subdomain; a URL-prefix property is one site.
  const domain = String(data.site || '').startsWith('sc-domain:') ? String(data.site).slice(10).toLowerCase().replace(/^www\./, '') : '';
  const own = (u) => (domain ? hostOf(u) === domain || hostOf(u).endsWith(`.${domain}`) : !base || sameSite(u, base));
  if (base && (domain ? !own(base) : data.site && !sameSite(data.site, base))) return { ...out, refused: `file is for ${safe(data.site, 80)}, not ${base}` };
  if (data.status === 'partial') out.warnings.push(`partial collection: ${safe(data.error || 'no reason given', 200)}`);
  if (data.method === 'screenshot' || data.unverified) out.warnings.push('read from a screenshot: every number is unverified');
  for (const r of data.rows) {
    const t = r && TABLES[r.table];
    // A key the table does not have (an old "links" on a site row) is a misread column: the row is rejected.
    const known = t && Object.keys(r).every((k) => ['table', t.key, ...t.nums].includes(k));
    const okRow = known && typeof r[t.key] === 'string' && r[t.key].trim() && t.nums.every((n) => r[n] === undefined || isCount(r[n])) && (t.key !== 'page' || own(r.page));
    if (!okRow) {
      out.rejected++;
      continue;
    }
    (out.tables[r.table] ||= []).push({ ...r, [t.key]: safe(r[t.key], 300) });
    out.rows++;
  }
  if (out.rejected) out.warnings.push(`${out.rejected} row(s) with the wrong shape rejected (not counted as zero)`);
  for (const [name, rows] of Object.entries(out.tables)) if (rows.length >= CAP) out.warnings.push(`${name}: ${rows.length} rows, the interface cap: the table is cut, more exist`);
  if (!out.rows) return { ...out, refused: 'no usable row' };
  return { ...out, ok: true };
}

// Cross-reference with backlinks.json. Google groups linking sites by root domain, so a target on blog.example.org is
// matched by the listed site example.org. A match says "Google has seen a link from that site", nothing more.
export function crossCheck(read, targets = []) {
  const sites = (read.tables['external-sites'] || []).map((r) => hostOf(r.site));
  const listed = (h) => sites.find((s) => h === s || h.endsWith(`.${s}`));
  const lines = [];
  for (const t of targets.filter((x) => ['sent', 'replied', 'live'].includes(x.status))) {
    const h = hostOf(t.linkUrl || t.url);
    const s = listed(h);
    if (s) lines.push({ id: t.id, state: t.status, seen: true, msg: `Google lists links from ${s}${t.status === 'live' ? '' : ' (backlinks.json says not live yet: run links.mjs verify)'}` });
    else lines.push({ id: t.id, state: t.status, seen: false, msg: `${h} not listed: the report is a sample${t.status === 'live' ? ' and lags; links.mjs verify found the link, trust the page' : ': not proof of no link'}` });
  }
  return lines;
}

export function summarise(read, top = 10) {
  const sort = (rows, k) => [...rows].sort((a, b) => (b[k] ?? -1) - (a[k] ?? -1));
  return {
    sites: sort(read.tables['external-sites'] || [], 'linkingPages').slice(0, top),
    pages: sort(read.tables['external-pages'] || [], 'links').slice(0, top),
    text: (read.tables['external-text'] || []).slice(0, top),
    internal: sort(read.tables['internal-pages'] || [], 'links').slice(0, top),
  };
}
