// Brief 0.6, phase 1: an honest list of actions (lib/actions.mjs) and the decisions register (decisions.json).
// The fixture tests/fixtures/actions-run is shaped like a real monthly run: anonymised (example.com), figures invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, readdirSync, utimesSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildActions, parseRegister, recordDecision, measureOf } from '../skills/seo-loop/scripts/lib/actions.mjs';
import { keywordChecks } from '../skills/seo-loop/scripts/lib/checks.mjs';
import { render } from '../skills/seo-loop/scripts/lib/dashboard.mjs';
import { message } from '../skills/seo-loop/scripts/lib/notify.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/actions-run/', import.meta.url).pathname;
const SITE = 'https://example.com';
const NOW = '2026-12-05T12:00:00.000Z';

function replay(files = {}) {
  const d = mkdtempSync(join(tmpdir(), 'seo-actions-'));
  cpSync(FIX, d, { recursive: true });
  for (const [f, j] of Object.entries(files)) writeFileSync(join(d, f), typeof j === 'string' ? j : JSON.stringify(j));
  for (const f of ['keywords.json', 'backlinks.json']) utimesSync(join(d, f), new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T10:00:00Z'));
  return d;
}
const health = (d) => run(process.execPath, [join(S, 'health.mjs'), '--data', d, '--base', SITE, '--now', NOW], { cwd: d });
const lastCard = (d) => JSON.parse(readFileSync(join(d, 'health', readdirSync(join(d, 'health')).sort().at(-1)), 'utf8'));
const byCode = (acts, code) => acts.filter((a) => a.code === code);

test('replay of a real-shaped run: decided findings leave the actions, noise is weak, a lone judge refusal is unverified', async () => {
  const d = replay();
  await health(d);
  const c = lastCard(d);
  const codes = c.actions.map((a) => a.code);
  assert.ok(!codes.includes('TITLE_LENGTH') && !codes.includes('DESC_LENGTH'), `decided findings must not come back: ${codes}`);
  assert.deepEqual(c.decided.map((x) => x.code).sort(), ['DESC_LENGTH', 'TITLE_LENGTH']);
  assert.match(c.decided[0].answer, /keep/);
  assert.equal(c.decided[0].source, 'owner, chat');
  const kw = byCode(c.actions, 'KEYWORD_NOT_IN_TITLE_H1')[0];
  assert.equal(kw.reliability, 'weak');
  assert.match(kw.why, /3 impressions at position 3/);
  assert.match(kw.reliabilityWhy, /under the 200/);
  const jr = byCode(c.actions, 'JUDGE_REFUSED')[0];
  assert.equal(jr.reliability, 'unverified');
  assert.match(jr.reliabilityWhy, /one judge answer/);
  assert.equal(byCode(c.actions, 'NEAR_DUPLICATE')[0].reliability, 'signal');
  assert.equal(byCode(c.actions, 'NEAR_DUPLICATE')[0].who, 'decide');
  // the order: signal first, weak last
  assert.equal(c.actions[0].reliability, 'signal');
  assert.equal(c.actions.at(-1).reliability, 'weak');
  // the Markdown card says the same
  const md = readFileSync(join(d, 'health-latest.md'), 'utf8');
  assert.match(md, /NEAR_DUPLICATE/);
  assert.match(md, /Decided/);
  // known limit of phase 1: Off-page stays green ("collected"), the relabelling is phase 2
  assert.equal(c.pillars[12].colour, 'green');
});

test('a judge answer between 0.10 and 0.90 becomes a question for the owner, unverified, never a pass', async () => {
  const d = replay();
  await health(d);
  const q = lastCard(d).actions.find((a) => a.id === 'LEAD_ANSWERS:111111111111');
  assert.equal(q.kind, 'question');
  assert.equal(q.who, 'decide');
  assert.equal(q.reliability, 'unverified');
  assert.match(q.why, /0\.83/);
});

const F = (code, url, msg, extra = {}) => ({ severity: 'warn', code, url, msg, pillar: 2, key: `${code}|${url}`, source: 'audit', ...extra });
const base = (over = {}) => ({ findings: [], queries: [], judge: null, council: null, register: { entries: [], notes: [] }, ...over });

test('volume threshold: under it weak, at it a signal, unknown volume unverified; the threshold is configurable', () => {
  const f = F('KEYWORD_NOT_IN_TITLE_H1', '/a', '"q": lacks x', { query: 'q' });
  const at = (impr, opts) => buildActions(base({ findings: [f], queries: impr === null ? [] : [{ q: 'Q', impr, pos: 4 }], opts })).actions[0];
  assert.equal(at(199).reliability, 'weak');
  assert.equal(at(200).reliability, 'signal');
  assert.equal(at(null).reliability, 'unverified');
  assert.equal(at(50, { minImpressions: 40 }).reliability, 'signal');
});

test('who acts: safe-fix codes are claude only when the project enabled that class, else the owner does it', () => {
  const f = F('TITLE_MISSING', '/a', 'no title');
  assert.equal(buildActions(base({ findings: [f], opts: { fixClasses: ['TITLE_MISSING'] } })).actions[0].who, 'claude');
  assert.equal(buildActions(base({ findings: [f] })).actions[0].who, 'owner');
  assert.equal(buildActions(base({ findings: [F('AUTHOR_NOT_VISIBLE', '/a', 'x')] })).actions[0].who, 'owner');
  assert.equal(buildActions(base({ findings: [F('SOMETHING_NEW', '/a', 'x')] })).actions[0].who, 'decide');
  assert.equal(buildActions(base({ findings: [f], opts: { who: { TITLE_MISSING: 'decide' } } })).actions[0].who, 'decide');
});

test('decisions: a decided finding returns only if its measurement changes (new page, new figure)', () => {
  const f1 = F('TITLE_LENGTH', '/a', '72 chars');
  const reg = (m) => parseRegister({ decisions: [{ id: 'TITLE_LENGTH', answer: 'keep', date: '2026-11-20', source: 'owner', measure: m }] });
  const m = measureOf([f1]);
  assert.equal(buildActions(base({ findings: [f1], register: reg(m) })).decided.length, 1);
  assert.equal(buildActions(base({ findings: [f1], register: reg(m) })).actions.length, 0);
  const more = buildActions(base({ findings: [f1, F('TITLE_LENGTH', '/b', '70 chars')], register: reg(m) }));
  assert.equal(more.decided.length, 0, 'a new page reopens the decision');
  assert.equal(more.actions[0].reopened.answer, 'keep');
  assert.match(more.actions[0].why, /earlier answer "keep"/);
  const figure = buildActions(base({ findings: [F('TITLE_LENGTH', '/a', '80 chars')], register: reg(m) }));
  assert.equal(figure.actions.length, 1, 'a new figure reopens it');
  // no recorded measure (hand-written entry): the decision stands
  assert.equal(buildActions(base({ findings: [f1, F('TITLE_LENGTH', '/b', '70')], register: reg(undefined) })).actions.length, 0);
});

test('decisions: one finding (code|url) or one judge question can be decided alone', () => {
  const a = F('TITLE_LENGTH', '/a', '72');
  const b = F('TITLE_LENGTH', '/b', '70');
  const r = parseRegister({ decisions: [{ id: 'TITLE_LENGTH|/a', answer: 'ok', date: '2026-11-20', source: 's' }, { id: 'LEAD_ANSWERS:1', answer: 'lead is fine', date: '2026-11-21', source: 's' }] });
  const out = buildActions(base({ findings: [a, b], register: r, judge: { items: [{ id: 'LEAD_ANSWERS:1', check: 'LEAD_ANSWERS', page: '/', question: 'q?', no: 'n' }], verdicts: [{ id: 'LEAD_ANSWERS:1', check: 'LEAD_ANSWERS', page: '/', p: 0.5, verdict: 'unverified' }] } }));
  assert.deepEqual(out.actions.map((x) => x.id), ['TITLE_LENGTH']);
  assert.equal(out.actions[0].count, 1);
  assert.deepEqual(out.decided.map((x) => x.id).sort(), ['LEAD_ANSWERS:1', 'TITLE_LENGTH|/a']);
});

test('register: bad entries are ignored and said, an unreadable file never reads as "nothing decided" silently, newest answer wins', () => {
  const r = parseRegister({ decisions: [{ id: 'X', answer: 'a', date: 'yesterday', source: 's' }, { answer: 'no id' }, { id: 'Y', answer: 'old', date: '2026-01-01', source: 's' }, { id: 'Y', answer: 'new', date: '2026-02-01', source: 's' }] });
  assert.equal(r.entries.length, 1);
  assert.ok(r.notes.length >= 2);
  assert.equal(buildActions(base({ findings: [F('Y', '/a', 'm')], register: r })).decided[0].answer, 'new');
  assert.match(parseRegister(null, 'unreadable (Unexpected token)').notes[0], /decisions\.json.*unreadable/);
  assert.match(parseRegister({ nope: 1 }).notes[0], /not a register/);
  assert.equal(parseRegister(null).notes.length, 0, 'no file is fine');
});

test('recordDecision: stamps the measure so the decision reopens when it changes, and replaces an older answer', () => {
  const f = F('DESC_LENGTH', '/a', '190');
  let reg = recordDecision({ decisions: [] }, { id: 'DESC_LENGTH', answer: 'keep', source: 'owner, page', findings: [f], now: '2026-12-05T10:00:00Z' });
  reg = recordDecision(reg, { id: 'DESC_LENGTH', answer: 'keep, again', source: 'owner, page', findings: [f], now: '2026-12-06T10:00:00Z' });
  assert.equal(reg.decisions.length, 1);
  assert.equal(reg.decisions[0].date, '2026-12-06');
  assert.equal(reg.decisions[0].measure, measureOf([f]));
  assert.equal(buildActions(base({ findings: [f], register: parseRegister(reg) })).actions.length, 0);
  assert.equal(buildActions(base({ findings: [F('DESC_LENGTH', '/a', '200')], register: parseRegister(reg) })).actions.length, 1);
});

test('judge refusal: one answer is unverified, two agreeing answers are a signal', () => {
  const j = (answers) => ({ items: [{ id: 'J:1', check: 'CLAIM_SOURCED', page: '/a', question: 'q', no: 'n' }], verdicts: [{ id: 'J:1', check: 'CLAIM_SOURCED', page: '/a', p: 0.05, verdict: 'refuse', ...(answers ? { answers } : {}) }] });
  const f = F('JUDGE_REFUSED', '/a', 'refused', { pillar: 10, judgeId: 'J:1' });
  assert.equal(buildActions(base({ findings: [f], judge: j(1) })).actions[0].reliability, 'unverified');
  assert.equal(buildActions(base({ findings: [f], judge: j(undefined) })).actions[0].reliability, 'unverified', 'an old verdict without a count is one answer');
  assert.equal(buildActions(base({ findings: [f], judge: j(2) })).actions[0].reliability, 'signal');
});

test('council: an open refutation lowers the action, a refuted one leaves with its reason', () => {
  const f1 = F('NEAR_DUPLICATE', '/a | /b', 'similarity 0.47');
  const f2 = F('H1_COUNT', '/c', 'two h1');
  const council = (broke) => ({ at: '2026-12-05T08:00:00Z', verifiers: [{ role: 'facts', result: 'confirmed' }, { role: 'reproduction', result: 'confirmed' }, { role: 'refutation', result: 'fixed', broke }] });
  const out = buildActions(base({ findings: [f1, f2], council: council([{ id: 'NEAR_DUPLICATE', reason: 'the two pages answer different questions' }, { id: 'H1_COUNT', reason: 'one h1 is hidden', status: 'refuted' }]) }));
  assert.deepEqual(out.actions.map((a) => a.code), ['NEAR_DUPLICATE']);
  assert.equal(out.actions[0].reliability, 'unverified');
  assert.match(out.actions[0].reliabilityWhy, /different questions/);
  assert.deepEqual(out.dropped.map((d) => [d.code, d.reason]), [['H1_COUNT', 'one h1 is hidden']]);
});

test('checks: KEYWORD_NOT_IN_TITLE_H1 names its query, so the volume can be looked up', () => {
  const { issues } = keywordChecks({ ok: { targets: [{ query: 'widget casting', page: '/', status: 'live' }] } }, [{ loc: `${SITE}/`, title: 'Home', h1: 'Welcome' }], SITE, 'k.json');
  assert.equal(issues[0].query, 'widget casting');
});

test('content.mjs verdict: records how many answers each verdict rests on and which question a refusal came from', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'seo-ans-'));
  const FC = new URL('./fixtures/content/', import.meta.url).pathname;
  copyFileSync(join(FC, 'keywords.json'), join(tmp, 'keywords.json'));
  await run('node', [join(S, 'content.mjs'), 'check', '--local', FC, '--data', tmp]);
  const id = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8')).judge.find((j) => j.check === 'LEAD_ANSWERS' && j.page === `${SITE}/vague`).id;
  writeFileSync(join(tmp, 'a.json'), JSON.stringify([{ id, p: 0.02, by: 'one' }, { id, p: 0.03, by: 'two' }]));
  await run('node', [join(S, 'content.mjs'), 'verdict', '--answers', join(tmp, 'a.json'), '--data', tmp]);
  const after = JSON.parse(readFileSync(join(tmp, 'content-latest.json'), 'utf8'));
  assert.equal(after.verdicts.find((v) => v.id === id).answers, 2);
  assert.equal(after.issues.find((i) => i.code === 'JUDGE_REFUSED').judgeId, id);
});

