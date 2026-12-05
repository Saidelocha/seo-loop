// Phase 2, pillar 12: the Search Console Links report reader. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLinks, crossCheck, summarise } from '../skills/seo-loop/scripts/lib/gsclinks.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const EX = JSON.parse(readFileSync(new URL('../examples/gsc-links.json', import.meta.url), 'utf8'));
const B = 'https://example.com';

test('the example file reads cleanly, every table filled', () => {
  const r = readLinks(EX, B);
  assert.equal(r.ok, true);
  assert.equal(r.rows, 6);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(Object.keys(r.tables).sort(), ['external-pages', 'external-sites', 'external-text', 'internal-pages']);
  assert.equal(summarise(r).sites[0].site, 'directory.example.org');
});

test('a failed, foreign, unknown or empty file is refused, never read as zero links', () => {
  assert.match(readLinks({ ...EX, status: 'failed', error: 'login wall' }, B).refused, /collection failed: login wall/);
  assert.match(readLinks({ ...EX, kind: 'queries' }, B).refused, /expected search-console\/links/);
  assert.match(readLinks({ ...EX, site: 'https://other.example.net' }, B).refused, /not https:\/\/example.com/);
  assert.match(readLinks({ ...EX, status: 'done' }, B).refused, /unknown status/);
  assert.match(readLinks({ ...EX, rows: [] }, B).refused, /no usable row/);
  assert.equal(readLinks(null, B).ok, false);
});

test('bad rows are rejected and counted: text numbers, negative, unknown table, off-site page', () => {
  const rows = [
    { table: 'external-sites', site: 'a.example.org', links: '12' },
    { table: 'external-sites', site: 'b.example.org', links: -1 },
    { table: 'backlinks', site: 'c.example.org', links: 1 },
    { table: 'external-pages', page: 'https://evil.example.net/x', links: 3 },
    { table: 'external-sites', site: 'ok.example.org', linkingPages: 4 },
  ];
  const r = readLinks({ ...EX, rows }, B);
  assert.equal(r.rows, 1);
  assert.equal(r.rejected, 4);
  assert.ok(r.warnings.some((w) => /4 row\(s\) with the wrong shape rejected/.test(w)));
});

test('partial, screenshot and capped tables are said out loud', () => {
  const big = Array.from({ length: 1000 }, (_, i) => ({ table: 'external-sites', site: `s${i}.example.org`, linkingPages: 1 }));
  const r = readLinks({ ...EX, status: 'partial', error: 'stopped at page 3', method: 'screenshot', rows: big }, B);
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => /partial collection: stopped at page 3/.test(w)));
  assert.ok(r.warnings.some((w) => /screenshot/.test(w)));
  assert.ok(r.warnings.some((w) => /1000 rows, the interface cap/.test(w)));
});

test('a Domain property accepts its subdomains and refuses another domain', () => {
  const dom = { ...EX, site: 'sc-domain:example.com', rows: [{ table: 'external-pages', page: 'https://blog.example.com/p', links: 2 }] };
  assert.equal(readLinks(dom, B).ok, true);
  assert.equal(readLinks({ ...dom, site: 'sc-domain:other.com' }, B).ok, false);
});

test('cross-check: a root-domain match is "seen", a missing site is never "no link"', () => {
  const r = readLinks(EX, B);
  const lines = crossCheck(r, [
    { id: 'dir', status: 'sent', url: 'https://www.directory.example.org/listing' },
    { id: 'sub', status: 'live', url: 'https://blog.example.net/post' },
    { id: 'gone', status: 'live', url: 'https://nowhere.example.info/' },
    { id: 'draft', status: 'drafted', url: 'https://example.net/' },
  ]);
  assert.deepEqual(lines.map((l) => [l.id, l.seen]), [['dir', true], ['sub', true], ['gone', false]]);
  assert.match(lines[0].msg, /not live yet/);
  assert.match(lines[2].msg, /trust the page/);
});

test('links.mjs gsc: prints the newest file, refuses a failed one with exit 2', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-gsc-'));
  mkdirSync(join(tmp, 'collected'));
  writeFileSync(join(tmp, 'collected', 'gsc-links-2026-11-01.json'), JSON.stringify({ ...EX, status: 'failed', error: 'old' }));
  writeFileSync(join(tmp, 'collected', 'gsc-links-2026-12-03.json'), JSON.stringify(EX));
  const ok = await run('node', [join(S, 'links.mjs'), 'gsc', '--base', B, '--data', tmp]);
  assert.match(ok.stdout, /6 rows/);
  assert.match(ok.stdout, /directory\.example\.org: 25 linking page\(s\) to 2 of your pages/);
  await assert.rejects(run('node', [join(S, 'links.mjs'), 'gsc', '--base', B, '--data', tmp, '--file', join(tmp, 'collected', 'gsc-links-2026-11-01.json')]), (e) => e.code === 2 && /REFUSED.*not zero links/.test(e.stderr));
});
