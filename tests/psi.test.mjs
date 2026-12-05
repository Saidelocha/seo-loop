// psi.mjs: parsing (no network) and the rate-limit contract against a fake API on 127.0.0.1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePsi } from '../skills/seo-loop/scripts/psi.mjs';

// Shape of a v5 answer, trimmed. Field names from the API reference; CLS percentile is an integer x100.
const metrics = { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2300, category: 'FAST' }, INTERACTION_TO_NEXT_PAINT: { percentile: 250, category: 'AVERAGE' }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12, category: 'AVERAGE' } };
const answer = (url, { le, origin, perf = 0.87 } = {}) => ({
  id: url,
  loadingExperience: le,
  originLoadingExperience: origin,
  lighthouseResult: {
    categories: { performance: { score: perf }, accessibility: { score: 1 }, 'best-practices': { score: 0.5 }, seo: { score: null } },
    audits: { 'largest-contentful-paint': { numericValue: 3120.4 }, 'cumulative-layout-shift': { numericValue: 0.04321 } },
  },
});

test('parse: scores, lab, page field data, CLS divided by 100, a null score stays null', () => {
  const r = parsePsi(answer('https://e.com/a', { le: { id: 'https://e.com/a', metrics, overall_category: 'AVERAGE' } }), 'https://e.com/a', 'mobile');
  assert.equal(r.ok, true);
  assert.deepEqual(r.scores, { performance: 87, accessibility: 100, 'best-practices': 50, seo: null });
  assert.deepEqual(r.lab, { LCP: 3120, CLS: 0.043 });
  assert.equal(r.field.metrics.CLS.p75, 0.12);
  assert.equal(r.field.metrics.LCP.verdict, 'good');
  assert.equal(r.field.metrics.INP.verdict, 'needs improvement');
  assert.equal(r.field.overall, 'needs improvement');
  const ag = answer('https://e.com/a');
  ag.lighthouseResult.categories['agentic-browsing'] = { score: 0.42 };
  assert.equal(parsePsi(ag, 'https://e.com/a', 'mobile').scores['agentic-browsing'], 42, '--agentic answers are read');
  assert.equal('agentic-browsing' in r.scores, false, 'and absent when not asked');
});

test('parse: no field data is said, origin data is never passed off as the page', () => {
  const none = parsePsi(answer('https://e.com/a', { le: { id: 'https://e.com/a' } }), 'https://e.com/a', 'mobile');
  assert.equal(none.field, null);
  assert.equal(none.originField, null);
  assert.match(none.fieldNote, /no field data/);
  const fb = parsePsi(answer('https://e.com/a', { le: { id: 'https://e.com/', metrics, origin_fallback: true } }), 'https://e.com/a', 'mobile');
  assert.equal(fb.field, null, 'origin fallback is not the page');
  assert.equal(fb.originField.metrics.LCP.p75, 2300);
  assert.match(fb.fieldNote, /origin/);
  const byId = parsePsi(answer('https://e.com/a', { le: { id: 'https://e.com', metrics } }), 'https://e.com/a', 'mobile');
  assert.equal(byId.field, null, 'an origin id on a page URL is a fallback even without the flag');
});

test('parse: the two answer shapes seen live on 2026-12-02 (APIs Explorer, real v5 calls)', () => {
  // developer.mozilla.org: page data, overall FAST, initial_url, no origin_fallback key at all.
  const mdn = { id: 'https://developer.mozilla.org/en-US/', loadingExperience: { id: 'https://developer.mozilla.org/en-US/', metrics: { CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 4, distributions: [{ min: 0, max: 10, proportion: 0.9427 }], category: 'FAST' }, EXPERIMENTAL_TIME_TO_FIRST_BYTE: { percentile: 497, category: 'FAST' }, FIRST_CONTENTFUL_PAINT_MS: { percentile: 900, category: 'FAST' }, INTERACTION_TO_NEXT_PAINT: { percentile: 55, category: 'FAST' }, LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1200, category: 'FAST' } }, overall_category: 'FAST', initial_url: 'https://developer.mozilla.org/en-US/' }, originLoadingExperience: { id: 'https://developer.mozilla.org', metrics: {} }, lighthouseResult: { categories: { performance: { score: 0.9 } }, audits: {} } };
  const m = parsePsi(mdn, 'https://developer.mozilla.org/en-US/', 'desktop');
  assert.equal(m.field.metrics.CLS.p75, 0.04, 'percentile 4 with a first bucket ending at 10: x100');
  assert.equal(m.field.metrics.INP.p75, 55);
  assert.equal(m.field.overall, 'good');
  // A real small site (anonymised): loadingExperience holds only initial_url, no originLoadingExperience, a run warning.
  const slow = { id: 'https://example.org/', loadingExperience: { initial_url: 'https://example.org/' }, lighthouseResult: { runWarnings: ['The page loaded too slowly to finish within the time limit. Results may be incomplete.'], categories: { performance: { score: 0.61 } }, audits: {} } };
  const d = parsePsi(slow, 'https://example.org/', 'desktop');
  assert.equal(d.ok, true);
  assert.equal(d.scores.performance, 61);
  assert.equal(d.field, null);
  assert.equal(d.originField, null);
  assert.match(d.fieldNote, /no field data/);
  assert.match(d.warnings[0], /too slowly/, 'a Lighthouse run warning is carried, not dropped');
});

