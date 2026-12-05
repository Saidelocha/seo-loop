// Phase 4: the dashboard page built from saved report cards. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, fixesFor } from '../skills/seo-loop/scripts/lib/dashboard.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const SITE = 'https://example.com';
const CARD = (at, colour = 'amber', more = {}) => ({
  version: 1, at, site: SITE,
  sources: { audit: { ok: true, at, error: null } },
  pillars: { 1: { name: 'Crawl and indexation', colour: 'green', errors: 0, warnings: 0, notes: [] }, 2: { name: 'On-page', colour, errors: colour === 'red' ? 1 : 0, warnings: 2, notes: ['a note'] } },
  actions: [{ code: 'TITLE_LENGTH', pillar: 2, severity: 'warn', count: 2, impact: 1, effort: 1, msg: '66 chars', urls: [`${SITE}/a | ${SITE}/b`] }],
  council: { status: 'not run', detail: 'no council.json' },
  findings: [{ severity: colour === 'red' ? 'error' : 'warn', code: colour === 'red' ? 'TITLE_MISSING' : 'TITLE_LENGTH', url: `${SITE}/a`, pillar: 2, key: `${colour === 'red' ? 'TITLE_MISSING' : 'TITLE_LENGTH'}|${SITE}/a`, source: 'audit' }],
  ...more,
});

test('render: nothing to show is null, never an empty "all clear" page', () => {
  assert.equal(render([]), null);
  assert.equal(render([{ at: 'x' }]), null);
});

test('render: colours, counts, paths, the change since the last card, and the withheld verdict', () => {
  const html = render([CARD('2026-11-01T00:00:00Z', 'amber'), CARD('2026-12-01T00:00:00Z', 'red')]);
  assert.match(html, /1 with problems/); // the colour counts became the four honest states (brief 0.6, phase 2)
  assert.match(html, /<code>\/a \| \/b<\/code>/);
  assert.match(html, /Verdict withheld: council not run/);
  assert.match(html, /\+ error TITLE_MISSING \/a/);
  assert.match(html, /2 card\(s\) in the history/);
  assert.doesNotMatch(html, /<script|src="http|href="http/i);
});

test('render: values from the site are escaped, never markup', () => {
  const bad = CARD('2026-12-01T00:00:00Z', 'amber', { actions: [{ code: '<img src=x onerror=alert(1)>', pillar: 2, severity: 'warn', count: 1, impact: 1, effort: 1, msg: '"><script>alert(1)</script>', urls: [] }] });
  const html = render([bad]);
  assert.doesNotMatch(html, /<script>alert|<img src=x/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('render: the history keeps the last N cards of the same site only', () => {
  const cards = Array.from({ length: 15 }, (_, i) => CARD(`2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`));
  cards.push({ ...CARD('2026-01-10T12:00:00Z'), site: 'https://other.example.net' });
  const html = render(cards, { max: 12 });
  assert.equal((html.match(/<th scope="col">2026-/g) || []).length, 12);
  assert.match(html, /15 card\(s\) in the history/);
  assert.doesNotMatch(html, /other\.example\.net/);
});

test('fixes: shown for this site with their branch; another site, an unknown status or a failure are never "ready"', () => {
  const ready = { site: SITE, status: 'ready', at: '2026-12-01T01:00:00Z', branch: 'seo/fixes-2026-12', items: [{ finding: 'TITLE_LENGTH', url: `${SITE}/a`, change: 'title cut to 58 chars', file: 'app/a/page.tsx' }] };
  let html = render([CARD('2026-12-01T00:00:00Z')], { fixes: ready });
  assert.match(html, /1 fix\(es\) ready<\/strong> on branch <code>seo\/fixes-2026-12<\/code>/);
  assert.match(html, /Nothing is pushed/);
  const c = CARD('2026-12-01T00:00:00Z');
  assert.equal(fixesFor({ ...ready, site: 'https://other.example.net' }, c), null);
  assert.equal(fixesFor({ ...ready, status: 'done' }, c), null);
  assert.equal(fixesFor({ ...ready, at: '2026-11-01T00:00:00Z' }, c), null);
  assert.ok(fixesFor({ ...ready, site: `${SITE}/` }, c));
  html = render([CARD('2026-12-01T00:00:00Z')], { fixes: { ...ready, status: 'failed', error: 'build broke' } });
  assert.match(html, /The fix step failed: build broke\. Nothing was changed\./);
  assert.doesNotMatch(html, /fix\(es\) ready/);
});

test('dashboard.mjs: writes dashboard.html next to the cards, exit 2 when there is no card', async () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-dash-'));
  await assert.rejects(run(process.execPath, [join(S, 'dashboard.mjs'), '--data', d, '--base', SITE]), (e) => e.code === 2 && /run health\.mjs first/.test(e.stderr));
  mkdirSync(join(d, 'health'));
  writeFileSync(join(d, 'health', '2026-12-01T00-00-00-000Z.json'), JSON.stringify(CARD('2026-12-01T00:00:00Z')));
  writeFileSync(join(d, 'health', '2026-12-02T00-00-00-000Z.json'), '{ not json');
  const r = await run(process.execPath, [join(S, 'dashboard.mjs'), '--data', d, '--base', SITE]);
  assert.match(r.stdout, /dashboard\.html/);
  assert.ok(existsSync(join(d, 'dashboard.html')));
  assert.match(readFileSync(join(d, 'dashboard.html'), 'utf8'), /SEO health: https:\/\/example\.com/);
});

test('review: an inherited key is not a colour; a failed step of the run is shown on the page', () => {
  const card = CARD('2026-12-01T00:00:00Z');
  card.pillars[2].colour = 'constructor';
  const html = render([card], { run: { site: SITE, at: '2026-12-01T00:00:00Z', steps: [{ step: 'audit', ok: false, error: '<b>down</b>' }] } });
  assert.doesNotMatch(html, /native code|tile constructor/);
  assert.match(html, /This run \(2026-12-01\): audit failed \(&lt;b&gt;down&lt;\/b&gt;\)/);
});
