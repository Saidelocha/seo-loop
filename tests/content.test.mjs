// Phase 2, pillars 10 and 11: script checks on content, the judge queue and the thresholds. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pageFacts, contentChecks, entityChecks, judgeItems, entityItems, verdictOf, countFigures, visibleText } from '../skills/seo-loop/scripts/lib/content.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/content/', import.meta.url).pathname;
const B = 'https://example.com';
const codes = (l) => l.map((i) => i.code).sort();
const art = (ld, body, head = '') => `<html><head>${head}<script type="application/ld+json">${JSON.stringify({ '@type': 'Article', ...ld })}</script></head><body><main>${body}</main></body></html>`;
const NOW = Date.parse('2026-12-03T00:00:00Z');

test('verdict thresholds: 0.90 accepts, 0.10 refuses, between and garbage are unverified', () => {
  assert.equal(verdictOf(0.9), 'accept');
  assert.equal(verdictOf(1), 'accept');
  assert.equal(verdictOf(0.8999), 'unverified');
  assert.equal(verdictOf(0.5), 'unverified');
  assert.equal(verdictOf(0.1), 'refuse');
  assert.equal(verdictOf(0), 'refuse');
  for (const bad of [undefined, null, '0.95', NaN, Infinity, -0.1, 1.2, true]) assert.equal(verdictOf(bad), 'unverified', String(bad));
});

test('figures: percentages and numbers of 10 or more count; years, dates and small numbers do not', () => {
  assert.equal(countFigures('In 2026 we had 3 cats. 45% grew, 1,200 users, 12 projects.'), 3);
  assert.equal(countFigures('Published 2026-11-15 and 03/04/2025, then in 1999.'), 0);
});

test('visible text drops scripts, hidden elements and display:none', () => {
  const v = visibleText('<body><p>Shown</p><div hidden>Ghost</div><span style="display: none">Phantom</span><script>var x="Script"</script></body>');
  assert.match(v, /Shown/);
  assert.doesNotMatch(v, /Ghost|Phantom|Script/);
});

test('a clean article raises nothing', () => {
  const f = pageFacts(art({ headline: 'How to build a site', author: { name: 'Mai Tran' }, datePublished: '2026-10-01', dateModified: '2026-11-01' }, '<h1>How to build a site</h1><p>It takes four weeks.</p><p>By Mai Tran, <time datetime="2026-10-01">1 Oct</time></p>'), `${B}/a`, B);
  assert.deepEqual(contentChecks(f, {}, NOW), []);
});

