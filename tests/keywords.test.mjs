// keywords.mjs (merge without network, suggest opt-in) and dataforseo.mjs (off by default, capped before any call).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCollected, merge } from '../skills/seo-loop/scripts/keywords.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const B = 'https://e.com';
const gsc = (rows, extra = {}) => ({ source: 'search-console', kind: 'queries', method: 'export', status: 'ok', period: { start: '2026-11-01', end: '2026-11-30' }, rows, ...extra });
const vols = (rows, extra = {}) => ({ source: 'keyword-planner', kind: 'volumes', method: 'page-text', status: 'ok', rows, ...extra });

test('collected files: wrong rows rejected and counted, failed files kept out, screenshots unverified', () => {
  const c = readCollected(gsc([{ query: 'a b', impressions: 10, position: 4 }, { query: 'x', impressions: '12' }, { impressions: 3 }, { query: 'y', impressions: -1 }]), 'g.json');
  assert.equal(c.meta.rows, 1);
  assert.equal(c.meta.rejected, 3, 'a string number, a missing query and a negative count are rejected, not coerced');
  assert.equal(c.meta.periodDays, 30);
  assert.equal(readCollected(gsc([], { status: 'failed', error: 'login wall' }), 'f.json').meta.status, 'failed');
  assert.equal(readCollected(gsc([], { method: 'guess' }), 'i.json').meta.status, 'invalid');
  assert.equal(readCollected(vols([{ keyword: 'k', volumeMin: 1000, volumeMax: 10000 }], { method: 'screenshot' }), 's.json').meta.unverified, true);
  assert.equal(readCollected(vols([{ keyword: 'k', volumeMin: 1000, volumeMax: 10000 }]), 'r.json').rows[0].volume, 5500, 'a range is read as its middle and flagged');
  assert.equal(readCollected(vols([{ keyword: 'k' }]), 'n.json').meta.rejected, 1, 'no volume at all is unknown, not 0');
});

const pages = [
  { loc: `${B}/casting-agency`, status: 200, title: 'Casting agency in Saigon', h1: 'Casting agency' },
  { loc: `${B}/`, status: 200, title: 'Home', h1: 'Welcome' },
];

test('merge: score = demand x gap x fit, written out; unknown demand apart; failed source not used', () => {
  const collected = [
    readCollected(gsc([{ query: 'casting agency saigon', impressions: 300, clicks: 2, position: 12, page: `${B}/casting-agency` }, { query: 'actor portfolio tips', impressions: 60, clicks: 0, position: 30 }]), 'gsc.json'),
    readCollected(vols([{ keyword: 'Casting Agency Saigon', volume: 1000 }, { keyword: 'voice over studio', volumeMin: 100, volumeMax: 1000 }]), 'kp.json'),
    readCollected({ source: 'bing', kind: 'volumes', method: 'api', status: 'failed', error: 'not logged in', rows: [{ keyword: 'casting agency saigon', volume: 0 }] }, 'bing.json'),
    readCollected({ source: 'autocomplete-google', kind: 'suggestions', method: 'api', status: 'ok', rows: [{ seed: 'casting', suggestion: 'casting call saigon' }] }, 's.json'),
  ];
  const res = merge(collected, { pages, base: B });
  const top = res.strengthen[0];
  assert.equal(top.query, 'casting agency saigon');
  assert.equal(top.demand, 1000, 'the exact volume wins over own impressions');
  assert.equal(top.gap, 0.58, '(12 - 1) / 19');
  assert.equal(top.fit, 1);
  assert.equal(top.score, 580);
  assert.equal(top.page, `${B}/casting-agency`);
  const model = res.newPages.find((r) => r.query === 'voice over studio');
  assert.equal(model.demand, 550);
  assert.match(model.demandFrom, /range middle/);
  assert.equal(model.gap, 1, 'not ranking at all');
  assert.ok(res.newPages.some((r) => r.query === 'actor portfolio tips' && r.demand === 60), 'own impressions are the demand when no volume is known');
  assert.deepEqual(res.noDemand.map((r) => r.query), ['casting call saigon'], 'a suggestion without demand data is listed, not scored as 0');
  assert.ok(res.warnings.some((w) => /bing\.json: failed/.test(w) && /NOT used/.test(w)), 'a failed source is said, and its 0 is not used');
  assert.ok(!res.strengthen.concat(res.newPages).some((r) => r.demand === 0));
});

