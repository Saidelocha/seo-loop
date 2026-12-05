// Phase 3: the report card (health.mjs, lib/health.mjs) and the target proposal (keywords.mjs targets, lib/targets.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, readdirSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pillarOf, card, councilStatus, diff, psiFindings, rankFindings } from '../skills/seo-loop/scripts/lib/health.mjs';
import { proposeTargets, pageQuery } from '../skills/seo-loop/scripts/lib/targets.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const SITE = 'https://example.com';
const NOW = '2026-12-03T12:00:00.000Z';
const node = (args, cwd) => run(process.execPath, args, { cwd }).then((r) => ({ code: 0, ...r }), (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));

function dataDir(extra = {}) {
  const d = mkdtempSync(join(tmpdir(), 'seo-health-'));
  const at = extra.at || '2026-12-02T10:00:00.000Z';
  const w = (f, j) => writeFileSync(join(d, f), JSON.stringify(j));
  w('audit-latest.json', { summary: { base: extra.base || SITE, at }, pages: [], issues: extra.audit || [] });
  if (extra.psi !== false) w('psi-latest.json', { site: SITE, at, results: extra.psi || [{ url: `${SITE}/`, strategy: 'mobile', ok: true, scores: { performance: 95 }, field: null, warnings: [] }] });
  w('content-latest.json', { summary: { base: SITE, at }, issues: extra.content || [], judge: extra.judge || [], verdicts: extra.verdicts || [] });
  w('keywords.json', { targets: extra.targets || [{ query: 'example service', page: '/', status: 'live' }] });
  // keywords.json is dated by its file time: pin it, or the test depends on today's date.
  utimesSync(join(d, 'keywords.json'), new Date(at), new Date(at));
  return d;
}
const health = (d, now = NOW, more = []) => node([join(S, 'health.mjs'), '--data', d, '--base', SITE, '--now', now, ...more], d);
const lastCard = (d) => JSON.parse(readFileSync(join(d, 'health', readdirSync(join(d, 'health')).sort().at(-1)), 'utf8'));

test('pillarOf: codes land on their pillar, unknown codes on "your own checks"', () => {
  const p = (code, extra = {}) => pillarOf({ code, ...extra });
  assert.equal(p('HTTP'), 1);
  assert.equal(p('HTTP_NOT_REDIRECTED'), 4);
  assert.equal(p('HTTP_REDIRECT_CHAIN'), 4);
  assert.equal(p('REDIRECT_CHAIN'), 1);
  assert.equal(p('LINK_CHECKS_TRUNCATED'), 1);
  assert.equal(p('LINK_LOST'), 12);
  assert.equal(p('DUP_TITLE'), 2);
  assert.equal(p('IMG_CHECKS_TRUNCATED'), 7);
  assert.equal(p('SOURCES_NONE'), 10);
  assert.equal(p('LEAD_MISSING'), 11);
  assert.equal(p('AI_SEARCH_BLOCKED'), 11);
  assert.equal(p('JUDGE_REFUSED', { msg: 'LEAD_ANSWERS refused (p=0.02)' }), 11);
  assert.equal(p('JUDGE_REFUSED', { msg: 'CLAIM_SOURCED refused (p=0.02)' }), 10);
  assert.equal(p('MY_RULE'), 0);
  assert.equal(p('MY_RULE', { pillar: 5 }), 5);
});

test('card: red, amber, green from findings; not measured is grey, never green; stale is never green', () => {
  const src = { audit: { ok: true, at: NOW, issues: [{ severity: 'error', code: 'TITLE_MISSING', url: `${SITE}/a`, msg: 'no <title>' }, { severity: 'warn', code: 'HSTS_MISSING', url: SITE, msg: 'x' }] } };
  const r = card(src, { now: Date.parse(NOW) });
  assert.equal(r.pillars[2].colour, 'red');
  assert.equal(r.pillars[4].colour, 'amber');
  assert.equal(r.pillars[1].colour, 'green');
  assert.equal(r.pillars[3].colour, 'amber'); // HTML weight read by the audit, PageSpeed not: partly measured
  assert.equal(r.pillars[3].measured, false);
  assert.match(r.pillars[3].notes.join(), /no psi/);
  assert.equal(r.pillars[9].colour, 'grey');
  const old = card({ audit: { ok: true, at: '2026-09-01T00:00:00Z', issues: [] } }, { now: Date.parse(NOW) });
  assert.equal(old.pillars[1].colour, 'amber');
  assert.match(old.pillars[1].notes.join(), /stale/);
  // an audit finding on pillar 3 without PageSpeed: coloured, but marked partly measured
  const part = card({ audit: { ok: true, at: NOW, issues: [{ severity: 'warn', code: 'HTML_HEAVY', url: SITE, msg: 'x' }] } }, { now: Date.parse(NOW) });
  assert.equal(part.pillars[3].colour, 'amber');
  assert.match(part.pillars[3].notes.join(), /no psi data/);
});