test('parse: a Lighthouse runtime error or a missing result is a failure, not a score of 0', () => {
  const r = parsePsi({ lighthouseResult: { runtimeError: { code: 'FAILED_DOCUMENT_REQUEST', message: 'boom' }, categories: { performance: { score: 0 } } } }, 'https://e.com/', 'mobile');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'LIGHTHOUSE_FAILED_DOCUMENT_REQUEST');
  assert.equal(r.scores, undefined);
  assert.equal(parsePsi({}, 'https://e.com/', 'mobile').error, 'NO_LIGHTHOUSE_RESULT');
  const empty = parsePsi({ lighthouseResult: { categories: { performance: { score: null } } } }, 'https://e.com/', 'mobile');
  assert.equal(empty.ok, false, 'an answer without a single score is a failure, not a success with dashes');
  assert.equal(empty.error, 'NO_SCORES');
});

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
let server, api;
const seen = [];
before(async () => {
  server = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams;
    seen.push(q);
    const url = q.get('url');
    if (url.endsWith('/limited')) {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 429, message: "Quota exceeded for quota metric 'Queries' and limit 'Queries per day'" } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    const body = answer(url, { le: { id: url } });
    if (q.getAll('category').includes('AGENTIC_BROWSING')) body.lighthouseResult.categories['agentic-browsing'] = { score: 1 };
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${server.address().port}/pagespeedonline/v5/runPagespeed`;
});
after(() => server?.close());

test('psi end to end: a 429 stops the run, nothing becomes 0, the key never leaks', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-loop-psi-'));
  const out = join(tmp, 'psi.json');
  const args = [S + 'psi.mjs', '--base', 'https://e.com', '--url', 'https://e.com/', '--url', 'https://e.com/limited', '--url', 'https://e.com/after', '--url', 'https://evil.example/x', '--api', api, '--allow-private', '--delay', '0', '--out', out, '--data', tmp];
  const err = await run(process.execPath, args, { env: { ...process.env, PSI_API_KEY: 'sekret-key-123' } }).then(() => null, (e) => e);
  assert.equal(err?.code, 3, 'a failed run exits 3');
  const saved = readFileSync(out, 'utf8');
  const r = JSON.parse(saved);
  assert.deepEqual(r.results.map((x) => x.error || 'ok'), ['ok', 'RATE_LIMITED', 'NOT_RUN']);
  assert.equal(seen.length, 2, 'nothing is requested after the 429');
  assert.ok(!seen.some((q) => q.get('url').includes('evil')), 'a URL of another site is dropped');
  assert.equal(seen[0].get('key'), 'sekret-key-123', 'the key is sent to the API');
  assert.deepEqual(seen[0].getAll('category'), ['PERFORMANCE', 'ACCESSIBILITY', 'BEST_PRACTICES', 'SEO'], 'enum names of the discovery document, not lower case');
  assert.equal(seen[0].get('strategy'), 'MOBILE');
  assert.ok(!saved.includes('sekret') && !err.stdout.includes('sekret'), 'and never written or printed');
  assert.match(err.stdout, /FAILED: RATE_LIMITED/);
  assert.match(err.stdout, /Queries per day/);
  assert.match(err.stdout, /no field data/);
  assert.equal(r.results[0].scores.performance, 87);
});

test('psi: --max must be a number, --api must be local, no URL at all is a failure', async () => {
  await assert.rejects(run(process.execPath, [S + 'psi.mjs', '--base', 'https://e.com', '--url', 'https://other.example/', '--api', api, '--allow-private']), (e) => e.code === 2 && /nothing was measured/.test(e.stderr));
  await assert.rejects(run(process.execPath, [S + 'psi.mjs', '--base', 'https://e.com', '--max', 'abc', '--api', api, '--allow-private']), (e) => e.code === 1 && /--max/.test(e.stderr));
  await assert.rejects(run(process.execPath, [S + 'psi.mjs', '--base', 'https://e.com', '--api', 'https://evil.example/psi']), (e) => e.code === 1 && /local tests only/.test(e.stderr));
});

test('psi: without --allow-private a local API address is refused as a private host', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-loop-psi-'));
  const err = await run(process.execPath, [S + 'psi.mjs', '--base', 'https://e.com', '--api', api, '--delay', '0', '--out', join(tmp, 'p.json'), '--data', tmp]).then(() => null, (e) => e);
  assert.equal(err?.code, 3);
  assert.equal(JSON.parse(readFileSync(join(tmp, 'p.json'), 'utf8')).results[0].error, 'PRIVATE_HOST');
});

test('psi --agentic shows the agentic column, and only then', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-loop-psi-ag-'));
  const base = [S + 'psi.mjs', '--base', 'https://e.com', '--url', 'https://e.com/', '--api', api, '--allow-private', '--delay', '0', '--data', tmp];
  const on = await run(process.execPath, [...base, '--agentic', '--out', join(tmp, 'a.json')]);
  assert.match(on.stdout, /\| SEO \| agentic \| field LCP/);
  const rows = on.stdout.split('\n').filter((l) => l.startsWith('| '));
  assert.equal(rows.length, 2, 'header and one row');
  assert.equal(rows[1].split('|').length, rows[0].split('|').length, 'the row has the agentic cell too');
  assert.equal(rows[1].split('|')[7].trim(), '100', 'agentic score shown under its header');
  const off = await run(process.execPath, [...base, '--out', join(tmp, 'b.json')]);
  assert.doesNotMatch(off.stdout, /agentic/);
});