const CARD = (more = {}) => ({
  version: 1, at: '2026-12-05T00:00:00Z', site: SITE, sources: {},
  pillars: { 2: { name: 'On-page', colour: 'amber', errors: 0, warnings: 1, notes: [] } },
  actions: [{ id: 'NEAR_DUPLICATE', code: 'NEAR_DUPLICATE', pillar: 2, severity: 'warn', count: 1, impact: 3, effort: 3, msg: 'similarity 0.47', urls: [`${SITE}/p1`], who: 'decide', why: 'two pages are 47% alike', reliability: 'signal', reliabilityWhy: 'counted by the audit' },
    { id: 'K', code: 'KEYWORD_NOT_IN_TITLE_H1', pillar: 8, severity: 'warn', count: 1, impact: 2, effort: 1, msg: 'm', urls: [], who: 'decide', why: '3 impressions at position 3', reliability: 'weak', reliabilityWhy: 'under the 200 impressions threshold' }],
  decided: [{ id: 'TITLE_LENGTH', code: 'TITLE_LENGTH', count: 2, answer: 'keep: written for readers', date: '2026-11-20', source: 'owner, chat' }],
  council: { status: 'not run' }, findings: [], ...more,
});

test('dashboard and alert: who acts, why and how reliable; decided items folded away; old cards still render', () => {
  const html = render([CARD()]);
  assert.match(html, /decide/);
  assert.match(html, /two pages are 47% alike/);
  assert.match(html, /under the 200 impressions threshold/);
  assert.match(html, /<details[^>]*>[\s\S]*Decided[\s\S]*keep: written for readers[\s\S]*owner, chat/);
  const old = render([CARD({ actions: [{ code: 'TITLE_LENGTH', pillar: 2, severity: 'warn', count: 2, impact: 1, effort: 1, msg: '66 chars', urls: [] }], decided: undefined })]);
  assert.match(old, /66 chars/);
  const t = message(CARD(), { now: Date.parse('2026-12-05T10:00:00Z') });
  assert.match(t, /1\. NEAR_DUPLICATE \[decide, signal\]/);
  assert.match(t, /KEYWORD_NOT_IN_TITLE_H1 \[decide, weak\]/);
  assert.match(t, /1 already decided/);
});