test('card: actions rank impact over effort, one per code; owner weights override', () => {
  const issues = [
    { severity: 'warn', code: 'TITLE_LENGTH', url: '/a', msg: 'x' },
    { severity: 'error', code: 'NOINDEX_IN_SITEMAP', url: '/b', msg: 'x' },
    { severity: 'error', code: 'NEAR_DUPLICATE', url: '/c', msg: 'x' },
    { severity: 'error', code: 'NOINDEX_IN_SITEMAP', url: '/d', msg: 'x' },
    { severity: 'info', code: 'AI_TRAINING_POLICY', url: '/', msg: 'x' },
  ];
  const r = card({ audit: { ok: true, at: NOW, issues } }, { now: Date.parse(NOW) });
  assert.deepEqual(r.actions.map((a) => a.code), ['NOINDEX_IN_SITEMAP', 'NEAR_DUPLICATE', 'TITLE_LENGTH']);
  assert.equal(r.actions[0].count, 2);
  const w = card({ audit: { ok: true, at: NOW, issues } }, { now: Date.parse(NOW), weights: { NEAR_DUPLICATE: [9, 1] }, top: 1 });
  assert.deepEqual(w.actions.map((a) => a.code), ['NEAR_DUPLICATE']);
});

test('card: judge items with no answer are "not asked", between thresholds "unverified": neither is a pass', () => {
  const items = [{ id: 'A', pillar: 10 }, { id: 'B', pillar: 10 }, { id: 'C', pillar: 11 }];
  const r = card({ content: { ok: true, at: NOW, issues: [] } }, { now: Date.parse(NOW), judge: { items, verdicts: [{ id: 'A', p: 0.95 }, { id: 'C', p: 0.5 }] } });
  assert.deepEqual(r.pillars[10].judge, { accept: 1, refuse: 0, unverified: 0, 'not asked': 1 });
  assert.deepEqual(r.pillars[11].judge, { accept: 0, refuse: 0, unverified: 1, 'not asked': 0 });
  assert.match(r.pillars[10].notes.join(), /1 not asked/);
});

test('psiFindings and rankFindings: scores, field data, failures, missing targets, drops', () => {
  const f = psiFindings({ results: [
    { url: '/', strategy: 'mobile', ok: true, scores: { performance: 42 }, field: { metrics: { LCP: { p75: 4100, unit: 'ms', verdict: 'poor' }, CLS: { p75: 5, unit: '', verdict: 'good' } } }, warnings: [] },
    { url: '/a', strategy: 'mobile', ok: false, error: 'RATE_LIMITED' },
  ] });
  assert.deepEqual(f.map((x) => `${x.severity}:${x.code}`), ['error:PSI_PERFORMANCE', 'error:PSI_FIELD', 'info:PSI_NOT_MEASURED']);
  const cur = { queries: [{ q: 'example service hanoi', impr: 300, pos: 14, clicks: 1 }] };
  const prev = { queries: [{ q: 'example service hanoi', impr: 250, pos: 6, clicks: 3 }] };
  const r = rankFindings(cur, prev, [{ query: 'example service', status: 'live' }, { query: 'other thing', status: 'live', page: '/o' }, { query: 'later', status: 'planned' }]);
  assert.deepEqual(r.map((x) => x.code), ['TARGET_NOT_SEEN', 'RANK_DROP']);
  assert.match(r[0].msg, /other thing/);
});

