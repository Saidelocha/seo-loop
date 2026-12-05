// Phase 1: technical hygiene, images, redirect chains, orphans, broken links. Unit tests first (no network), then one
// end-to-end audit of a fixture site on 127.0.0.1 that is built to fail every check once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { analyse } from '../skills/seo-loop/scripts/lib/html.mjs';
import { siteHygiene, pageHygiene, imageChecks, linkChecks } from '../skills/seo-loop/scripts/lib/tech.mjs';
import { DEFAULT_RULES as R } from '../skills/seo-loop/scripts/lib/config.mjs';

const codes = (list) => list.map((i) => i.code);
const B = 'https://e.com';

test('hygiene: http site, missing redirect, temporary redirect, chain, HSTS', () => {
  assert.deepEqual(codes(siteHygiene('http://e.com', null, null)), ['NOT_HTTPS']);
  const home = { status: 200, headers: { hsts: '' } };
  assert.ok(codes(siteHygiene(B, home, { status: 200, url: 'http://e.com/', hops: [] })).includes('HTTP_NOT_REDIRECTED'));
  const temp = siteHygiene(B, home, { status: 200, url: 'https://e.com/', hops: [{ url: 'http://e.com/', status: 302 }, { url: 'https://www.e.com/', status: 301 }] });
  assert.ok(codes(temp).includes('HTTP_REDIRECT_TEMPORARY') && codes(temp).includes('HTTP_REDIRECT_CHAIN') && codes(temp).includes('HSTS_MISSING'));
  const good = siteHygiene(B, { status: 200, headers: { hsts: 'max-age=63072000; includeSubDomains' } }, { status: 200, url: 'https://e.com/', hops: [{ url: 'http://e.com/', status: 301 }] });
  assert.deepEqual(good, []);
  assert.ok(codes(siteHygiene(B, { status: 200, headers: { hsts: 'max-age=300' } }, null)).includes('HSTS_SHORT'));
});

test('hygiene: a failed probe or an unread home page is "not checked", never a pass', () => {
  const r = siteHygiene(B, { status: 0, error: 'ETIMEDOUT' }, { status: 0, url: 'http://e.com/', error: 'ECONNREFUSED', hops: [] });
  assert.deepEqual(codes(r), ['HTTP_PROBE_FAILED', 'HSTS_NOT_CHECKED']);
  assert.deepEqual(codes(siteHygiene(B, null, { status: 503, url: 'http://e.com/', hops: [] })), ['HTTP_PROBE_FAILED', 'HSTS_NOT_CHECKED'], 'a 503 on http:// is not proof of a missing redirect');
});

