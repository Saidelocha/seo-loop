// Defects found by the phase 2 reviews (facts, reproduction, refutation). Each test failed on the code before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pageFacts, contentChecks } from '../skills/seo-loop/scripts/lib/content.mjs';
import { readLinks } from '../skills/seo-loop/scripts/lib/gsclinks.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/content/', import.meta.url).pathname;
const B = 'https://example.com';
const NOW = Date.parse('2026-12-03T00:00:00Z');
const art = (ld, body) => `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'Article', headline: 'T', ...ld })}</script></head><body><main><h1>T</h1><p>Short.</p>${body}</main></body></html>`;
const codes = (l) => l.map((i) => i.code).sort();

test('facts 1: a refused judge item becomes a finding in issues and in the summary, once per run', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-fix-'));
  copyFileSync(join(FIX, 'keywords.json'), join(tmp, 'keywords.json'));
  await run('node', [join(S, 'content.mjs'), 'check', '--local', FIX, '--data', tmp]);
  const before = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8'));
  const id = before.judge.find((j) => j.check === 'LEAD_ANSWERS' && j.page === `${B}/vague`).id;
  writeFileSync(join(tmp, 'a.json'), JSON.stringify([{ id, p: 0.02, by: 'test' }]));
  for (let i = 0; i < 2; i++) await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'a.json'), '--data', tmp]);
  const after = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8'));
  const found = after.issues.filter((i) => i.code === 'JUDGE_REFUSED');
  assert.equal(found.length, 1, 'one finding, not one per verdict run');
  assert.equal(found[0].url, `${B}/vague`);
  assert.equal(after.summary.warnings, before.summary.warnings + 1);
});

test('facts 2: a links file without a site, or for no configured site, is refused', () => {
  const ok = { source: 'search-console', kind: 'links', status: 'ok', site: B, rows: [{ table: 'external-sites', site: 'a.example.org', linkingPages: 1 }] };
  assert.equal(readLinks(ok, B).ok, true);
  const { site, ...noSite } = ok;
  assert.match(readLinks(noSite, B).refused, /no "site"/);
  assert.match(readLinks(ok, '').refused, /no site configured/);
});

test('facts 6: DATE_INVALID catches a space instead of T and an impossible day', () => {
  for (const d of ['2026-12-03 10:00', '2026-02-31', '2026-13-01', '2026-11-05T25:00:00Z']) {
    const f = pageFacts(art({ author: 'Jo', datePublished: d }, '<p>Jo</p>'), `${B}/a`, B);
    assert.ok(codes(contentChecks(f, {}, NOW)).includes('DATE_INVALID'), d);
  }
  for (const d of ['2026-11-05', '2026-11-05T10:00:00+07:00', '2026-11-05T10:00Z', '2026-11-05T10:00:00.123Z']) {
    const f = pageFacts(art({ author: 'Jo', datePublished: d }, '<p>Jo <time datetime="2026-11-05">x</time></p>'), `${B}/a`, B);
    assert.deepEqual(contentChecks(f, {}, NOW), [], d);
  }
});