test('councilStatus: absent, incomplete, older than the newest measurement, then run', () => {
  const src = { audit: { ok: true, at: '2026-12-02T10:00:00Z' } };
  assert.equal(councilStatus(null, src).status, 'not run');
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: [{ role: 'facts', result: 'confirmed' }] }, src).status, 'not run');
  const all = [{ role: 'facts', result: 'confirmed' }, { role: 'reproduction', result: 'confirmed' }, { role: 'refutation', result: 'fixed' }];
  assert.equal(councilStatus({ at: '2026-12-01T00:00:00Z', verifiers: all }, src).status, 'stale');
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: all }, src).status, 'run');
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: [...all.slice(0, 2), { role: 'refutation', result: 'looks fine' }] }, src).status, 'not run');
});

test('diff: a finding of a pillar not measured this time is not "fixed"', () => {
  const pil = (m3) => ({ 2: { name: 'On-page', colour: 'red', measured: true, complete: true, read: ['audit'] }, 3: { name: 'Performance', colour: m3 ? 'red' : 'grey', measured: m3, complete: m3, read: m3 ? ['psi', 'audit'] : [] } });
  const prev = { pillars: pil(true), findings: [{ key: 'TITLE_MISSING|/a', code: 'TITLE_MISSING', severity: 'error', pillar: 2, url: '/a', source: 'audit' }, { key: 'PSI_PERFORMANCE|/', code: 'PSI_PERFORMANCE', severity: 'error', pillar: 3, url: '/', source: 'psi' }] };
  const cur = { pillars: pil(false), findings: [] };
  const d = diff(prev, cur);
  assert.equal(d.fixed, 1);
  assert.ok(d.lines.includes('- error TITLE_MISSING /a'));
  assert.ok(!d.lines.some((l) => l.includes('PSI_PERFORMANCE')));
  assert.ok(d.lines.includes('3 Performance: red -> grey'));
  assert.ok(d.lines.some((l) => /1 earlier finding\(s\) not seen .* unknown, not fixed/.test(l)));
});

test('health.mjs: two runs give a readable diff, a sabotaged pillar turns red, no verdict without the council', async () => {
  const d = dataDir();
  const first = await health(d, NOW);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /VERDICT WITHHELD: council not run/);
  assert.match(first.stdout, /First card: nothing to compare/);
  assert.equal(lastCard(d).pillars[4].colour, 'green');
  // sabotage: the site loses HTTPS, PageSpeed collapses
  writeFileSync(join(d, 'audit-latest.json'), JSON.stringify({ summary: { base: SITE, at: '2026-12-03T11:00:00Z' }, pages: [], issues: [{ severity: 'error', code: 'NOT_HTTPS', url: SITE, msg: 'served over http' }] }));
  writeFileSync(join(d, 'psi-latest.json'), JSON.stringify({ site: SITE, at: '2026-12-03T11:00:00Z', results: [{ url: `${SITE}/`, strategy: 'mobile', ok: true, scores: { performance: 31 }, warnings: [] }] }));
  const second = await health(d, '2026-12-03T12:30:00.000Z');
  assert.equal(second.code, 0, second.stderr);
  const c = lastCard(d);
  assert.equal(c.pillars[4].colour, 'red');
  assert.equal(c.pillars[3].colour, 'red');
  assert.match(second.stdout, /4 Technical hygiene: green -> red/);
  assert.match(second.stdout, /3 Performance: green -> red/);
  assert.match(second.stdout, /\+ error NOT_HTTPS/);
  assert.match(second.stdout, /1\. NOT_HTTPS/);
  // the council reports after the newest measurement: the verdict is published
  writeFileSync(join(d, 'council.json'), JSON.stringify({ at: '2026-12-03T12:40:00Z', verifiers: [{ role: 'facts', result: 'confirmed' }, { role: 'reproduction', result: 'confirmed' }, { role: 'refutation', result: 'confirmed' }] }));
  const third = await health(d, '2026-12-03T13:00:00.000Z', ['--no-save']);
  assert.match(third.stdout, /Council run 2026-12-03: facts: confirmed/);
  assert.doesNotMatch(third.stdout, /VERDICT WITHHELD/);
  assert.match(readFileSync(join(d, 'health-latest.md'), 'utf8'), /VERDICT WITHHELD/); // --no-save left the saved card alone
});