test('merge: the more reliable method wins; keywords.json mapping lifts fit; unverified is carried', () => {
  const collected = [
    readCollected(vols([{ keyword: 'talent scout', volume: 9999 }], { method: 'screenshot' }), 'shot.json'),
    readCollected(vols([{ keyword: 'talent scout', volume: 480 }], { method: 'export' }), 'exp.json'),
    readCollected(vols([{ keyword: 'voice actors', volume: 90 }], { method: 'screenshot' }), 'shot2.json'),
  ];
  const res = merge(collected, { pages, base: B, targets: [{ query: 'voice actors', page: '/' }] });
  assert.equal(res.newPages.find((r) => r.query === 'talent scout').demand, 480, 'export beats screenshot reading');
  const voice = res.strengthen.find((r) => r.query === 'voice actors');
  assert.equal(voice.fit, 0.75);
  assert.equal(voice.page, B, "the root normalises to the origin");
  assert.equal(voice.unverified, true);
});

test('merge: periods are not summed, the latest wins; unknown positions are said; Google volume beats Bing', () => {
  const q = (end, impr, pos) => readCollected(gsc([{ query: 'casting saigon', impressions: impr, position: pos }], { period: { start: end.slice(0, 8) + '01', end } }), `gsc-${end}.json`);
  const res = merge([q('2026-11-30', 300, 9), q('2026-10-31', 900, 20)], { pages, base: B });
  const row = res.strengthen.concat(res.newPages).find((r) => r.query === 'casting saigon');
  assert.equal(row.demand, 300, 'November alone, not October plus November');
  assert.equal(row.position, 9);
  const noTable = merge([readCollected(vols([{ keyword: 'voice over studio', volume: 100 }]), 'v.json')], { pages, base: B });
  assert.equal(noTable.newPages[0].gapAssumed, true, 'without a complete Search Console table the position is unknown');
  assert.ok(noTable.warnings.some((w) => /positions of queries it does not show are unknown/.test(w)));
  const withTable = merge([readCollected(gsc([{ query: 'other', impressions: 5, position: 3 }]), 'g.json'), readCollected(vols([{ keyword: 'voice over studio', volume: 100 }]), 'v.json')], { pages, base: B });
  assert.equal(withTable.newPages.find((r) => r.query === 'voice over studio').gapAssumed, false, 'a complete table that does not show it: none seen');
  const both = merge([readCollected({ ...vols([{ keyword: 'voice over studio', volume: 40 }]), source: 'bing-webmaster', method: 'export' }, 'b.json'), readCollected(vols([{ keyword: 'voice over studio', volume: 300 }]), 'kp.json')], { pages, base: B });
  assert.equal(both.newPages[0].demand, 300, 'Bing volumes are lower: a Google source wins even read from the page');
});

test('merge: accents are kept apart (Vietnamese "ca" and "cá" are different queries)', () => {
  const res = merge([readCollected(gsc([{ query: 'ca', impressions: 10, position: 1 }]), 'g.json'), readCollected(vols([{ keyword: 'cá', volume: 900 }, { keyword: 'má', volume: 5 }, { keyword: 'ma', volume: 7 }]), 'v.json')], { pages, base: B });
  const all = res.strengthen.concat(res.newPages);
  assert.equal(all.find((r) => r.query === 'ca').demand, 10);
  assert.equal(all.find((r) => r.query === 'cá').demand, 900);
  assert.equal(all.filter((r) => r.query === 'ma' || r.query === 'má').length, 2);
});

