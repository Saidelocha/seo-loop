// Brief 0.6, phase 2: the dashboard says what the run did, what to decide, what to do; every pillar has a legend and an
// honest state (healthy, thin, problems, not measured); the page speaks en or fr; Off-page "green" no longer hides a
// handful of links from one site. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, readdirSync, utimesSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '../skills/seo-loop/scripts/lib/dashboard.mjs';
import { stateOf } from '../skills/seo-loop/scripts/lib/pillars-state.mjs';
import { fewSources } from '../skills/seo-loop/scripts/lib/linksites.mjs';
import { t, LANGS, DICT } from '../skills/seo-loop/scripts/lib/i18n.mjs';
import { PILLARS } from '../skills/seo-loop/scripts/lib/health.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/actions-run/', import.meta.url).pathname;
const SITE = 'https://example.com';
const P = (colour, errors = 0, warnings = 0, more = {}) => ({ name: 'X', colour, errors, warnings, notes: [], ...more });
const A = (who, code, why, more = {}) => ({ id: code, kind: 'finding', code, pillar: 2, severity: 'warn', who, why, reliability: 'signal', reliabilityKey: 'script', reliabilityArgs: { source: 'audit' }, reliabilityWhy: 'counted', count: 1, urls: [`${SITE}/a`], msg: why, impact: 1, effort: 1, ...more });
const CARD = (more = {}) => ({
  version: 1, at: '2026-12-05T00:00:00Z', site: SITE, sources: {},
  pillars: { 2: P('amber', 0, 2, { name: 'On-page' }), 12: P('green', 0, 0, { name: 'Off-page' }), 3: P('grey', 0, 0, { name: 'Performance' }) },
  actions: [A('decide', 'NEAR_DUPLICATE', 'two pages are 47% alike'), A('owner', 'AUTHOR_NOT_VISIBLE', 'the author is not shown'), A('claude', 'TITLE_MISSING', 'a page has no title')],
  decided: [], council: { status: 'not run' }, findings: [], ...more,
});
const sectionOf = (html, id) => (html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`)) || [''])[0];

test('stateOf: healthy, thin, problems, not measured; thin is never read as a pass', () => {
  assert.equal(stateOf(P('green'), []), 'healthy');
  assert.equal(stateOf(P('grey'), []), 'unmeasured');
  assert.equal(stateOf(P('red', 1), []), 'problem');
  assert.equal(stateOf(P('amber', 0, 2), []), 'problem');
  assert.equal(stateOf(P('amber'), []), 'thin', 'partly measured, no finding');
  assert.equal(stateOf(P('green'), [{ code: 'LINK_FEW_SOURCES' }]), 'thin');
  assert.equal(stateOf(P('green'), [{ code: 'LOW_VOLUME' }]), 'thin');
  assert.equal(stateOf(undefined, []), 'unmeasured');
});

test('render: three blocks in order (done by the run, to decide, to do), each action in its block', () => {
  const fixes = { site: SITE, at: '2026-12-05T02:00:00Z', status: 'ready', branch: 'seo/fixes-1', items: [{ finding: 'TITLE_MISSING', url: `${SITE}/a`, change: 'added a title' }] };
  const html = render([CARD()], { fixes });
  const idx = ['done', 'decide', 'todo', 'pillars'].map((id) => html.indexOf(`<section id="${id}"`));
  assert.ok(idx.every((i) => i > 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]), `order: ${idx}`);
  assert.match(sectionOf(html, 'decide'), /two pages are 47% alike/);
  assert.doesNotMatch(sectionOf(html, 'decide'), /author is not shown/);
  assert.match(sectionOf(html, 'todo'), /the author is not shown/);
  assert.match(sectionOf(html, 'done'), /1 fix\(es\) ready<\/strong> on branch <code>seo\/fixes-1<\/code>/);
  assert.match(sectionOf(html, 'done'), /a page has no title/, 'what the run will do on its own is said in the first block');
  assert.match(sectionOf(html, 'decide'), /class="big[^"]*">1</, 'one dominant number per block');
});

test('render: every pillar has a legend (what it measures) and a state; the four states are explained', () => {
  const html = render([CARD({ findings: [{ severity: 'info', code: 'LINK_FEW_SOURCES', url: '', pillar: 12 }] })]);
  const pil = sectionOf(html, 'pillars');
  for (const s of ['Measured, healthy', 'Measured, thin', 'Problems found', 'Not measured']) assert.match(pil, new RegExp(s), s);
  assert.match(pil, /Who links to you from other sites/, 'Off-page says what it measures');
  assert.match(pil, /Off-page[\s\S]*Measured, thin/, 'green with few linking sites is thin, not healthy');
  assert.match(pil, /On-page[\s\S]*Problems found/);
  assert.match(pil, /Performance[\s\S]*Not measured/);
});

test('i18n: en and fr have the same keys, none empty, every pillar has a name and a legend in both', () => {
  assert.deepEqual(LANGS, ['en', 'fr']);
  assert.deepEqual(Object.keys(DICT.en).sort(), Object.keys(DICT.fr).sort());
  for (const l of LANGS) {
    for (const [k, v] of Object.entries(DICT[l])) assert.ok(typeof v === 'string' && v.trim(), `${l}.${k}`);
    for (const n of Object.keys(PILLARS)) assert.ok(DICT[l][`pillar.${n}.name`] && DICT[l][`pillar.${n}.measures`], `${l} pillar ${n}`);
  }
  assert.equal(t('fr')('rel.under-min', { impr: 3, min: 200 }), '3 impressions, sous le seuil de 200 impressions : les positions sont du bruit');
});

test('render: fr speaks fr (html lang, headings, states), keeps Vietnamese letters, and still escapes', () => {
  const html = render([CARD({ actions: [A('decide', 'X', 'Hà Nội: tiêu đề <b>dài</b>')] })], { lang: 'fr' });
  assert.match(html, /<html lang="fr">/);
  assert.match(sectionOf(html, 'decide'), /À décider/);
  assert.match(sectionOf(html, 'todo'), /À faire par toi/);
  assert.match(sectionOf(html, 'done'), /Fait par le passage/);
  assert.match(html, /Hà Nội: tiêu đề &lt;b&gt;dài&lt;\/b&gt;/);
  assert.match(sectionOf(html, 'pillars'), /Mesuré, en bonne santé/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.doesNotMatch(render([CARD()], { lang: 'zz' }), /À décider/, 'an unknown language falls back to en');
});

test('render: an old card (no who, no state, no figures) still renders', () => {
  const old = { version: 1, at: '2026-12-01T00:00:00Z', site: SITE, sources: {}, pillars: { 2: { name: 'On-page', colour: 'red', errors: 1, warnings: 0, notes: [] } }, actions: [{ code: 'TITLE_MISSING', pillar: 2, severity: 'error', count: 1, impact: 1, effort: 1, msg: 'no title', urls: [`${SITE}/a`] }], council: { status: 'not run' }, findings: [] };
  const html = render([old]);
  assert.match(html, /TITLE_MISSING/);
  assert.match(html, /no title/);
});

test('fewSources: counts distinct sites outside your own, from live links and the Search Console list; threshold and own sites are configurable', () => {
  const bl = { targets: [
    { status: 'live', linkUrl: 'https://www.blog.one.example/x' }, { status: 'live', url: 'https://sub.blog.one.example/y' },
    { status: 'found', url: 'https://not-live.example/' }, { status: 'live', linkUrl: 'https://mine.example.org/z' }] };
  const gsc = { rows: [{ table: 'external-sites', site: 'two.example.net', linkingPages: 3 }, { table: 'external-pages', page: `${SITE}/`, links: 4, sites: 1 }] };
  const r = fewSources(bl, gsc, SITE, { ownSites: ['mine.example.org'] });
  assert.equal(r.n, 2, 'blog.one.example (www and sub counted once) and two.example.net; mine.example.org is yours');
  assert.equal(r.finding.code, 'LINK_FEW_SOURCES');
  assert.equal(r.finding.severity, 'info');
  assert.equal(r.finding.pillar, 12);
  assert.equal(fewSources(bl, gsc, SITE, { ownSites: ['mine.example.org'], min: 1 }).finding, null, 'above the threshold: no finding');
  assert.equal(fewSources({ targets: [] }, null, SITE).n, 0);
  assert.equal(fewSources({ targets: [] }, null, SITE).finding.code, 'LINK_FEW_SOURCES');
});

function replay(extra = {}) {
  const d = mkdtempSync(join(tmpdir(), 'seo-dash2-'));
  cpSync(FIX, d, { recursive: true });
  for (const [f, j] of Object.entries(extra)) writeFileSync(join(d, f), JSON.stringify(j));
  for (const f of ['keywords.json', 'backlinks.json']) utimesSync(join(d, f), new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T10:00:00Z'));
  return d;
}
const health = (d, more = []) => run(process.execPath, [join(S, 'health.mjs'), '--data', d, '--base', SITE, '--now', '2026-12-05T12:00:00.000Z', ...more], { cwd: d });
const lastCard = (d) => JSON.parse(readFileSync(join(d, 'health', readdirSync(join(d, 'health')).sort().at(-1)), 'utf8'));

test('health.mjs on the real-shaped run: Off-page is green by colour but thin by state (one linking site, yours)', async () => {
  const d = replay();
  await health(d);
  const c = lastCard(d);
  assert.equal(c.pillars[12].colour, 'green');
  assert.equal(c.pillars[12].state, 'thin');
  assert.ok(c.findings.some((f) => f.code === 'LINK_FEW_SOURCES' && f.pillar === 12));
  assert.equal(c.pillars[2].state, 'problem');
  assert.equal(c.pillars[3].state, 'thin', 'PageSpeed missing but the audit read: partly measured is thin, not healthy');
  // rules.ownSites and rules.minLinkingSites come from the config
  const e = replay({ 'cfg.json': { rules: { minLinkingSites: 0 } } });
  await health(e, ['--config', join(e, 'cfg.json')]);
  assert.equal(lastCard(e).pillars[12].state, 'healthy', 'a threshold of 0 never calls it thin');
});

test('dashboard.mjs: lang from the config or --lang; an unknown language is refused', async () => {
  const d = replay({ 'cfg.json': { lang: 'fr' } });
  await health(d);
  await run(process.execPath, [join(S, 'dashboard.mjs'), '--data', d, '--base', SITE, '--config', join(d, 'cfg.json')], { cwd: d });
  assert.match(readFileSync(join(d, 'dashboard.html'), 'utf8'), /<html lang="fr">/);
  await run(process.execPath, [join(S, 'dashboard.mjs'), '--data', d, '--base', SITE, '--lang', 'en'], { cwd: d });
  assert.match(readFileSync(join(d, 'dashboard.html'), 'utf8'), /<html lang="en">/);
  await assert.rejects(run(process.execPath, [join(S, 'dashboard.mjs'), '--data', d, '--base', SITE, '--lang', 'zz'], { cwd: d }), (e) => e.code === 1 && /lang/.test(e.stderr));
});