test('page hygiene: viewport, compression, mixed content, redirect chain', () => {
  const html = `<html><head><link rel="stylesheet" href="http://cdn.e.com/a.css"></head><body><img src="http://e.com/i.png" alt=""><a href="http://other.com/">a plain link is fine</a>${'x'.repeat(2000)}</body></html>`;
  const a = analyse(html, B, `${B}/p`);
  const r = { text: html, headers: { encoding: '' }, hops: [{ url: `${B}/old`, status: 301 }, { url: `${B}/older`, status: 301 }], url: `${B}/p` };
  const c = codes(pageHygiene(`${B}/old`, r, a, R));
  assert.deepEqual(c.sort(), ['MIXED_CONTENT', 'NO_COMPRESSION', 'REDIRECT_CHAIN', 'VIEWPORT_MISSING']);
  assert.equal(a.insecure.length, 2, 'the stylesheet and the image, not the plain link');
  const fine = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${'x'.repeat(2000)}</body></html>`;
  assert.deepEqual(pageHygiene(B, { text: fine, headers: { encoding: 'br' }, hops: [] }, analyse(fine, B, B), R), []);
  const tricky = analyse('<script>var s = "<img src=\'http://e.com/x.png\'>";</script><img src="/a.png" srcset="/a.png 1x, http://e.com/a2.png 2x">', B, `${B}/p`);
  assert.deepEqual(tricky.insecure.length, 1, 'srcset counts; text inside a script does not');
  assert.equal(analyse('<img src="/a.jpg" srcset="/a.webp 1x">', B, B).images[0].picture, true, 'webp offered in the img srcset counts as modern');
  const onHttp = analyse('<img src="http://e.com/i.png">', 'http://e.com', 'http://e.com/');
  assert.equal(onHttp.insecure.length, 0, 'mixed content only exists on an https page');
});

test('images: lazy above the fold, not lazy below, heavy, legacy format, picture, unknown weight, off site', async () => {
  const html = `<img src="/hero.png" loading="lazy" alt=""><img src="/b.jpg" alt=""><img src="/c.jpg" alt=""><picture><source type="image/avif" srcset="/d.avif"><img src="/d.jpg" alt="" loading="lazy"></picture><img src="https://cdn.other.com/e.jpg" loading="lazy" alt=""><img src="/f.jpg" loading="lazy" alt=""><img src="/g.jpg" loading="lazy" alt=""><img src="/h.jpg" loading="lazy" alt=""><img src="/r.jpg" loading="lazy" alt="">`;
  const pages = [{ loc: `${B}/`, _a: analyse(html, B, `${B}/`) }];
  const heads = {
    [`${B}/hero.png`]: { status: 200, headers: { length: '500000', type: 'image/png' } },
    [`${B}/b.jpg`]: { status: 200, headers: { length: '1000', type: 'image/webp' } },
    [`${B}/c.jpg`]: { status: 200, headers: { length: '', type: 'image/jpeg' } },
    [`${B}/d.jpg`]: { status: 200, headers: { length: '1000', type: 'image/jpeg' } },
    [`${B}/f.jpg`]: { status: 0, error: 'ETIMEDOUT' },
    [`${B}/g.jpg`]: { status: 404, headers: {} },
    [`${B}/h.jpg`]: { status: 405, headers: {} },
    [`${B}/r.jpg`]: { status: 206, headers: { range: 'bytes 0-0/400000', length: '1', type: 'image/webp' } },
  };
  const asked = [];
  const out = await imageChecks(pages, async (urls) => urls.map((u) => (asked.push(u), heads[u])), R, B);
  const c = codes(out);
  assert.ok(c.includes('IMG_LAZY_ABOVE_FOLD'), 'the hero is lazy');
  assert.deepEqual(out.filter((i) => i.code === 'IMG_NOT_LAZY').map((i) => i.msg.split(' (')[1].split(')')[0]), [`${B}/b.jpg`, `${B}/c.jpg`], 'images 2 and 3 are below the fold without lazy');
  // Real shape (owner's site, anonymised, 2026-12-02): an eager full-screen hero, then lazy images far below. No alarm.
  const real = await imageChecks([{ loc: `${B}/`, _a: analyse('<img src="/hero.avif" alt=""><img src="/photo-01.webp" loading="lazy" alt="">', B, `${B}/`) }], async (u) => u.map(() => ({ status: 200, headers: { length: '1000', type: 'image/avif' } })), R, B);
  assert.ok(!real.some((i) => i.code === 'IMG_LAZY_ABOVE_FOLD'), 'a lazy image 2 is not an alarm');
  assert.ok(out.some((i) => i.code === 'IMG_HEAVY' && /hero/.test(i.msg)));
  assert.ok(out.some((i) => i.code === 'IMG_HEAVY' && /r\.jpg: 391 KB/.test(i.msg)), 'a one-byte answer gives the total size from Content-Range, not the 1 byte sent');
  assert.deepEqual(out.filter((i) => i.code === 'IMG_LEGACY_FORMAT').map((i) => i.msg.split(' ')[0]), [`${B}/hero.png`, `${B}/c.jpg`], 'd.jpg is in a <picture> with avif; b.jpg is negotiated to webp');
  assert.ok(out.some((i) => i.code === 'IMG_WEIGHT_UNKNOWN' && /^3 /.test(i.msg)), 'no Content-Length, a timeout and a refused HEAD are unknown, not light');
  assert.ok(!out.some((i) => i.code === 'IMG_BROKEN' && /h\.jpg/.test(i.msg)), 'a 405 to HEAD is not a broken image');
  assert.ok(out.some((i) => i.code === 'IMG_BROKEN' && /g\.jpg/.test(i.msg)));
  assert.ok(c.includes('IMG_OFF_SITE') && !asked.some((u) => u.includes('cdn.other.com')), 'another host is never requested');
});

test('links: orphans, broken links, redirects; truncated crawl does not decide orphans', async () => {
  const pg = (loc, body, status = 200) => ({ loc: B + loc, finalUrl: B + loc, status, _a: status === 200 ? analyse(body, B, B + loc) : undefined });
  const pages = [pg('/', '<a href="/a">a</a><a href="/missing">m</a><a href="/gone">g</a><a href="/moved#x">r</a>'), pg('/a', '<a href="/a">self</a><a href="/">home</a>'), pg('/lonely', '<a href="/">home</a><a href="/lonely">self</a>'), pg('/gone', '', 404)];
  const answers = { [`${B}/missing`]: { status: 404 }, [`${B}/moved`]: { status: 200, url: `${B}/new`, hops: [{ url: `${B}/moved`, status: 301 }] } };
  const asked = [];
  const out = await linkChecks(pages, async (urls) => urls.map((u) => (asked.push(u), answers[u])), R, B);
  assert.deepEqual(out.filter((i) => i.code === 'ORPHAN_PAGE').map((i) => i.url), [`${B}/lonely`], 'a self link does not rescue a page; the home page is never an orphan');
  assert.deepEqual(out.filter((i) => i.code === 'BROKEN_INTERNAL_LINK').map((i) => i.url).sort(), [`${B}/gone`, `${B}/missing`]);
  assert.ok(out.some((i) => i.code === 'LINK_TO_REDIRECT' && i.url === `${B}/moved`), 'the #fragment is dropped before probing');
  assert.deepEqual(asked.sort(), [`${B}/missing`, `${B}/moved`], 'sitemap pages are not fetched twice');
  const partial = await linkChecks(pages, async (urls) => urls.map((u) => answers[u]), R, B, { complete: false });
  assert.ok(codes(partial).includes('ORPHANS_NOT_CHECKED') && !codes(partial).includes('ORPHAN_PAGE'));
  const gated = await linkChecks(pages, async (urls) => urls.map(() => ({ status: 0, error: 'GATED' })), R, B);
  assert.ok(gated.some((i) => i.code === 'LINKS_ROBOTS_DISALLOWED' && /^2 /.test(i.msg)), 'targets robots.txt forbids are said to be unchecked');
  const unread = await linkChecks([...pages, { loc: `${B}/err`, status: 0 }], async (urls) => urls.map((u) => answers[u]), R, B);
  assert.match(unread.find((i) => i.code === 'ORPHAN_PAGE').msg, /were not read and may link to it/);
  // www., http:// and a trailing slash are the same page; the probe uses the URL as linked; only 404/410 is broken.
  const site = [pg('/', '<a href="http://www.e.com/about/">a</a><a href="/blog/">b</a><a href="/busy">c</a><a href="/private">d</a>'), pg('/about', '<a href="/">h</a>')];
  const seenUrls = [];
  const res = await linkChecks(site, async (urls) => urls.map((u) => (seenUrls.push(u), { [`${B}/blog/`]: { status: 200, hops: [] }, [`${B}/busy`]: { status: 503 }, [`${B}/private`]: { status: 403 } })[u]), R, B);
  assert.ok(!res.some((i) => i.code === 'ORPHAN_PAGE'), 'a link written as http://www. still reaches /about');
  assert.ok(seenUrls.includes(`${B}/blog/`) && !seenUrls.some((u) => u.includes('about')), 'probed as linked, with its slash; a sitemap page is not probed');
  assert.ok(!res.some((i) => i.code === 'BROKEN_INTERNAL_LINK'), '503 and 403 do not prove a broken link');
  assert.ok(res.some((i) => i.code === 'LINKS_UNCHECKED' && /^2 /.test(i.msg)));
  const sitemap503 = await linkChecks([pg('/', '<a href="/down">d</a>'), pg('/down', '', 503)], async () => [], R, B);
  assert.ok(!sitemap503.some((i) => i.code === 'BROKEN_INTERNAL_LINK'), 'a sitemap page answering 503 is not a broken link');
  const down = await linkChecks(pages, async (urls) => urls.map(() => ({ status: 0, error: 'ECONNRESET' })), R, B);
  assert.ok(down.some((i) => i.code === 'LINKS_UNCHECKED') && !down.some((i) => i.code === 'BROKEN_INTERNAL_LINK' && i.url.endsWith('/missing')), 'an unreachable target is unchecked, not broken');
});

// End to end on a fixture site.
const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
let server, host;
const hits = [];
before(async () => {
  const body = (extra) => `<!doctype html><html><head><title>A page of the fixture site, long enough</title><meta name="description" content="A description that is long enough for the length rule of the audit to stay quiet here."><link rel="canonical" href="HOST$P"></head><body><main><h1>H</h1><p>Some words.</p>${extra}</main></body></html>`;
  const pagesHtml = {
    '/': '<img src="/hero.png" loading="lazy" alt="" width="1" height="1"><img src="/cf.webp" loading="lazy" alt="" width="1" height="1"><a href="/a">a</a><a href="/broken">b</a><a href="/hop1">c</a>',
    '/a': '<meta name="viewport" content="width=device-width"><a href="/">home</a>' + '<p>padding text</p>'.repeat(200),
    '/orphan': '<a href="/">home</a>',
  };
  server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const send = (code, b, type = 'text/html', h = {}) => { res.writeHead(code, { 'content-type': type, ...h }); res.end(req.method === 'HEAD' ? undefined : b); };
    if (req.url === '/robots.txt') return send(200, 'User-agent: *\nAllow: /\n', 'text/plain');
    if (req.url === '/sitemap.xml') return send(200, `<urlset>${['/', '/a', '/orphan'].map((p) => `<url><loc>${host}${p}</loc></url>`).join('')}</urlset>`, 'application/xml');
    if (req.url === '/hero.png') return send(200, 'x'.repeat(300000), 'image/png', { 'content-length': '300000' });
    if (req.url === '/cf.webp') { // like Cloudflare: no Content-Length on HEAD, the real one on GET
      if (req.method === 'HEAD') return send(200, '', 'image/webp');
      return send(200, 'x'.repeat(400000), 'image/webp', { 'content-length': '400000', 'x-range-seen': String(req.headers.range) });
    }
    if (req.url === '/hop1') return send(301, '', 'text/plain', { location: '/hop2' });
    if (req.url === '/hop2') return send(301, '', 'text/plain', { location: '/a' });
    if (req.url === '/a' && /\bbr\b/.test(req.headers['accept-encoding'] || '')) return send(200, brotliCompressSync(body(pagesHtml['/a']).replace('HOST$P', host + req.url)), 'text/html', { 'content-encoding': 'br' });
    if (pagesHtml[req.url] !== undefined) return send(200, body(pagesHtml[req.url]).replace('HOST$P', host + req.url));
    return send(404, 'no', 'text/plain');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('audit end to end: every phase 1 check fires once on the fixture site', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-loop-tech-'));
  const out = join(tmp, 'audit.json');
  await run(process.execPath, [S + 'audit.mjs', '--base', host, '--out', out, '--delay', '0', '--thin', '1', '--data', tmp]);
  const r = JSON.parse(readFileSync(out, 'utf8'));
  const has = (code, end) => r.issues.some((i) => i.code === code && (!end || i.url.endsWith(end)));
  assert.ok(has('NOT_HTTPS'));
  assert.ok(has('VIEWPORT_MISSING', '/') && !has('VIEWPORT_MISSING', '/a'));
  assert.ok(has('IMG_LAZY_ABOVE_FOLD', '/') && has('IMG_HEAVY', '/') && has('IMG_LEGACY_FORMAT', '/'));
  assert.ok(has('ORPHAN_PAGE', '/orphan') && !has('ORPHAN_PAGE', '/a'));
  assert.ok(has('BROKEN_INTERNAL_LINK', '/broken'));
  assert.ok(has('LINK_REDIRECT_CHAIN', '/hop1'));
  assert.ok(hits.includes('HEAD /hero.png'), 'image weight comes from a HEAD request, not a download');
  assert.ok(r.issues.some((i) => i.code === 'IMG_HEAVY' && /cf\.webp: 391 KB/.test(i.msg)), 'HEAD without a size falls back to a GET whose headers give it');
  assert.ok(hits.includes('HEAD /cf.webp') && hits.includes('GET /cf.webp'));
  assert.ok(!has('NO_COMPRESSION', '/a'), 'a server that compresses only with brotli is asked for brotli');
});
