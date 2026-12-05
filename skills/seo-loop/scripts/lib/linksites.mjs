// "Off-page is green" used to mean "the links were read", not "the links are many". This counts the distinct sites that
// link to the site, from the live targets in backlinks.json and the "Top linking sites" table of the Search Console
// Links report, minus the site itself and the sites the owner listed in rules.ownSites. At or under rules.minLinkingSites
// (3 by default) it says so, as an info finding on pillar 12: the pillar is measured, and thin.
// Root domains are told apart by the last two labels (three under co.uk, com.au and the like): a heuristic, enough to
// stop one site with subdomains counting as several.
const SECOND = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);
const host = (u) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
};
export const rootOf = (u) => {
  const l = host(u).split('.').filter(Boolean);
  if (l.length <= 2) return l.join('.');
  return l.slice(l.length > 2 && l.at(-1).length === 2 && SECOND.has(l.at(-2)) ? -3 : -2).join('.');
};
export function fewSources(backlinks, gsc, site, { ownSites = [], min = 3 } = {}) {
  const own = new Set([rootOf(site), ...ownSites.map(rootOf)].filter(Boolean));
  const sites = new Set();
  for (const t of Array.isArray(backlinks?.targets) ? backlinks.targets : []) if (t?.status === 'live' || t?.linked === true) sites.add(rootOf(t.linkUrl || t.url || ''));
  for (const r of Array.isArray(gsc?.rows) ? gsc.rows : []) if (r?.table === 'external-sites' && typeof r.site === 'string') sites.add(rootOf(r.site));
  sites.delete('');
  for (const o of own) sites.delete(o);
  const n = sites.size;
  const finding = n > min ? null : { severity: 'info', code: 'LINK_FEW_SOURCES', url: '', pillar: 12, msg: `${n} site(s) link to you besides your own${n ? ` (${[...sites].sort().slice(0, 5).join(', ')})` : ''}: too few to call Off-page healthy` };
  return { n, finding };
}
