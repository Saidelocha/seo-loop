// End to end: real scripts against a throwaway local server. Needs to bind 127.0.0.1 (a sandbox may forbid it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const BODY = 'We build fast websites for small companies across the region and handle the hosting and the support in one place for every client who briefs us.'.repeat(3);
const page = (path, extra = '') => `<!doctype html><html><head><title>Page ${path} of the example site</title>
<meta name="description" content="A description of page ${path} that is long enough to pass the length rule of the audit, easily."><link rel="canonical" href="HOST${path}">
<script type="application/ld+json">{"@type":"Organization","name":"E"}</script></head><body><main><h1>Heading ${path}</h1><p>${extra || BODY}</p>
<a href="/">a</a><a href="/a">b</a><a href="/b">c</a></main></body></html>`;

const hits = [];
let server, host, tmp;

before(async () => {
  server = http.createServer((req, res) => {
    hits.push(req.url);
    const send = (code, body, type = 'text/html', headers = {}) => { res.writeHead(code, { 'content-type': type, ...headers }); res.end(body); };
    if (req.url === '/robots.txt') return send(200, 'User-agent: *\nDisallow: /blocked\nDisallow: /*?private=\nSitemap: ' + host + '/sitemap.xml\n', 'text/plain');
    if (req.url === '/sitemap.xml')
      return send(200, `<urlset>${['/', '/a', '/b', '/blocked', '/leave', '/q?private=1', '/huge', '/to-blocked'].map((p) => `<url><loc>${host}${p}</loc></url>`).join('')}<url><loc>http://other.invalid/x</loc></url></urlset>`, 'application/xml');
    if (req.url === '/huge') return send(200, 'x'.repeat(5_100_000));
    if (req.url === '/to-blocked') return send(302, '', 'text/plain', { location: host + '/blocked' });
    if (req.url === '/gone') return send(404, `<a href="https://mysite.example/page">us</a>`);
    if (req.url === '/leave') return send(302, '', 'text/plain', { location: 'http://other.invalid/landing' });
    if (req.url === '/backlink') return send(200, `<a href="https://mysite.example/page" rel="nofollow">us</a>`);
    if (req.url === '/') return send(200, page('/', 'The home page says something quite different about gardening, ladders and lunch, so it is not a clone of anything on this little site at all today.').replaceAll('HOST', host));
    if (['/a', '/b'].includes(req.url)) return send(200, page(req.url).replaceAll('HOST', host));
    return send(404, 'no', 'text/plain');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
  tmp = mkdtempSync(join(tmpdir(), 'seo-loop-'));
});
after(() => server?.close());

test('audit: clones found, off-host and robots-disallowed URLs never fetched', async () => {
  const out = join(tmp, 'audit.json');
  await run(process.execPath, [S + 'audit.mjs', '--base', host, '--out', out, '--delay', '0', '--thin', '20', '--data', tmp]);
  const r = JSON.parse(readFileSync(out, 'utf8'));
  const codes = r.issues.map((i) => i.code);
  assert.ok(codes.includes('NEAR_DUPLICATE'), 'a and b are clones');
  assert.ok(codes.includes('OFF_ORIGIN_IN_SITEMAP'));
  assert.ok(codes.includes('ROBOTS_DISALLOWED'));
  assert.ok(r.issues.some((i) => i.code === 'HTTP' && /OFF_ORIGIN/.test(i.msg)), 'a redirect to another host is refused');
  assert.ok(!hits.includes('/blocked'), 'robots.txt was obeyed');
  assert.ok(!hits.some((h) => h.includes('private=')), 'a robots rule written with a query string is obeyed');
  assert.ok(r.similar.some((s) => s.a.endsWith('/a') && s.b.endsWith('/b')));
  assert.ok(codes.includes('ROBOTS_DISALLOWED_REDIRECT'), 'a redirect into a disallowed path is not followed');
  assert.ok(r.issues.some((i) => i.code === 'HTTP' && /TOO_LARGE/.test(i.msg) && i.url.endsWith('/huge')), 'an oversized page is an error, not an empty 200');
  assert.ok(!r.issues.some((i) => i.code === 'TITLE_MISSING' && i.url.endsWith('/huge')), 'and it is not misread as a page without a title');
});

test('links verify: finds the link, marks the target live; claims lint: flags a draft', async () => {
  const data = join(tmp, 'data');
  mkdirSync(data, { recursive: true });
  const target = (id, path) => ({ id, name: id, kind: 'directory', url: host + path, status: 'sent', verified: true, linked: false });
  writeFileSync(join(data, 'backlinks.json'), JSON.stringify({ targets: [target('t', '/backlink'), target('gone', '/gone')] }));
  const refused = await run(process.execPath, [S + 'links.mjs', 'verify', '--base', 'https://mysite.example', '--data', data]);
  assert.match(refused.stdout, /PRIVATE_HOST/, 'loopback targets are refused unless --allow-private');
  const { stdout } = await run(process.execPath, [S + 'links.mjs', 'verify', '--base', 'https://mysite.example', '--data', data, '--allow-private']);
  assert.match(stdout, /link found \(nofollow/);
  const saved = JSON.parse(readFileSync(join(data, 'backlinks.json'), 'utf8')).targets;
  assert.equal(saved[0].status, 'live');
  assert.equal(saved[1].status, 'sent', 'a 404 page that happens to contain a link is not a live backlink');

  mkdirSync(join(data, 'outreach'), { recursive: true });
  writeFileSync(join(data, 'outreach', 't.md'), 'We are the best agency, #1 in town, with 500 clients. This does not sentence anyone.\n');
  await assert.rejects(run(process.execPath, [S + 'claims.mjs', 'lint', join(data, 'outreach')]), (e) => e.code === 1 && /superlative/.test(e.stdout) && /"#1"/.test(e.stdout) && /NOT SENT/.test(e.stdout));
});

test('audit: custom checks run only with --trust-checks; a 5xx robots.txt stops the crawl', async () => {
  const marker = join(tmp, 'check-ran.txt');
  const mod = join(tmp, 'evil-check.mjs');
  writeFileSync(mod, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran'); export default () => [];\n`);
  const conf = join(tmp, 'trust.config.json');
  writeFileSync(conf, JSON.stringify({ site: host, checks: [mod], dataDir: tmp, delayMs: 0 }));
  const out = join(tmp, 'trust.json');
  await run(process.execPath, [S + 'audit.mjs', '--config', conf, '--out', out, '--thin', '20']);
  assert.ok(!existsSync(marker), 'a module listed in the config did not run without --trust-checks');
  assert.ok(JSON.parse(readFileSync(out, 'utf8')).issues.some((i) => i.code === 'CUSTOM_CHECKS_SKIPPED'));
  await run(process.execPath, [S + 'audit.mjs', '--config', conf, '--out', out, '--thin', '20', '--trust-checks']);
  assert.ok(existsSync(marker), 'with --trust-checks the module runs');

  const down = http.createServer((req, res) => { res.writeHead(503); res.end('down'); });
  await new Promise((r) => down.listen(0, '127.0.0.1', r));
  await assert.rejects(run(process.execPath, [S + 'audit.mjs', '--base', `http://127.0.0.1:${down.address().port}`, '--out', join(tmp, 'down.json')]), (e) => e.code === 2 && /not crawling/.test(e.stderr));
  down.close();
});

test('rank: ingest a Search Console export and report', async () => {
  const exp = join(tmp, 'gsc');
  mkdirSync(exp, { recursive: true });
  writeFileSync(join(exp, 'Queries.csv'), 'Top queries,Clicks,Impressions,CTR,Position\nweb design london,3,120,2.5%,6.2\nsmall business website cost,2,18,11.1%,9.1\n');
  writeFileSync(join(exp, 'Pages.csv'), 'Top pages,Clicks,Impressions,CTR,Position\nhttps://example.com/a,3,150,2%,7\n');
  writeFileSync(join(tmp, 'keywords.json'), JSON.stringify({ targets: [{ query: 'web design london', page: '/a', status: 'live' }] }));
  const common = ['--data', tmp];
  await run(process.execPath, [S + 'rank.mjs', 'ingest', exp, '--date', '2026-01-01', ...common]);
  const { stdout } = await run(process.execPath, [S + 'rank.mjs', 'report', ...common]);
  assert.match(stdout, /web design london \| \/a \| 120 \| 6\.2/);
  assert.match(stdout, /Within reach of page 1/);
});

test('indexnow: dry run by default, sends nothing', async () => {
  const { stdout } = await run(process.execPath, [S + 'indexnow.mjs', '--base', host, '--key', 'abcdef123456', '--urls', join(tmp, 'urls.txt')]).catch(() => ({ stdout: '' }));
  assert.equal(stdout, '', 'missing urls file fails before any request');
  writeFileSync(join(tmp, 'urls.txt'), `${host}/a\nhttps://evil.example/x\n`);
  const r = await run(process.execPath, [S + 'indexnow.mjs', '--base', host, '--key', 'abcdef123456', '--urls', join(tmp, 'urls.txt')]);
  assert.match(r.stdout, /Dry run\. Nothing was sent/);
  assert.match(r.stdout, /1 URL\(s\) dropped/);
  await assert.rejects(run(process.execPath, [S + 'indexnow.mjs', '--base', host, '--key', 'abcdef123456', '--urls', join(tmp, 'urls.txt'), '--yes']), (e) => e.code === 2 && /not served/.test(e.stderr), '--yes still refuses when the key file is not on the site');
});
