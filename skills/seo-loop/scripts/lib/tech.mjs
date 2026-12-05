// Phase 1 checks: technical hygiene, images, redirect chains, orphan pages, broken internal links.
// Pure functions take what the crawl already read; the two probe functions take a fetch function as an argument, so
// tests run them without a network. Every function returns a list of { severity, code, url, msg }.
// An unmeasured value is reported as unmeasured, never as a pass and never as zero.
import { safe } from './html.mjs';
import { sameSite } from './http.mjs';

const I = (severity, code, url, msg) => ({ severity, code, url, msg });
const chain = (r) => [...(r.hops || []).map((h) => `${h.url} (${h.status})`), r.url].join(' -> ');

// Site level: HTTPS, the http:// to https:// redirect, HSTS. `home` is the fetched home page, `probe` the response to
// the same URL over http:// (null when the site itself is on http).
export function siteHygiene(base, home, probe) {
  const out = [];
  if (!/^https:/i.test(base)) return [I('error', 'NOT_HTTPS', base, 'the site is served over http://: browsers mark it "not secure" and Google prefers https')];
  if (probe) {
    if ((probe.status === 0 || probe.status === 429 || probe.status >= 500) && !/^https:/i.test(probe.url)) out.push(I('info', 'HTTP_PROBE_FAILED', probe.url, `could not read the http:// version (${probe.error || `HTTP ${probe.status}`}): the redirect is NOT checked`));
    else if (!/^https:/i.test(probe.url)) out.push(I('error', 'HTTP_NOT_REDIRECTED', probe.url, `the http:// version answers ${probe.status} without moving to https://`));
    else {
      const first = probe.hops?.[0]?.status;
      if (first && ![301, 308].includes(first)) out.push(I('warn', 'HTTP_REDIRECT_TEMPORARY', base, `http:// moves to https:// with a ${first} (temporary); use 301 or 308`));
      if ((probe.hops || []).length > 1) out.push(I('warn', 'HTTP_REDIRECT_CHAIN', base, `${probe.hops.length} hops: ${chain(probe)}`));
    }
  }
  if (home && home.status === 200) {
    const hsts = home.headers?.hsts || '';
    const age = Number((hsts.match(/max-age\s*=\s*"?(\d+)/i) || [])[1] || 0);
    if (!hsts) out.push(I('warn', 'HSTS_MISSING', base, 'no Strict-Transport-Security header: a first visit can still be downgraded to http://'));
    else if (age < 15552000) out.push(I('info', 'HSTS_SHORT', base, `HSTS max-age is ${age} s (under 180 days)`));
  } else out.push(I('info', 'HSTS_NOT_CHECKED', base, `the home page could not be read (${home?.status ?? 'no answer'} ${home?.error || ''}): HSTS is NOT checked`));
  return out;
}

// Page level: viewport, compression, mixed content, redirect chain to reach the page.
export function pageHygiene(loc, r, a, rules) {
  const out = [];
  if (a.viewport === null) out.push(I('error', 'VIEWPORT_MISSING', loc, 'no <meta name="viewport">: the page is not mobile-friendly'));
  else if (!/width\s*=\s*device-width/i.test(a.viewport)) out.push(I('warn', 'VIEWPORT_NO_DEVICE_WIDTH', loc, `viewport is "${safe(a.viewport, 80)}" (expected width=device-width)`));
  const bytes = Buffer.byteLength(r.text || '');
  if (bytes >= rules.compressMinBytes && !/gzip|br|zstd|deflate/i.test(r.headers?.encoding || '')) out.push(I('warn', 'NO_COMPRESSION', loc, `${Math.round(bytes / 1024)} KB of HTML sent without gzip, brotli or zstd`));
  if (a.insecure.length) out.push(I('error', 'MIXED_CONTENT', loc, `${a.insecure.length} resource(s) over http:// on an https:// page, for example ${a.insecure[0]}`));
  if ((r.hops || []).length > 1) out.push(I('warn', 'REDIRECT_CHAIN', loc, `${r.hops.length} redirects before the page: ${chain(r)}`));
  return out;
}

// Images: weight and format from a HEAD request (same site only), lazy loading from the markup. The fold is not known
// without rendering: the first `eagerImages` images in document order are treated as above it, the rest as below.
export async function imageChecks(pages, head, rules, base) {
  const out = [];
  const seen = new Map(); // src -> probe result
  const offSite = new Set();
  for (const p of pages) {
    const imgs = (p._a?.images || []).filter((i) => i.src && !/^data:/i.test(i.src));
    imgs.forEach((img, k) => {
      if (k < rules.eagerImages && img.loading === 'lazy') out.push(I('warn', 'IMG_LAZY_ABOVE_FOLD', p.loc, `image ${k + 1} (${safe(img.src, 120)}) is loading="lazy" but probably visible at once: it delays the largest paint`));
      if (k >= rules.eagerImages && img.loading !== 'lazy') out.push(I('info', 'IMG_NOT_LAZY', p.loc, `image ${k + 1} (${safe(img.src, 120)}) has no loading="lazy" (assumed below the fold)`));
    });
    for (const img of imgs) if (!sameSite(img.src, base)) offSite.add(img.src);
    else if (!seen.has(img.src)) seen.set(img.src, { img, from: p.loc });
  }
  const list = [...seen.values()];
  if (list.length > rules.maxImageChecks) out.push(I('info', 'IMG_CHECKS_TRUNCATED', base, `${list.length} images, weighing the first ${rules.maxImageChecks}`));
  const probed = list.slice(0, rules.maxImageChecks);
  const results = await head(probed.map((x) => x.img.src));
  let unknown = 0;
  probed.forEach((x, k) => {
    const r = results[k];
    if (!r || (r.status !== 200 && r.status !== 206)) {
      // Only 404 and 410 prove a missing image; a 405 (HEAD refused), 403 or 5xx leaves the image unweighed, not broken.
      if (r && [404, 410].includes(r.status)) out.push(I('error', 'IMG_BROKEN', x.from, `${safe(x.img.src, 160)} answers ${r.status}`));
      else unknown++;
      return;
    }
    // Total size: Content-Range ("bytes 0-0/72346") of a one-byte answer, else Content-Length of a full one.
    const total = (r.headers?.range || '').match(/\/(\d+)\s*$/);
    const size = total ? Number(total[1]) : r.status === 200 && r.headers?.length ? Number(r.headers.length) : NaN;
    const type = (r.headers?.type || '').toLowerCase();
    if (!Number.isFinite(size)) unknown++;
    else if (size > rules.maxImageBytes) out.push(I('warn', 'IMG_HEAVY', x.from, `${safe(x.img.src, 160)}: ${Math.round(size / 1024)} KB (budget ${Math.round(rules.maxImageBytes / 1024)} KB)`));
    if (/image\/(jpeg|png|gif|bmp|tiff)/.test(type) && !x.img.picture) out.push(I('info', 'IMG_LEGACY_FORMAT', x.from, `${safe(x.img.src, 160)} is served as ${type} even to a browser that accepts webp and avif`));
  });
  if (unknown) out.push(I('info', 'IMG_WEIGHT_UNKNOWN', base, `${unknown} image(s) could not be weighed (no Content-Length, HEAD refused or unreachable): not checked`));
  if (offSite.size) out.push(I('info', 'IMG_OFF_SITE', base, `${offSite.size} image(s) on another host (CDN): not fetched, not weighed`));
  return out;
}

// Links between the audited pages: orphans (in the sitemap, linked from no other audited page) and broken internal links.
// Links are compared by path and query only: http://, https:// and "www." of the same site are one page, a trailing
// slash is ignored. `probe` fetches link targets that are not sitemap pages, at the URL the page actually links to.
// `crawl.complete` is false when the crawl was truncated or a sub-sitemap unreadable: orphans are then not decided.
// `crawl.unseen` counts sitemap pages not read (robots.txt, errors): an orphan verdict says they may link to it.
// Only 404 and 410 prove a broken link; any other failure leaves the link unchecked.
export async function linkChecks(pages, probe, rules, base, { complete = true, unseen = 0 } = {}) {
  const out = [];
  const rel = (u, withQuery = true) => {
    try {
      const x = new URL(u, base);
      return (x.pathname.replace(/\/+$/, '') || '/') + (withQuery ? x.search : '');
    } catch {
      return String(u);
    }
  };
  const ok = pages.filter((p) => p._a);
  const inbound = new Map(); // path + query -> { url as linked, from: set of source pages }
  for (const p of ok)
    for (const h of p._a.hrefs) {
      if (rel(h, false) === rel(p.loc, false)) continue; // a link to itself does not rescue a page
      const k = rel(h);
      if (!inbound.has(k)) inbound.set(k, { url: h, from: new Set() });
      inbound.get(k).from.add(p.loc);
    }
  const linked = new Set([...inbound.keys()].map((k) => rel(k, false)));
  const unread = unseen + pages.length - ok.length;
  if (!complete) out.push(I('info', 'ORPHANS_NOT_CHECKED', base, 'the crawl was truncated or a sub-sitemap was unreadable: orphan pages cannot be decided'));
  else
    for (const p of ok) {
      if (rel(p.loc, false) === '/' || linked.has(rel(p.loc, false)) || linked.has(rel(p.finalUrl || p.loc, false))) continue;
      out.push(I('warn', 'ORPHAN_PAGE', p.loc, `in the sitemap but linked from no other audited page (a page outside the sitemap may still link to it${unread ? `; ${unread} sitemap page(s) were not read and may link to it` : ''})`));
    }
  const known = new Map(pages.map((p) => [rel(p.loc), p]));
  const from = (k) => [...inbound.get(k).from].slice(0, 3).join(', ') + (inbound.get(k).from.size > 3 ? ', ...' : '');
  const proof = (s) => s === 404 || s === 410;
  const toProbe = [];
  for (const k of inbound.keys()) {
    const p = known.get(k);
    if (!p) toProbe.push(k);
    else if (proof(p.status)) out.push(I('error', 'BROKEN_INTERNAL_LINK', inbound.get(k).url, `answers ${p.status}, linked from ${from(k)}`));
  }
  if (toProbe.length > rules.maxLinkChecks) out.push(I('info', 'LINK_CHECKS_TRUNCATED', base, `${toProbe.length} linked URLs outside the sitemap, checking the first ${rules.maxLinkChecks}`));
  const list = toProbe.slice(0, rules.maxLinkChecks);
  const results = await probe(list.map((k) => inbound.get(k).url));
  let unchecked = 0;
  let gated = 0;
  list.forEach((k, i) => {
    const r = results[i] || { status: 0, error: 'NO_ANSWER' };
    const url = inbound.get(k).url;
    if (r.error === 'GATED') return void gated++; // disallowed by robots.txt: not ours to fetch
    if (proof(r.status)) out.push(I('error', 'BROKEN_INTERNAL_LINK', url, `answers ${r.status}, linked from ${from(k)}`));
    else if (r.status === 0 || r.status >= 400) unchecked++;
    else if ((r.hops || []).length > 1) out.push(I('warn', 'LINK_REDIRECT_CHAIN', url, `${r.hops.length} redirects (${chain(r)}), linked from ${from(k)}`));
    else if ((r.hops || []).length === 1) out.push(I('info', 'LINK_TO_REDIRECT', url, `redirects to ${r.url}; link to the final URL, from ${from(k)}`));
  });
  if (gated) out.push(I('info', 'LINKS_ROBOTS_DISALLOWED', base, `${gated} internal link target(s) disallowed by robots.txt: not checked`));
  if (unchecked) out.push(I('info', 'LINKS_UNCHECKED', base, `${unchecked} internal link target(s) could not be checked (timeout, refused, rate limited, server error, too large): not checked`));
  return out;
}