// Council review (refutation): two defects that broke "noise is marked weak" and "a decision returns when the data changes".
import { offersOf as offersOfRv } from '../skills/seo-loop/scripts/lib/answers.mjs';
test('review: every query is its own action, so one noisy query never rates another', () => {
  const drop = (q) => ({ severity: 'warn', code: 'RANK_DROP', url: '', msg: `"${q}" fell`, pillar: 4, key: 'RANK_DROP|', source: 'rank', query: q });
  const queries = [{ q: 'big', impr: 5000, pos: 3 }, { q: 'tiny', impr: 12, pos: 3 }];
  for (const order of [['big', 'tiny'], ['tiny', 'big']]) {
    const r = buildActions({ findings: order.map(drop), queries });
    assert.equal(r.actions.length, 2);
    assert.deepEqual(Object.fromEntries(r.actions.map((a) => [a.why.match(/"(\w+)"/)[1], a.reliability])), { big: 'signal', tiny: 'weak' });
  }
  const dec = buildActions({ findings: [drop('big'), drop('tiny')], queries, register: parseRegister({ decisions: [{ id: 'RANK_DROP|big|', answer: 'keep', date: '2026-12-05', source: 'owner' }] }) });
  assert.deepEqual(dec.actions.map((a) => a.id), ['RANK_DROP|tiny|'], 'a decision on one query does not cover the other');
});

