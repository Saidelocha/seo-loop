// Findings that lied, found on a real site after its first monthly run: a false alarm, a missed one, a silent gap.
// Pure functions only: no server, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thinCheck, keywordChecks } from '../skills/seo-loop/scripts/lib/checks.mjs';
import { servedPageFindings, card, PARTIAL } from '../skills/seo-loop/scripts/lib/health.mjs';
import { wordHit, wordsOf } from '../skills/seo-loop/scripts/lib/html.mjs';
import { DEFAULT_RULES } from '../skills/seo-loop/scripts/lib/config.mjs';

const B = 'https://example.com';
const R = { ...DEFAULT_RULES, thin: 300 };

test('bug 8: a form or a chat page is not called thin, an ordinary short page still is', () => {
  // A page whose HTML holds a form: judged by its job, not its word count.
  const form = thinCheck(`${B}/contact`, 74, '<main><h1>Reach us</h1><form><textarea name="m"></textarea></form></main>', R);
  assert.deepEqual(form.map((i) => [i.severity, i.code]), [['info', 'THIN_FORM_PAGE']]);
  // A chat drawn by JavaScript has no form in its HTML: the owner lists it, and the listing covers what is under it.
  const chat = thinCheck(`${B}/brief/`, 131, '<main><h1>Tell us the role</h1><div id="chat"></div></main>', { ...R, thinSkip: ['/brief'] });
  assert.deepEqual(chat.map((i) => [i.severity, i.code]), [['info', 'THIN_SKIPPED']]);
  assert.equal(thinCheck(`${B}/brief/step-2`, 10, '', { ...R, thinSkip: ['/brief/'] })[0].code, 'THIN_SKIPPED');
  assert.equal(thinCheck(`${B}/briefing`, 10, '', { ...R, thinSkip: ['/brief'] })[0].code, 'THIN', 'a prefix is a folder, not a string');
  // "<form" inside a script or a comment is not a form.
  assert.equal(thinCheck(`${B}/a`, 10, '<script>const s = "<form>";</script><!-- <textarea> -->', R)[0].code, 'THIN');
  assert.equal(thinCheck(`${B}/guides`, 174, '<main><p>short</p></main>', R)[0].code, 'THIN');
  assert.deepEqual(thinCheck(`${B}/long`, 300, '', R), []);
  // The other half of the report ("vietnamese" not found in "Vietnam") was not a bug: the 5-letter stem matches both ways.
  assert.ok(wordHit(wordsOf('Casting in Vietnam'), 'vietnamese'));
  assert.ok(wordHit(wordsOf('Vietnamese actors'), 'vietnam'));
  const { issues } = keywordChecks({ ok: { targets: [{ query: 'vietnamese casting', page: '/', status: 'live' }] } }, [{ loc: `${B}/`, title: 'Talent & Casting Agency Across Asia', h1: 'The role properly cast.' }], B, 'seo/keywords.json');
  assert.equal(issues[0].code, 'KEYWORD_NOT_IN_TITLE_H1', 'a title with no Vietnam word at all is still reported');
});

test('bug 9: Google serving another page than the target is reported', () => {
  const targets = [
    { query: 'casting vietnam', page: '/casting-vietnam', status: 'live' },
    { query: 'casting thailand', page: '/casting-thailand', status: 'live' },
    { query: 'self tape', page: '/guides/self-tape', status: 'live' },
    { query: 'draft idea', page: '/x', status: 'idea' },
  ];
  const rows = [
    { query: 'casting vietnam', page: `${B}/`, impressions: 10, position: 6.8 },
    { query: 'Casting  Vietnam', page: `${B}/casting-vietnam`, impressions: 2, position: 9 },
    { query: 'casting thailand', page: `${B}/casting-thailand`, impressions: 5, position: 6 },
    { query: 'self tape', impressions: 42, position: 50 }, // no page column: says nothing about which page
    { query: 'draft idea', page: `${B}/`, impressions: 9 },
    { query: 'casting vietnam hanoi', page: `${B}/`, impressions: 99 }, // another query, not a match
  ];
  const f = servedPageFindings(rows, targets, B);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].code, 'RANK_WRONG_PAGE');
  assert.equal(f[0].url, '/casting-vietnam');
  assert.match(f[0].msg, /\(10 impressions\).*\(2\)/);
  // It lands on pillar 9 and turns it amber.
  const c = card({ rank: { ok: true, at: '2026-12-01T00:00:00Z', issues: f } }, { now: Date.parse('2026-12-04T00:00:00Z') });
  assert.equal(c.pillars[9].colour, 'amber');
});

test('bug 10: no keywords.json is said, an unreadable one is an error, never fewer findings in silence', () => {
  const missing = keywordChecks({ missing: true }, [], B, 'seo/keywords.json');
  assert.deepEqual(missing.issues.map((i) => [i.severity, i.code]), [['info', 'KEYWORD_TARGETS_NOT_CHECKED']]);
  assert.ok(PARTIAL.has('KEYWORD_TARGETS_NOT_CHECKED'), 'pillar 8 is partly measured, never green');
  const bad = keywordChecks({ error: 'Unexpected token' }, [], B, 'seo/keywords.json');
  assert.deepEqual(bad.issues.map((i) => [i.severity, i.code]), [['error', 'KEYWORD_FILE_UNREADABLE']]);
  const ok = keywordChecks({ ok: { targets: [] } }, [], B, 'seo/keywords.json');
  assert.deepEqual(ok.issues, []);
});