test('merge, real-data fixes (the owner site, anonymised, 2026-12-02): owner exclusions, glued words', () => {
  const site = [{ loc: `${B}/`, status: 200, title: 'Casting Agency Across Asia', h1: 'Casting' }, { loc: `${B}/guides/self-tape`, status: 200, title: 'Self-tape guide for actors', h1: 'Self-tape' }];
  const c = [readCollected(gsc([{ query: 'die casting southeast asia', impressions: 60, position: 45, page: `${B}/` }, { query: 'selftape', impressions: 5, position: 70 }]), 'g.json')];
  const before = merge(c, { pages: site, base: B });
  assert.equal(before.strengthen[0].query, 'die casting southeast asia', 'without an exclusion the foundry query comes first: the score has no sense of intent');
  const after = merge(c, { pages: site, base: B, exclude: ['Die Casting'] });
  assert.ok(!after.strengthen.concat(after.newPages).some((r) => r.query.includes('die casting')));
  assert.deepEqual(after.excluded, ['die casting southeast asia'], 'and the exclusion is listed, not silent');
  assert.equal(after.strengthen.find((r) => r.query === 'selftape')?.page, `${B}/guides/self-tape`, '"selftape" finds the "Self-tape" page');
});

test('keywords merge CLI: reproducible byte for byte from saved JSON, and uses the rank snapshot when nothing is collected', async () => {
  const data = mkdtempSync(join(tmpdir(), 'seo-loop-kw-'));
  mkdirSync(join(data, 'collected'));
  writeFileSync(join(data, 'collected', 'gsc.json'), JSON.stringify(gsc([{ query: 'casting agency saigon', impressions: 300, position: 12 }, { query: 'b', impressions: 3, position: 2 }])));
  writeFileSync(join(data, 'collected', 'kp.json'), JSON.stringify(vols([{ keyword: 'casting agency saigon', volume: 1000 }])));
  writeFileSync(join(data, 'audit-latest.json'), JSON.stringify({ summary: { base: B }, pages }));
  await run(process.execPath, [S + 'keywords.mjs', 'merge', '--data', data, '--out', join(data, 'o1.json')]);
  const { stdout } = await run(process.execPath, [S + 'keywords.mjs', 'merge', '--data', data, '--out', join(data, 'o2.json')]);
  assert.equal(readFileSync(join(data, 'o1.json'), 'utf8'), readFileSync(join(data, 'o2.json'), 'utf8'));
  assert.match(stdout, /casting agency saigon \| 580 \| 1000/);

  const snapOnly = mkdtempSync(join(tmpdir(), 'seo-loop-kw-'));
  mkdirSync(join(snapOnly, 'snapshots'));
  writeFileSync(join(snapOnly, 'snapshots', '2026-11-30.json'), JSON.stringify({ date: '2026-11-30', queries: [{ q: 'web design hanoi', clicks: 1, impr: 40, ctr: 0.02, pos: 9 }], pages: [] }));
  const r = await run(process.execPath, [S + 'keywords.mjs', 'merge', '--data', snapOnly]);
  assert.match(r.stdout, /snapshots\/2026-11-30\.json/);
  assert.match(r.stdout, /web design hanoi/);
  await assert.rejects(run(process.execPath, [S + 'keywords.mjs', 'merge', '--data', mkdtempSync(join(tmpdir(), 'seo-loop-kw-'))]), (e) => e.code === 2 && /Nothing to merge/.test(e.stderr));
  const esc = mkdtempSync(join(tmpdir(), 'seo-loop-kw-'));
  mkdirSync(join(esc, 'collected'));
  writeFileSync(join(esc, 'collected', 'x.json'), JSON.stringify({ kind: `queries${String.fromCharCode(27)}]0;PWNED${String.fromCharCode(7)}`, method: 'api', status: 'ok', rows: [] }));
  const e2 = await run(process.execPath, [S + 'keywords.mjs', 'merge', '--data', esc]);
  assert.ok(!e2.stdout.includes(String.fromCharCode(27)), 'control characters from a collected file never reach the terminal');
});