test('byline, author visibility, author name, dates, headline: each fires on its own defect', () => {
  const none = pageFacts(art({ headline: 'X' }, '<h1>X</h1><p>Short.</p>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(none, {}, NOW)), ['BYLINE_MISSING', 'DATE_MISSING']);
  const hidden = pageFacts(art({ headline: 'X', author: 'Ghost Writer', datePublished: '2026-01-01' }, '<h1>X</h1><p>Short.</p><span hidden>Ghost Writer</span>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(hidden, {}, NOW)), ['AUTHOR_NOT_VISIBLE']);
  const extra = pageFacts(art({ headline: 'X', author: [{ name: 'Jo Bloggs | Editor' }], datePublished: 'last week' }, '<h1>X</h1><p>Jo Bloggs | Editor</p>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(extra, {}, NOW)), ['AUTHOR_NAME_EXTRA', 'DATE_INVALID']);
  const dates = pageFacts(art({ headline: 'Other words', author: 'Jo', datePublished: '2027-01-01', dateModified: '2026-06-01' }, '<h1>X</h1><p>By Jo <time datetime="2026-02-02">x</time></p>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(dates, {}, NOW)), ['DATE_FUTURE', 'DATE_MISMATCH', 'DATE_ORDER', 'HEADLINE_MISMATCH']);
});

test('non-article pages skip byline and date checks; articlePaths opts a section in', () => {
  const html = '<html><body><main><h1>Services</h1><p>We do X.</p></main></body></html>';
  assert.deepEqual(contentChecks(pageFacts(html, `${B}/services`, B), {}, NOW), []);
  assert.deepEqual(codes(contentChecks(pageFacts(html, `${B}/blog/x`, B, { articlePaths: ['/blog/'] }), {}, NOW)), ['BYLINE_MISSING', 'DATE_MISSING']);
});

test('sources and lead: figures without an outside link, no paragraph after the h1, a long lead (info only)', () => {
  const f = pageFacts('<main><h1>T</h1><div>45% and 30% and 1,200 users</div></main>', `${B}/x`, B, { articlePaths: ['/x'] });
  assert.deepEqual(codes(contentChecks(f)), ['BYLINE_MISSING', 'DATE_MISSING', 'LEAD_MISSING', 'SOURCES_NONE']);
  const cited = pageFacts('<main><h1>T</h1><p>45% and 30% and 1,200 users, says <a href="https://stats.example.org/r">the survey</a>.</p><p><a href="/internal">us</a></p></main>', `${B}/x`, B, { articlePaths: ['/x'] });
  assert.equal(cited.citations.length, 1, 'only the outside link is a citation');
  assert.deepEqual(codes(contentChecks(cited)), ['BYLINE_MISSING', 'DATE_MISSING']);
  const long = pageFacts(`<main><h1>T</h1><p>${'word '.repeat(90)}</p></main>`, `${B}/x`, B);
  assert.deepEqual(contentChecks(long).map((i) => [i.code, i.severity]), [['LEAD_LONG', 'info']]);
});

test('entity: same @id with two names, field variants, canonical name, name not visible, none at all', () => {
  const org = (name, extra = {}) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'LocalBusiness', '@id': `${B}/#org`, name, ...extra })}</script>`;
  const p = (path, o, text = 'Example Studio') => pageFacts(`<html><head>${o}</head><body><p>${text}</p></body></html>`, `${B}${path}`, B);
  const facts = [p('/', org('Example Studio', { telephone: '+1 555 0100' })), p('/a', org('Example Studio', { telephone: '+1 555 0100' })), p('/b', org('Example Studios', { telephone: '+1 555 0199' }))];
  const r = entityChecks(facts);
  assert.deepEqual(codes(r), ['ENTITY_FIELD_VARIANTS', 'ENTITY_NAME_NOT_VISIBLE', 'ENTITY_NAME_VARIANTS']);
  assert.equal(r.find((i) => i.code === 'ENTITY_NAME_VARIANTS').url, `${B}/b`, 'points at the page with the minority name');
  assert.deepEqual(entityItems(r)[0].state.names, ['Example Studio', 'Example Studios']);
  assert.deepEqual(codes(entityChecks(facts.slice(0, 2), { entityName: 'Example Co.' })), ['ENTITY_NAME_NOT_CANONICAL']);
  assert.deepEqual(entityChecks(facts.slice(0, 2), { entityName: 'example studio' }), []);
  assert.deepEqual(codes(entityChecks([p('/', '')])), ['ENTITY_NONE']);
});

test('judge items: one per cited claim, per author, per targeted lead; state holds page text only', () => {
  const f = pageFacts(art({ headline: 'T', author: 'Mai Tran' }, '<h1>T</h1><p>It takes 4 weeks, says <a href="https://x.example.org/s">a study</a>.</p>'), `${B}/a`, B);
  const items = judgeItems([f], [{ url: `${B}/a`, query: 'how long' }]);
  assert.deepEqual(items.map((i) => i.check), ['CLAIM_SOURCED', 'AUTHOR_IS_NAMED', 'LEAD_ANSWERS']);
  assert.equal(items[0].state.sourcePassage, null, 'the source passage is fetched by the facts verifier, not invented');
  for (const i of items) assert.ok(i.question && i.yes && i.no && i.evidence.length, i.id);
});

test('end to end: the bad fixture page is flagged, the good one is not; verdict applies the thresholds', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-content-'));
  copyFileSync(join(FIX, 'keywords.json'), join(tmp, 'keywords.json'));
  const { stdout } = await run('node', [join(S, 'content.mjs'), 'check', '--local', FIX, '--data', tmp]);
  assert.match(stdout, /4 of 4 pages read \(3 articles\)/);
  const out = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8'));
  const on = (path) => out.issues.filter((i) => i.url.split(' | ').includes(`${B}${path}`)).map((i) => i.code).sort();
  assert.deepEqual(on('/good'), [], 'good page: no finding');
  assert.deepEqual(on('/'), [], 'home page: no finding');
  assert.deepEqual(on('/vague'), [], 'the vague page passes every script check: only the judge can catch it');
  assert.deepEqual(on('/bad'), ['AUTHOR_NAME_EXTRA', 'AUTHOR_NOT_VISIBLE', 'DATE_FUTURE', 'DATE_MISMATCH', 'DATE_ORDER', 'ENTITY_NAME_NOT_VISIBLE', 'ENTITY_NAME_VARIANTS', 'HEADLINE_MISMATCH', 'LEAD_MISSING', 'SOURCES_NONE']);
  const ids = Object.fromEntries(out.judge.map((j) => [`${j.check}${j.page}`, j.id]));
  const answers = [
    { id: ids[`LEAD_ANSWERS${B}/good`], p: 0.97, by: 'test' },
    { id: ids[`AUTHOR_IS_NAMED${B}/bad`], p: 0.5, by: 'test' },
    { id: out.judge.find((j) => j.check === 'CLAIM_SOURCED').id, p: 0.99, by: 'test' },
    { id: out.judge.filter((j) => j.check === 'CLAIM_SOURCED')[1].id, p: 0.04, by: 'test', evidence: { sourcePassage: 'LCP should be 2.5 seconds or less at the 75th percentile.' } },
    { id: 'NOPE:9', p: 1 },
  ];
  writeFileSync(join(tmp, 'answers.json'), JSON.stringify(answers));
  const v = await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'answers.json'), '--data', tmp]);
  assert.match(v.stdout, /1 accepted, 1 refused, 2 unverified, 5 not judged, 1 answer\(s\) with an unknown id ignored/);
  const after = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).verdicts;
  const claim = after.filter((x) => x.check === 'CLAIM_SOURCED');
  assert.equal(claim[0].verdict, 'unverified', 'a claim judged without its source passage is never accepted');
  assert.equal(claim[1].verdict, 'refuse');
});

test('verdict: two answers that disagree on one item make it unverified, never the last one wins', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-content-'));
  await run('node', [join(S, 'content.mjs'), 'check', '--local', FIX, '--data', tmp]);
  const id = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).judge.find((j) => j.check === 'AUTHOR_IS_NAMED').id;
  writeFileSync(join(tmp, 'a.json'), JSON.stringify([{ id, p: 0.02 }, { id, p: 0.98 }]));
  await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'a.json'), '--data', tmp]);
  const v = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).verdicts.find((x) => x.id === id);
  assert.equal(v.verdict, 'unverified');
  assert.match(v.why, /disagree/);
});

test('recorded real judge run (Jev, 2026-12-03): the vague page is refused three times, the good page never', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-content-'));
  copyFileSync(join(FIX, 'keywords.json'), join(tmp, 'keywords.json'));
  await run('node', [join(S, 'content.mjs'), 'check', '--local', FIX, '--data', tmp]);
  const judge = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).judge;
  const sources = JSON.parse(readFileSync(join(FIX, 'sources.json'), 'utf8'));
  const rec = JSON.parse(readFileSync(join(FIX, 'jev-run-2026-12-03.json'), 'utf8')).answers;
  const answers = rec.map((r) => {
    const j = judge.find((x) => x.check === r.check && x.page === r.page && (!r.source || x.state.source === r.source));
    assert.ok(j, `${r.check} ${r.page} still has its judge item`);
    return { id: j.id, p: r.p, by: r.by, ...(r.source ? { evidence: { sourcePassage: sources[r.source] } } : {}) };
  });
  writeFileSync(join(tmp, 'answers.json'), JSON.stringify(answers));
  await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'answers.json'), '--data', tmp]);
  const v = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).verdicts;
  const of = (page, verdict) => v.filter((x) => x.page === `https://example.com${page}` && x.verdict === verdict).map((x) => x.check).sort();
  assert.deepEqual(of('/vague', 'refuse'), ['AUTHOR_IS_NAMED', 'CLAIM_SOURCED', 'LEAD_ANSWERS']);
  assert.deepEqual(of('/good', 'refuse'), []);
  assert.deepEqual(of('/good', 'accept'), ['AUTHOR_IS_NAMED', 'CLAIM_SOURCED', 'CLAIM_SOURCED']);
  assert.deepEqual(of('/good', 'unverified'), ['LEAD_ANSWERS'], '0.83 is between the thresholds: unverified, not a pass');
  assert.equal(v.filter((x) => x.verdict === 'not judged').length, 0);
});