test('health.mjs: an audit of another site, a failed PageSpeed run, nothing at all', async () => {
  const d = dataDir({ base: 'https://other.example.org', psi: [{ url: `${SITE}/`, strategy: 'mobile', ok: false, error: 'RATE_LIMITED' }] });
  const r = await health(d, NOW, ['--no-save']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /audit: NOT USED: audit-latest.json measures https:\/\/other.example.org/);
  assert.match(r.stdout, /psi: NOT USED: every PageSpeed run failed/);
  assert.match(r.stdout, /\| 1 \| Crawl and indexation \| not measured \|/);
  const empty = mkdtempSync(join(tmpdir(), 'seo-health-'));
  const e = await health(empty, NOW);
  assert.equal(e.code, 2);
  assert.match(e.stderr, /not a clean bill of health/);
  assert.equal(existsSync(join(empty, 'health')), false);
});

test('proposeTargets: Search Console query first, page text second, planned pages last; existing targets kept', () => {
  const base = SITE;
  const pages = [
    { loc: `${SITE}/`, status: 200, title: 'Example Co | Home', h1: 'The role properly cast' },
    { loc: `${SITE}/hanoi`, status: 200, title: 'Web design in Hanoi | Example Co', h1: 'Web design in Hanoi for restaurants, hotels, shops and every other kind of small business' },
    { loc: `${SITE}/kept`, status: 200, title: 'Kept', h1: 'Kept page' },
    { loc: `${SITE}/gone`, status: 404 },
  ];
  const opps = {
    strengthen: [
      { query: 'web design hanoi', page: `${SITE}/hanoi`, demand: 90, fit: 1, demandFrom: 'own impressions', position: 12 },
      { query: 'hanoi website', page: `${SITE}/hanoi`, demand: 400, fit: 0.5, demandFrom: 'volume (keyword-planner)', position: 30 },
      { query: 'fake hanoi', page: `${SITE}/hanoi`, demand: 9999, fit: 1, unverified: true },
    ],
    newPages: [{ query: 'seo audit', demand: 50, demandFrom: 'own impressions' }, { query: 'unverified idea', demand: 900, unverified: true }],
  };
  const pages2 = [...pages, { loc: `${SITE}/legal`, status: 200, title: 'Legal | Example Co' }, { loc: `${SITE}/fr/contact`, status: 200, title: 'Contact | Example Co' }];
  const { targets: t, skipped } = proposeTargets(opps, pages2, [{ query: 'kept query', page: '/kept', status: 'live' }], base);
  assert.deepEqual(skipped, ['/fr/contact', '/legal']);
  assert.deepEqual(t.map((x) => [x.query, x.page, x.status]), [
    ['example co', '/', 'live'],
    ['hanoi website', '/hanoi', 'live'],
    ['seo audit', null, 'planned'],
  ]);
  assert.equal(t[0].from, 'page text');
  assert.equal(t[0].demand, null);
  assert.match(t[0].check, /no demand known/);
  assert.equal(pageQuery({ title: 'Web design in Hanoi | Example Co', h1: '' }), 'web design in hanoi');
  assert.equal(pageQuery({ title: `Hiring Guide ${String.fromCodePoint(0x2014)} Example`, h1: 'A headline' }), 'hiring guide');
  assert.equal(pageQuery({ title: 'Flowers in Europe: Germany, Spain, Italy | Brand', h1: 'Flowers in Europe.' }), 'flowers in europe');
  assert.equal(pageQuery({ title: 'Home', h1: 'Websites for small companies' }), 'websites for small companies');
  assert.equal(pageQuery({ title: 'Home', h1: 'A very long heading that has far more than eight words in it' }), 'home');
});

test('keywords.mjs targets writes a proposal and never touches keywords.json', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-targets-'));
  writeFileSync(join(d, 'audit-latest.json'), JSON.stringify({ summary: { base: SITE }, pages: [{ loc: `${SITE}/`, status: 200, title: 'Gardening Ladders | Example', h1: 'Up we go' }] }));
  const kw = JSON.stringify({ targets: [] });
  writeFileSync(join(d, 'keywords.json'), kw);
  const r = await node([join(S, 'keywords.mjs'), 'targets', '--data', d, '--base', SITE], d);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /No opportunities.json: every proposal comes from page text/);
  assert.match(r.stdout, /Nothing was written to keywords.json/);
  assert.equal(readFileSync(join(d, 'keywords.json'), 'utf8'), kw);
  const p = JSON.parse(readFileSync(join(d, 'keywords-proposed.json'), 'utf8'));
  assert.deepEqual(p.targets.map((x) => x.query), ['gardening ladders']);
  const none = mkdtempSync(join(tmpdir(), 'seo-targets-'));
  assert.equal((await node([join(S, 'keywords.mjs'), 'targets', '--data', none, '--base', SITE], none)).code, 2);
});