// Fake endpoints for suggest and DataForSEO.
let server, base;
const hits = [];
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ url: req.url, auth: req.headers.authorization, body });
      const q = new URL(req.url, 'http://x').searchParams.get('q');
      if (req.url.startsWith('/ac')) {
        if (q === 'limited') return res.writeHead(429).end('slow down');
        if (q === 'consent') return res.writeHead(200, { 'content-type': 'text/html' }).end('<form>Before you continue</form>');
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([q, [`${q} near me`, `${q} price`]]));
      }
      if (req.url.startsWith('/dfs500')) return res.writeHead(500).end('oops');
      if (req.url.startsWith('/dfsdrop')) return req.socket.destroy(); // processed, maybe billed, no answer
      if (req.url.startsWith('/dfs')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status_code: 20000, cost: 0.09, tasks: [{ status_code: 20000, result: [{ keyword: 'casting agency', search_volume: 320 }, { keyword: 'rare thing', search_volume: null }] }] }));
      res.writeHead(404).end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('suggest: refused without --online; stops at a 429 and says partial, never inventing rows', async () => {
  const data = mkdtempSync(join(tmpdir(), 'seo-loop-sg-'));
  await assert.rejects(run(process.execPath, [S + 'keywords.mjs', 'suggest', '--seeds', 'casting', '--data', data]), (e) => e.code === 1 && /--online/.test(e.stderr));
  assert.equal(hits.length, 0);
  const t0 = Date.now();
  const err = await run(process.execPath, [S + 'keywords.mjs', 'suggest', '--seeds', 'casting, limited, after', '--online', '--api', `${base}/ac`, '--allow-private', '--delay', 'abc', '--data', data]).then(() => null, (e) => e);
  assert.ok(Date.now() - t0 >= 1400, 'an unreadable --delay falls back to the 1.5 s floor, not to no delay');
  assert.equal(err?.code, 3);
  const saved = JSON.parse(readFileSync(join(data, 'collected', 'suggestions.json'), 'utf8'));
  assert.equal(saved.status, 'partial');
  assert.deepEqual(saved.rows.map((r) => r.suggestion), ['casting near me', 'casting price']);
  assert.ok(!hits.some((h) => h.url.includes('q=after')), 'no request after a 429');
  const consent = await run(process.execPath, [S + 'keywords.mjs', 'suggest', '--seeds', 'consent, later', '--online', '--api', `${base}/ac`, '--allow-private', '--data', data]).then(() => null, (e) => e);
  assert.equal(consent?.code, 3);
  assert.ok(!hits.some((h) => h.url.includes('q=later')), 'a 200 that is not a suggestion list (a consent page) also stops the run');
  await assert.rejects(run(process.execPath, [S + 'keywords.mjs', 'suggest', '--seeds', 'x', '--online', '--api', 'https://evil.example/ac', '--data', data]), (e) => e.code === 1 && /local tests only/.test(e.stderr));
});