test('facts 6: AUTHOR_NAME_EXTRA spares name suffixes and hyphenated names', () => {
  for (const n of ['John Smith, Jr.', 'Ann Lee, III', 'Jean-Paul Sartre']) {
    const f = pageFacts(art({ author: n, datePublished: '2026-11-05' }, `<p>${n}</p>`), `${B}/a`, B);
    assert.deepEqual(contentChecks(f, {}, NOW), [], n);
  }
  const f = pageFacts(art({ author: 'Jo Bloggs - Founder', datePublished: '2026-11-05' }, '<p>Jo Bloggs - Founder</p>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(f, {}, NOW)), ['AUTHOR_NAME_EXTRA']);
});

// Refutation review. Each input below was a reproduced false positive, false negative, crash or slowdown.
import { entityChecks, judgeItems, countFigures, visibleText } from '../skills/seo-loop/scripts/lib/content.mjs';
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const page = (head, body) => `<html><head>${head}</head><body>${body}</body></html>`;

test('refutation 1: an organisation nested in an Event, a Review or an author is not the site entity', () => {
  const a = pageFacts(page(ld({ '@graph': [{ '@type': 'Organization', name: 'Acme Studio' }, { '@type': 'Event', name: 'Fair', organizer: { '@type': 'Organization', name: 'City Council' } }, { '@type': 'Review', itemReviewed: { '@type': 'Organization', name: 'Other Co' } }] }), '<p>Acme Studio</p>'), `${B}/a`, B);
  const b = pageFacts(page(ld({ '@type': 'Organization', name: 'Acme Studio' }), '<p>Acme Studio</p>'), `${B}/b`, B);
  assert.deepEqual(entityChecks([a, b], { entityName: 'Acme Studio' }), []);
  const pub = pageFacts(page(ld({ '@type': 'Article', headline: 'T', publisher: { '@type': 'Organization', name: 'Acme Studios' } }), '<main><h1>T</h1><p>x</p></main>'), `${B}/c`, B);
  assert.ok(codes(entityChecks([b, pub])).includes('ENTITY_NAME_VARIANTS'), 'the publisher of an article still counts');
});

test('refutation 2: an author given as an @id reference is resolved (Yoast, RankMath)', () => {
  const html = page(ld({ '@graph': [{ '@type': 'Article', headline: 'T', datePublished: '2026-11-05', author: { '@id': `${B}/#/schema/person/1` } }, { '@type': 'Person', '@id': `${B}/#/schema/person/1`, name: 'Jean Dupont' }] }), '<main><h1>T</h1><p>Par Jean Dupont</p></main>');
  const f = pageFacts(html, `${B}/a`, B);
  assert.deepEqual(f.authors, ['Jean Dupont']);
  assert.deepEqual(contentChecks(f, {}, NOW), []);
});

test('refutation 3: a class named "hidden" does not hide text; the hidden attribute still does', () => {
  assert.match(visibleText('<div class="byline hidden sm:block">Jean Dupont</div>'), /Jean Dupont/);
  assert.doesNotMatch(visibleText('<div data-x="1" hidden>Ghost</div>'), /Ghost/);
  assert.doesNotMatch(visibleText('<div class="hidden md:block">ok <span hidden>Ghost</span></div>'), /Ghost/, 'a hidden child inside a false candidate');
});

test('refutation 4: Latin-1 named entities decode, so an accented author is visible', () => {
  const f = pageFacts(page(ld({ '@type': 'Article', headline: 'T', datePublished: '2026-11-05', author: 'José Núñez' }), '<main><h1>T</h1><p>Par Jos&eacute; N&uacute;&ntilde;ez, M&uuml;ller &amp; Stra&szlig;e</p></main>'), `${B}/a`, B);
  assert.deepEqual(f.authorsHidden, []);
});

test('refutation 5 and 6: SOURCES_NONE is for articles; prices, phones, times and versions are not figures; share links and subdomains are not sources; long bodies are counted to the end', () => {
  assert.equal(countFigures('Plans: $19, $49 or 99 EUR per month. Call 555 123 4567 or +84 28 3822 1234. Open 9:00-17:00. COVID-19, ISO 9001, v2.10.3.'), 0);
  assert.equal(countFigures('45% of 1 000 000 people'), 2);
  const pricing = pageFacts(page('', '<main><h1>Pricing</h1><p>45% off, 30% off, 25% off.</p></main>'), `${B}/pricing`, B);
  assert.deepEqual(contentChecks(pricing, {}, NOW), [], 'not an article');
  const art2 = (body) => pageFacts(page(ld({ '@type': 'Article', headline: 'T', datePublished: '2026-11-05', author: 'Jo' }), `<main><h1>T</h1><p>By Jo</p>${body}</main>`), `${B}/a`, B);
  assert.deepEqual(contentChecks(art2('<div>12% 34% 56% per <a href="https://who.int/r">WHO</a></div>'), {}, NOW), [], 'a source in a div counts');
  for (const link of ['<a href="https://twitter.com/intent/tweet?url=x">Share</a>', '<a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a>', '<a href="https://shop.example.com/x">shop</a>'])
    assert.ok(codes(contentChecks(art2(`<p>12% 34% 56%</p><ul><li>${link}</li></ul>`), {}, NOW)).includes('SOURCES_NONE'), link);
  assert.ok(codes(contentChecks(art2(`<p>${'word '.repeat(1200)}</p><p>45% 50% 60% 70% 80%</p>`), {}, NOW)).includes('SOURCES_NONE'), 'figures after 5,000 characters');
});

test('refutation 8: a blog index listing posts is not an article; og:type article is; the h1 inside main is used', () => {
  const index = pageFacts(page(ld({ '@type': 'CollectionPage', mainEntity: { '@type': 'ItemList', itemListElement: [{ '@type': 'BlogPosting', headline: 'A' }] } }), '<main><h1>Blog</h1><p>Posts</p></main>'), `${B}/blog`, B);
  assert.equal(index.isArticle, false);
  const og = pageFacts(page('<meta property="og:type" content="article">', '<main><h1>T</h1><p>x</p></main>'), `${B}/p`, B);
  assert.equal(og.isArticle, true);
  const h = pageFacts(page(ld({ '@type': 'Article', headline: 'The real title', author: 'Jo', datePublished: '2026-11-05' }), '<header><h1>Acme Blog</h1></header><main><h1>The real title</h1><p>By Jo</p></main>'), `${B}/a`, B);
  assert.deepEqual(contentChecks(h, {}, NOW), []);
});

test('refutation 9: the same instant in two time zones is not a date mismatch', () => {
  const f = pageFacts(page(ld({ '@type': 'Article', headline: 'T', author: 'Jo', datePublished: '2026-10-01T23:30:00-05:00' }), '<main><h1>T</h1><p>By Jo <time datetime="2026-10-02">2 Oct</time></p></main>'), `${B}/a`, B);
  assert.deepEqual(contentChecks(f, {}, NOW), []);
});

test('refutation 10: judge ids are tied to their content, not to their position', () => {
  const mk = (claim) => pageFacts(page(ld({ '@type': 'Article', headline: 'T', author: 'Mai Tran' }), `<main><h1>T</h1><p>${claim} <a href="https://x.example.org/s">src</a></p></main>`), `${B}/a`, B);
  const one = judgeItems([mk('It takes 4 weeks.')]).map((i) => i.id);
  assert.deepEqual(judgeItems([mk('It takes 4 weeks.')]).map((i) => i.id), one, 'stable across runs');
  assert.notEqual(judgeItems([mk('It takes 9 weeks.')])[0].id, one[0], 'a changed claim gets a new id');
});

test('refutation 7, 11 and crashes: empty body is NOT_CHECKED; evidence must be a real passage; bad files fail cleanly', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-fix-'));
  const dir = join(tmp, 'pages');
  (await import('node:fs')).mkdirSync(dir);
  writeFileSync(join(dir, 'empty.html'), '');
  writeFileSync(join(dir, 'a.html'), page(ld({ '@type': 'Article', headline: 'T', author: 'Mai Tran', datePublished: '2026-11-05' }), '<main><h1>T</h1><p>By Mai Tran. It takes 4 weeks, says <a href="https://x.example.org/s">a study</a>.</p></main>'));
  await run('node', [join(S, 'content.mjs'), 'check', '--local', dir, '--data', tmp]);
  const out = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8'));
  assert.deepEqual(out.issues.filter((i) => i.code === 'NOT_CHECKED').map((i) => i.url), [`${B}/empty`]);
  const id = out.judge.find((j) => j.check === 'CLAIM_SOURCED').id;
  for (const ev of [{}, 5, 'x']) {
    writeFileSync(join(tmp, 'a.json'), JSON.stringify([{ id, p: 0.97, evidence: { sourcePassage: ev } }]));
    await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'a.json'), '--data', tmp]);
    assert.equal(JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).verdicts.find((v) => v.id === id).verdict, 'unverified', JSON.stringify(ev));
  }
  writeFileSync(join(tmp, 'keywords.json'), '{ not json');
  await assert.rejects(run('node', [join(S, 'content.mjs'), 'check', '--local', dir, '--data', tmp]), (e) => e.code === 1 && /Cannot read/.test(e.stderr) && !/at .*\.mjs:\d+/.test(e.stderr));
  writeFileSync(join(tmp, 'content-latest.json'), '{}');
  await assert.rejects(run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'a.json'), '--data', tmp]), (e) => e.code === 1 && /not a content\.mjs check output/.test(e.stderr));
  await assert.rejects(run('node', [join(S, 'content.mjs'), 'check', '--local', dir, '--data', tmp, '--max-pages', '-1']), (e) => e.code === 1 && /max-pages/.test(e.stderr));
});