// The roadmap's acceptance, end to end: real audits of a local site, then the same site sabotaged.
test('end to end: audit.mjs twice on a local site, the sabotaged run turns On-page red', async () => {
  let broken = false;
  // distinct words on every page, enough of them: neither thin nor near-identical
  const words = (path) => Array.from({ length: 300 }, (_, i) => `${path.slice(1) || 'home'}w${(i * 37) % 301}`).join(' ');
  const page = (host, path, title) => `<!doctype html><html><head>${title ? `<title>${title}</title>` : ''}<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="A description of ${path} that is long enough to pass the length rule of the audit easily, really."><link rel="canonical" href="${host}${path}">
<script type="application/ld+json">{"@type":"Organization","name":"Bikes"}</script></head><body><main><h1>Heading ${path}</h1><p>${words(path)}</p>
<a href="/">a</a><a href="/a">b</a><a href="/b">c</a></main></body></html>`;
  let host;
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/html') => { res.writeHead(code, { 'content-type': type }); res.end(body); };
    if (req.url === '/robots.txt') return send(200, `User-agent: *\nAllow: /\nSitemap: ${host}/sitemap.xml\n`, 'text/plain');
    if (req.url === '/sitemap.xml') return send(200, `<urlset>${['/', '/a', '/b'].map((p) => `<url><loc>${host}${p}</loc></url>`).join('')}</urlset>`, 'application/xml');
    if (['/', '/a', '/b'].includes(req.url)) return send(200, page(host, req.url, broken && req.url === '/a' ? '' : `Bicycle repair page ${req.url === '/' ? 'home' : req.url.slice(1)} in the city`));
    return send(404, 'no', 'text/plain');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${server.address().port}`;
  try {
    const d = mkdtempSync(join(tmpdir(), 'seo-health-e2e-'));
    mkdirSync(d, { recursive: true });
    const audit = () => node([join(S, 'audit.mjs'), '--base', host, '--data', d, '--delay', '0'], d);
    const hc = (now) => node([join(S, 'health.mjs'), '--base', host, '--data', d, '--now', now], d);
    const a1 = await audit();
    assert.ok([0, 1].includes(a1.code), a1.stderr);
    const h1 = await hc(new Date().toISOString());
    assert.equal(h1.code, 0, h1.stderr);
    assert.notEqual(lastCard(d).pillars[2].colour, 'red', h1.stdout);
    broken = true;
    await audit();
    const h2 = await hc(new Date(Date.now() + 1000).toISOString());
    assert.equal(lastCard(d).pillars[2].colour, 'red');
    assert.match(h2.stdout, /2 On-page: (green|amber) -> red/);
    assert.match(h2.stdout, /\+ error TITLE_MISSING \/a/);
  } finally {
    server.close();
  }
});

// Refutation review (2026-12-03): each test below failed on the first version of the card.
const SRC = (issues, at = NOW) => ({ ok: true, at, issues });
test('review: audit findings on pillars 8 and 11 are not "fixed" when the audit was not read', () => {
  const c1 = card({ audit: SRC([{ severity: 'warn', code: 'AI_SEARCH_BLOCKED', url: '/robots.txt' }]), content: SRC([]), keywords: SRC([]) }, { now: Date.parse(NOW) });
  const c2 = card({ content: SRC([]), keywords: SRC([]) }, { now: Date.parse(NOW) });
  assert.notEqual(c2.pillars[11].colour, 'green');
  assert.notEqual(c2.pillars[8].colour, 'green');
  const d = diff({ pillars: c1.pillars, findings: c1.findings }, { pillars: c2.pillars, findings: c2.findings });
  assert.equal(d.fixed, 0);
  assert.equal(d.unknown, 1);
});
test('review: a truncated audit, unchecked HSTS or orphans, a judge not asked: partly measured, nothing "fixed"', () => {
  const c1 = card({ audit: SRC([{ severity: 'warn', code: 'ORPHAN_PAGE', url: '/a' }, { severity: 'warn', code: 'HSTS_MISSING', url: '/' }, { severity: 'error', code: 'TITLE_MISSING', url: '/b' }]) }, { now: Date.parse(NOW) });
  const c2 = card({ audit: SRC([{ severity: 'info', code: 'ORPHANS_NOT_CHECKED', url: '/' }, { severity: 'info', code: 'HSTS_NOT_CHECKED', url: '/' }, { severity: 'warn', code: 'TRUNCATED', url: '/' }]) }, { now: Date.parse(NOW) });
  assert.equal(c2.pillars[4].colour, 'amber');
  assert.match(c2.pillars[4].notes.join(), /HSTS_NOT_CHECKED/);
  const d = diff({ pillars: c1.pillars, findings: c1.findings }, { pillars: c2.pillars, findings: c2.findings });
  assert.equal(d.fixed, 0, d.lines.join('\n'));
  // a refused judge item disappears when content.mjs check is re-run without a new judge pass: not fixed either
  const item = [{ id: 'X', pillar: 10 }];
  const j1 = card({ content: SRC([{ severity: 'warn', code: 'JUDGE_REFUSED', url: '/g', msg: 'CLAIM_SOURCED refused' }]) }, { now: Date.parse(NOW), judge: { items: item, verdicts: [{ id: 'X', p: 0.02 }] } });
  const j2 = card({ content: SRC([]) }, { now: Date.parse(NOW), judge: { items: item, verdicts: [] } });
  assert.equal(j2.pillars[10].colour, 'amber');
  assert.equal(diff(j1, j2).fixed, 0);
});
test('review: one failed PageSpeed run of four, a skipped custom check, a judge answer "garbage": never green', () => {
  const psi = psiFindings({ results: [{ url: '/', strategy: 'mobile', ok: true, scores: { performance: 99 } }, { url: '/a', strategy: 'mobile', ok: false, error: 'RATE_LIMITED' }] });
  const r = card({ audit: SRC([{ severity: 'info', code: 'CUSTOM_CHECKS_SKIPPED', url: 'x' }]), psi: SRC(psi) }, { now: Date.parse(NOW) });
  assert.equal(r.pillars[3].colour, 'amber');
  assert.equal(r.pillars[0].colour, 'amber');
  const g = card({ content: SRC([]) }, { now: Date.parse(NOW), judge: { items: [{ id: 'A', pillar: 11 }], verdicts: [{ id: 'A', verdict: 'garbage', p: 0.5 }] } });
  assert.deepEqual(g.pillars[11].judge, { accept: 0, refuse: 0, unverified: 1, 'not asked': 0 });
});
test('review: a missing, invalid or future date is never fresh', () => {
  for (const at of [undefined, 'garbage', '2027-06-01T00:00:00Z']) {
    const r = card({ audit: { ok: true, at, issues: [] } }, { now: Date.parse(NOW) });
    assert.equal(r.pillars[1].colour, 'amber', String(at));
    assert.match(r.pillars[1].notes.join(), /date unknown or invalid/);
  }
});
test('review: council "could not run", repeated roles, hostile text: no verdict', () => {
  const src = { audit: SRC([], '2026-12-02T10:00:00Z') };
  const all = (r) => ['facts', 'reproduction', 'refutation'].map((role) => ({ role, result: r }));
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: all('could not run') }, src, Date.parse(NOW)).status, 'incomplete');
  const dup = [{ role: 'facts', result: `${String.fromCodePoint(27)}[2Jevil` }, ...all('confirmed')];
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: dup }, src, Date.parse(NOW)).status, 'not run');
  assert.equal(councilStatus({ at: `12/3/26 (${String.fromCodePoint(27)}[2J)`, verifiers: all('confirmed') }, src, Date.parse(NOW)).status, 'not run');
  assert.equal(councilStatus({ at: '2026-12-03T00:00:00Z', verifiers: all('confirmed') }, { audit: { ok: true, issues: [] } }, Date.parse(NOW)).status, 'stale');
});
test('review: no crash on a null position, null field metric, a code named "constructor"', () => {
  assert.deepEqual(rankFindings({ queries: [{ q: 'a b', impr: 300, pos: 9 }] }, { queries: [{ q: 'a b', impr: 300, pos: null }] }).map((x) => x.code), []);
  assert.deepEqual(rankFindings({ queries: [{ q: 'a b', impr: 300, pos: 8 }] }, { queries: [{ q: 'a b', impr: 300, pos: 0 }] }).map((x) => x.code), []);
  assert.doesNotThrow(() => psiFindings({ results: [{ url: '/', ok: true, scores: { performance: 80 }, field: { metrics: { LCP: null } } }] }));
  const r = card({ audit: SRC([{ severity: 'error', code: 'constructor', url: '/' }, { severity: 'warn', code: 'toString', url: '/' }]) }, { now: Date.parse(NOW) });
  assert.deepEqual(r.actions.map((a) => [a.code, a.impact, a.effort]), [['constructor', 2, 2], ['toString', 1, 2]]);
});
test('review: targets: one proposal per page (also /a and /a/), one per query (also "ca kho" and "cá kho")', () => {
  const pages = [{ loc: `${SITE}/a`, status: 200, title: 'Alpha one | X' }, { loc: `${SITE}/a/`, status: 200, title: 'Alpha two | X' }];
  const { targets } = proposeTargets({ newPages: [{ query: 'cá kho', demand: 5 }, { query: 'ca kho', demand: 4 }] }, pages, [], SITE);
  assert.deepEqual(targets.map((t) => [t.query, t.page]), [['alpha one', '/a'], ['cá kho', null]]);
});
test('review: keywords.mjs targets refuses --out keywords.json; health.mjs refuses unnamed sites and a bad --now', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-targets-'));
  writeFileSync(join(d, 'audit-latest.json'), JSON.stringify({ summary: { base: SITE }, pages: [] }));
  const kw = JSON.stringify({ targets: [{ query: 'keep me', page: '/', status: 'live' }], exclude: ['x'] });
  writeFileSync(join(d, 'keywords.json'), kw);
  const r = await node([join(S, 'keywords.mjs'), 'targets', '--data', d, '--base', SITE, '--out', join(d, 'keywords.json')], d);
  assert.equal(r.code, 1);
  assert.equal(readFileSync(join(d, 'keywords.json'), 'utf8'), kw);
  const h = dataDir();
  writeFileSync(join(h, 'psi-latest.json'), JSON.stringify({ at: NOW, results: [{ url: '/', ok: true, scores: { performance: 99 } }] }));
  writeFileSync(join(h, 'audit-latest.json'), JSON.stringify({ summary: { at: NOW }, pages: [], issues: [] }));
  const out = await health(h, NOW, ['--no-save']);
  assert.match(out.stdout, /audit-latest.json does not say which site it measured/);
  assert.match(out.stdout, /psi-latest.json measures an unnamed site/);
  assert.equal((await health(h, 'yesterday')).code, 1);
});

test('real data: a stray query with no demand is never proposed as a target, live or planned', () => {
  const pages = [{ loc: `${SITE}/about`, status: 200, title: 'About our studio | Brand' }];
  const opps = { strengthen: [{ query: 'check for me', page: `${SITE}/about`, demand: 0, fit: 0.5 }], newPages: [{ query: 'lngshot', demand: 0 }, { query: 'casting studio', demand: 3 }] };
  const { targets } = proposeTargets(opps, pages, [], SITE);
  assert.deepEqual(targets.map((t) => [t.query, t.from ?? null, t.status]), [['about our studio', 'page text', 'live'], ['casting studio', null, 'planned']]);
});

test('real data: a partial Search Console links file leaves Off-page amber, and merge skips it quietly', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-h-gscp-'));
  mkdirSync(join(d, 'collected'));
  const ex = JSON.parse(readFileSync(new URL('../examples/gsc-links.json', import.meta.url), 'utf8'));
  writeFileSync(join(d, 'collected', 'gsc-links-2026-12-03.json'), JSON.stringify({ ...ex, status: 'partial', error: 'internal full view not read', collectedAt: NOW }));
  const r = await health(d, NOW, ['--no-save']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\| 12 \| Off-page \| AMBER \|/);
  assert.doesNotMatch(r.stdout, /\| 12 \| Off-page \| green \|/);
  const m = await node([join(S, 'keywords.mjs'), 'merge', '--data', d, '--base', SITE], d);
  assert.doesNotMatch(m.stdout + m.stderr, /invalid/);
});

test('health.mjs: collected Search Console queries measure Rankings; split rows summed; partial, foreign, older than a snapshot', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-h-q-'));
  mkdirSync(join(d, 'collected'));
  const Q = (end, rows, more = {}) => ({ source: 'search-console', kind: 'queries', method: 'page-text', site: 'sc-domain:example.com', period: { start: new Date(Date.parse(end) - 27 * 86400000).toISOString().slice(0, 10), end }, status: 'ok', rows, ...more });
  const big = (pos) => [{ query: 'casting studio', page: `${SITE}/`, impressions: 150, clicks: 2, position: pos }, { query: 'casting studio', page: `${SITE}/b`, impressions: 50, clicks: 0, position: pos + 4 }];
  writeFileSync(join(d, 'collected', 'gsc-queries-2026-11-01.json'), JSON.stringify(Q('2026-11-01', big(3))));
  writeFileSync(join(d, 'collected', 'gsc-queries-2026-12-01.json'), JSON.stringify(Q('2026-12-01', big(9))));
  writeFileSync(join(d, 'collected', 'gsc-queries-2026-12-02.json'), JSON.stringify(Q('2026-12-02', big(1), { site: 'sc-domain:other.com' })));
  let r = await health(d, NOW, ['--no-save']);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout, /\| 9 \| Rankings \| not measured/);
  // 150 at 9 and 50 at 13 weigh 10.0; before, 150 at 3 and 50 at 7 weigh 4.0: a drop of 6 on 200 impressions.
  assert.match(r.stdout, /RANK_DROP.*position 4\.0 to 10\.0 \(200 impressions\)/);
  assert.match(r.stdout, /- rank: read, measured 2026-12-01/);
  writeFileSync(join(d, 'collected', 'gsc-queries-2026-12-01.json'), JSON.stringify(Q('2026-12-01', big(3), { status: 'partial', error: 'page 2 not read' })));
  r = await health(d, NOW, ['--no-save']);
  assert.match(r.stdout, /\| 9 \| Rankings \| AMBER \|.*GSC_QUERIES_PARTIAL/);
  mkdirSync(join(d, 'snapshots'));
  writeFileSync(join(d, 'snapshots', '2026-12-02.json'), JSON.stringify({ queries: [{ q: 'casting studio', impr: 300, clicks: 1, pos: 2 }] }));
  r = await health(d, NOW, ['--no-save']);
  assert.match(r.stdout, /- rank: read, measured 2026-12-02/);
});

test('review: collected queries: position weighted only over rows that have one; no date never wins; a 3-month file is not compared with a 28-day one; a URL-prefix property with a path is not the site', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-h-q2-'));
  mkdirSync(join(d, 'collected'));
  const w = (f, j) => writeFileSync(join(d, 'collected', f), JSON.stringify({ source: 'search-console', kind: 'queries', method: 'page-text', site: 'sc-domain:example.com', status: 'ok', ...j }));
  w('gsc-queries-2026-09-01.json', { period: { start: '2026-06-01', end: '2026-09-01' }, rows: [{ query: 'casting studio', impressions: 300, position: 1 }] });
  w('gsc-queries-2026-12-01.json', { period: { start: '2026-11-04', end: '2026-12-01' }, rows: [{ query: 'casting studio', impressions: 100, position: 5 }, { query: 'casting studio', impressions: 100 }] });
  let r = await health(d, NOW, ['--no-save']);
  assert.match(r.stdout, /- rank: read, measured 2026-12-01/);
  assert.doesNotMatch(r.stdout, /RANK_DROP/); // 5.0 against a 3-month window: not compared
  w('gsc-queries-2026-12-02.json', { rows: [{ query: 'casting studio', impressions: 10, position: 1 }] });
  r = await health(d, NOW, ['--no-save']);
  assert.match(r.stdout, /- rank: read, measured 2026-12-01/); // the undated file did not win
  const e = mkdtempSync(join(tmpdir(), 'seo-h-q3-'));
  mkdirSync(join(e, 'collected'));
  writeFileSync(join(e, 'audit-latest.json'), JSON.stringify({ summary: { base: SITE, at: NOW }, pages: [], issues: [] }));
  writeFileSync(join(e, 'collected', 'gsc-queries-2026-12-01.json'), JSON.stringify({ source: 'search-console', kind: 'queries', site: 'https://example.com/blog/', status: 'ok', period: { start: '2026-11-04', end: '2026-12-01' }, rows: [{ query: 'q', impressions: 5, position: 3 }] }));
  r = await health(e, NOW, ['--no-save']);
  assert.match(r.stdout, /\| 9 \| Rankings \| not measured/);
  const { rankFindings } = await import('../skills/seo-loop/scripts/lib/health.mjs');
  assert.ok(rankFindings);
});