test('review: a "keep" on a middling judge answer never hides a later clear refusal', () => {
  const item = { id: 'Q1', check: 'LEAD_ANSWERS', pillar: 10, question: 'Does it answer?' };
  const mid = buildActions({ judge: { items: [item], verdicts: [{ id: 'Q1', verdict: 'unverified', p: 0.5, answers: 1, page: 'https://example.com/g', check: 'LEAD_ANSWERS' }] } });
  const offer = offersOfRv(mid.actions, [])[0];
  assert.equal(offer.id, 'Q1');
  assert.match(offer.measure, /^[0-9a-f]{12}$/, 'a question is offered with the measure it was asked on');
  const register = parseRegister({ decisions: [{ id: 'Q1', answer: 'keep', date: '2026-12-05', source: 'page', measure: offer.measure }] });
  assert.equal(buildActions({ judge: { items: [item], verdicts: [{ id: 'Q1', verdict: 'unverified', p: 0.5, answers: 1, page: 'https://example.com/g', check: 'LEAD_ANSWERS' }] }, register }).actions.length, 0, 'still middling: the answer stands');
  const refusal = { severity: 'warn', code: 'JUDGE_REFUSED', url: 'https://example.com/g', msg: 'refused p=0.02', pillar: 10, key: 'JUDGE_REFUSED|https://example.com/g', source: 'content', judgeId: 'Q1' };
  const after = buildActions({ findings: [refusal], judge: { items: [item], verdicts: [{ id: 'Q1', verdict: 'refuse', p: 0.02, answers: 3 }] }, register });
  assert.equal(after.actions.length, 1);
  assert.equal(after.decided.length, 0);
  const noMeasure = buildActions({ findings: [refusal], judge: { items: [item], verdicts: [{ id: 'Q1', verdict: 'refuse', p: 0.02, answers: 3 }] }, register: parseRegister({ decisions: [{ id: 'Q1', answer: 'keep', date: '2026-11-01', source: 'owner' }] }) });
  assert.equal(noMeasure.actions.length, 1, 'an entry without a measure, reached through the question id, does not hide a refusal either');
});

test('review: a query row with no impression figure is unverified, and a stale specific entry does not shadow a valid general one', () => {
  const kw = { severity: 'warn', code: 'KEYWORD_NOT_IN_TITLE_H1', url: 'https://example.com/a', msg: 'no keyword', pillar: 2, key: 'KEYWORD_NOT_IN_TITLE_H1|https://example.com/a', source: 'audit', query: 'tiny' };
  assert.equal(buildActions({ findings: [kw], queries: [{ q: 'tiny' }] }).actions[0].reliability, 'unverified');
  const tl = { severity: 'warn', code: 'TITLE_LENGTH', url: 'https://example.com/u1', msg: 'title long', pillar: 2, key: 'TITLE_LENGTH|https://example.com/u1', source: 'audit' };
  const r = buildActions({ findings: [tl], register: parseRegister({ decisions: [{ id: 'TITLE_LENGTH|https://example.com/u1', answer: 'keep', date: '2026-11-01', source: 'owner', measure: 'stale0000000' }, { id: 'TITLE_LENGTH', answer: 'keep', date: '2026-11-02', source: 'owner' }] }) });
  assert.equal(r.actions.length, 0);
  assert.equal(r.decided.length, 1);
});