test('dataforseo: off by default, no cap refused, cap checked before the call, dry run without --yes', async () => {
  const data = mkdtempSync(join(tmpdir(), 'seo-loop-dfs-'));
  const conf = (d) => {
    const p = join(data, `c${Math.random()}.json`);
    writeFileSync(p, JSON.stringify({ site: B, dataDir: data, ...(d ? { dataforseo: d } : {}) }));
    return p;
  };
  const env = { ...process.env, DATAFORSEO_LOGIN: 'me', DATAFORSEO_PASSWORD: 'pw' };
  const args = (c, extra = []) => [S + 'dataforseo.mjs', '--config', c, '--keywords', 'casting agency, rare thing', '--location-code', '2704', '--language-code', 'vi', '--api', `${base}/dfs`, '--allow-private', ...extra];
  const before = hits.length;
  await assert.rejects(run(process.execPath, args(conf(null), ['--yes']), { env }), (e) => e.code === 1 && /disabled/.test(e.stderr));
  await assert.rejects(run(process.execPath, args(conf({ enabled: true }), ['--yes']), { env }), (e) => e.code === 1 && /spending cap/.test(e.stderr));
  await assert.rejects(run(process.execPath, args(conf({ enabled: true, maxSpendUsd: 0.05 }), ['--yes']), { env }), (e) => e.code === 2 && /Refused/.test(e.stderr));
  await assert.rejects(run(process.execPath, args(conf({ enabled: true, maxSpendUsd: 1 }), ['--yes']), { env: { ...process.env, DATAFORSEO_LOGIN: '' } }), (e) => e.code === 1);
  const dry = await run(process.execPath, args(conf({ enabled: true, maxSpendUsd: 1 })), { env });
  assert.match(dry.stdout, /Dry run\. Nothing was sent/);
  assert.equal(hits.length, before, 'not one request so far');
  assert.ok(!existsSync(join(data, 'dataforseo-ledger.json')));

  const capped = conf({ enabled: true, maxSpendUsd: 0.15 });
  await run(process.execPath, args(capped, ['--yes']), { env });
  assert.equal(hits.length, before + 1);
  assert.equal(hits.at(-1).auth, 'Basic ' + Buffer.from('me:pw').toString('base64'));
  const vol = JSON.parse(readFileSync(join(data, 'collected', 'volumes-dataforseo.json'), 'utf8'));
  assert.deepEqual(vol.rows, [{ keyword: 'casting agency', volume: 320 }], 'a null volume is left out, not saved as 0');
  assert.equal(JSON.parse(readFileSync(join(data, 'dataforseo-ledger.json'), 'utf8')).spentUsd, 0.09);
  await assert.rejects(run(process.execPath, args(capped, ['--yes']), { env }), (e) => e.code === 2 && /would pass the cap/.test(e.stderr), 'the ledger makes the second run cross the cap');
  assert.equal(hits.length, before + 1);

  const data2 = mkdtempSync(join(tmpdir(), 'seo-loop-dfs-'));
  const c2 = join(data2, 'c.json');
  writeFileSync(c2, JSON.stringify({ site: B, dataDir: data2, dataforseo: { enabled: true, maxSpendUsd: 1 } }));
  const a2 = (api) => [S + 'dataforseo.mjs', '--config', c2, '--keywords', 'x', '--location-code', '2704', '--language-code', 'vi', '--api', api, '--allow-private', '--yes'];
  await assert.rejects(run(process.execPath, a2(`${base}/dfs500`), { env }), (e) => e.code === 3);
  assert.equal(JSON.parse(readFileSync(join(data2, 'dataforseo-ledger.json'), 'utf8')).spentUsd, 0.09, 'an error without a reported cost may still be billed: the estimate is counted');
  await assert.rejects(run(process.execPath, a2('https://evil.example/v3'), { env }), (e) => e.code === 1 && /local tests only/.test(e.stderr), 'credentials never go to another host');
  await assert.rejects(run(process.execPath, a2(`${base}/dfsdrop`), { env }), (e) => e.code === 3);
  const led = JSON.parse(readFileSync(join(data2, 'dataforseo-ledger.json'), 'utf8'));
  assert.equal(led.spentUsd, 0.18, 'a dropped connection after sending is booked at the estimate, not at 0');
  assert.ok(led.calls.every((c) => c.state === 'settled'));
  assert.ok(!existsSync(join(data2, 'dataforseo-ledger.json.lock')), 'the lock is released');
  writeFileSync(join(data2, 'dataforseo-ledger.json.lock'), '1');
  await assert.rejects(run(process.execPath, a2(`${base}/dfs`), { env }), (e) => e.code === 2 && /another run/.test(e.stderr), 'a second run at the same time is refused');

  // a failed run never erases volumes already paid for
  const good = JSON.parse(readFileSync(join(data, 'collected', 'volumes-dataforseo.json'), 'utf8'));
  const c3 = conf({ enabled: true, maxSpendUsd: 5 });
  await assert.rejects(run(process.execPath, [...args(c3, ['--yes'])].map((x) => (x === `${base}/dfs` ? `${base}/dfs500` : x)), { env }), (e) => e.code === 3);
  assert.deepEqual(JSON.parse(readFileSync(join(data, 'collected', 'volumes-dataforseo.json'), 'utf8')).rows, good.rows);
  assert.equal(JSON.parse(readFileSync(join(data, 'collected', 'volumes-dataforseo-failed.json'), 'utf8')).status, 'failed');
});