test('refutation 12 and 14: "Dr." is caught; a trailing slash or letter case is not an entity conflict; a logo alt makes the name visible', () => {
  const f = pageFacts(page(ld({ '@type': 'Article', headline: 'T', datePublished: '2026-11-05', author: 'Dr. Jane Roe' }), '<main><h1>T</h1><p>Dr. Jane Roe</p></main>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(f, {}, NOW)), ['AUTHOR_NAME_EXTRA']);
  const o = (name, url, body = '<p>Acme Studio</p>') => pageFacts(page(ld({ '@type': 'Organization', '@id': `${B}/#org`, name, url }), body), `${B}/${name.length}${url.length}`, B);
  const r = entityChecks([o('Acme Studio', 'https://example.com'), o('Acme studio', 'https://example.com/')]);
  assert.deepEqual(r.map((i) => [i.code, i.severity]), [['ENTITY_NAME_VARIANTS', 'warn']], 'case only: a warning, and no url conflict');
  assert.deepEqual(entityChecks([o('Acme Studio', B, '<img src="/l.png" alt="Acme Studio">')]), []);
});

test('refutation 13: a large page with thousands of unclosed paragraphs and links is read in linear time', () => {
  const t = Date.now();
  pageFacts(page('', `<main><h1>T</h1>${'<p><a href="https://x.org/">z</a>'.repeat(30000)}</main>`), `${B}/a`, B);
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
});

// First run on a real site (2026-12-03, the owner's site, anonymised): two tool defects, each checked by hand.
test('real site 1: a headline equal to the page <title> (minus the site name) is not a mismatch with a reworded h1', () => {
  const f = pageFacts(page(`<title>Self-Tape Tips: Sound, Frame, Light · Example Studio</title>${ld({ '@type': 'Article', headline: 'Self-Tape Tips: Sound, Frame, Light', author: 'Jo', datePublished: '2026-11-05' })}`, '<main><h1>What a self-tape needs.</h1><p>By Jo</p></main>'), `${B}/a`, B);
  assert.deepEqual(contentChecks(f, {}, NOW), []);
  const g = pageFacts(page(`<title>Other page title</title>${ld({ '@type': 'Article', headline: 'Ten tips', author: 'Jo', datePublished: '2026-11-05' })}`, '<main><h1>Our services</h1><p>By Jo</p></main>'), `${B}/a`, B);
  assert.deepEqual(codes(contentChecks(g, {}, NOW)), ['HEADLINE_MISMATCH']);
});

test('real site 2: legal references and dates written in words are not figures; sources named without a link are said', () => {
  assert.equal(countFigures('Decree 219/2025/ND-CP came into force on 7 August 2025, replacing Decree 152/2020/ND-CP; Article 12 applies until 31 December or December 31, 2026.'), 0);
  assert.equal(countFigures('Under Decree 219 the stay is under 90 days, filed 10 working days ahead.'), 2);
  assert.equal(countFigures('In 2025, and again in 2026. Then 1999, then 2024.'), 0, 'a year followed by a comma or a full stop is still a year');
  const f = pageFacts(page(ld({ '@type': 'Article', headline: 'T', author: 'Jo', datePublished: '2026-11-05' }), '<main><h1>T</h1><p>By Jo. Under 90 days, 10 working days, 60 days.</p><p>Sources: a law firm note and a government summary.</p></main>'), `${B}/a`, B);
  const r = contentChecks(f, {}, NOW);
  assert.deepEqual(codes(r), ['SOURCES_NONE']);
  assert.match(r[0].msg, /named in the text but not linked/);
});
