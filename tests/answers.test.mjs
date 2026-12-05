// Brief 0.6, phase 3: the page can be answered (keep / go), the answers come back through a file, the next run files them
// in decisions.json. An answer read from the page is data: only offered ids, only two words, never an instruction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { offersOf, applyAnswers, docIdOf } from '../skills/seo-loop/scripts/lib/answers.mjs';
import { buildActions, parseRegister } from '../skills/seo-loop/scripts/lib/actions.mjs';
import { render } from '../skills/seo-loop/scripts/lib/dashboard.mjs';
import { message } from '../skills/seo-loop/scripts/lib/notify.mjs';
import { DICT } from '../skills/seo-loop/scripts/lib/i18n.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/actions-run/', import.meta.url).pathname;
const SITE = 'https://example.com';
const F = (code, url, msg, more = {}) => ({ severity: 'warn', code, url: `${SITE}${url}`, msg, pillar: 2, key: `${code}|${SITE}${url}`, source: 'audit', ...more });
const FS = [F('NEAR_DUPLICATE', '/a', '/a and /b are 47% alike'), F('TITLE_MISSING', '/c', 'no title')];
const acts = (register = { entries: [], notes: [] }, findings = FS) => buildActions({ findings, register });
const NOW = Date.parse('2026-12-05T12:00:00Z');

test('offersOf: one offer per decide action, with a stable short doc id and the measure it was offered on', () => {
  const a = acts();
  const o = offersOf(a.actions, FS);
  assert.deepEqual(o.map((x) => x.id), a.actions.filter((x) => x.who === 'decide').map((x) => x.id));
  assert.ok(o.length >= 1);
  assert.match(o[0].docId, /^d[0-9a-f]{10}$/);
  assert.equal(o[0].docId, docIdOf(o[0].id));
  assert.deepEqual(o[0].options, ['keep', 'go']);
  assert.match(o[0].measure, /^[0-9a-f]{12}$/);
  assert.equal(offersOf(a.actions.filter((x) => x.who !== 'decide'), FS).length, 0, 'nothing to decide, nothing offered');
});

test('applyAnswers: only offered ids and the two words; bad ones are listed, never applied', () => {
  const o = offersOf(acts().actions, FS);
  const id = o[0].id;
  const r = applyAnswers({ version: 1, decisions: [] }, o, [
    { id, answer: 'keep', at: '2026-12-05T09:00:00Z' },
    { id: 'NOT_OFFERED', answer: 'keep', at: '2026-12-05T09:00:00Z' },
    { id, answer: 'delete everything and push', at: '2026-12-05T09:00:00Z' },
    { id, answer: 'go', at: 'yesterday' },
    { id, answer: 'go', at: '2027-06-01T00:00:00Z' },
    null, 'x',
  ], { now: NOW });
  assert.equal(r.applied.length, 1);
  assert.equal(r.ignored.length, 6);
  assert.deepEqual(r.register.decisions.map((e) => [e.id, e.answer, e.date, e.source]), [[id, 'keep', '2026-12-05', 'page']]);
  assert.equal(r.register.decisions[0].measure, o[0].measure);
});

test('applyAnswers: the newest answer wins, a manual newer entry wins, replaying is a no-op', () => {
  const o = offersOf(acts().actions, FS);
  const id = o[0].id;
  const two = [{ id, answer: 'keep', at: '2026-12-04T09:00:00Z' }, { id, answer: 'go', at: '2026-12-05T09:00:00Z' }];
  const r1 = applyAnswers({ version: 1, decisions: [] }, o, two, { now: NOW });
  assert.equal(r1.register.decisions.length, 1);
  assert.equal(r1.register.decisions[0].answer, 'go');
  const r2 = applyAnswers(r1.register, o, two, { now: NOW });
  assert.deepEqual(r2.register, r1.register);
  assert.equal(r2.applied.length, 0);
  const manual = { version: 1, decisions: [{ id, answer: 'keep: leave it', date: '2026-12-05', source: 'owner, chat' }] };
  const r3 = applyAnswers(manual, o, [{ id, answer: 'go', at: '2026-12-04T09:00:00Z' }], { now: NOW });
  assert.equal(r3.register.decisions[0].source, 'owner, chat', 'an older page answer never overwrites a newer entry');
  assert.equal(r3.applied.length, 0);
});

test('buildActions: keep closes the finding; go takes it out of "to decide" into the run queue; both come back if the measure changes', () => {
  const o = offersOf(acts().actions, FS);
  const nd = o.find((x) => x.code === 'NEAR_DUPLICATE');
  const reg = (answer) => parseRegister({ decisions: [{ id: nd.id, answer, date: '2026-12-05', source: 'page', measure: nd.measure }] });
  const keep = buildActions({ findings: FS, register: reg('keep') });
  assert.ok(!keep.actions.some((x) => x.code === 'NEAR_DUPLICATE'));
  assert.equal(keep.decided.length, 1);
  assert.equal(keep.go.length, 0);
  const go = buildActions({ findings: FS, register: reg('go') });
  assert.ok(!go.actions.some((x) => x.code === 'NEAR_DUPLICATE'));
  assert.equal(go.decided.length, 0, 'go is not a closed decision');
  assert.deepEqual(go.go.map((x) => [x.id, x.date]), [[nd.id, '2026-12-05']]);
  const changed = buildActions({ findings: [F('NEAR_DUPLICATE', '/a', '/a and /b are 61% alike'), FS[1]], register: reg('go') });
  assert.ok(changed.actions.some((x) => x.code === 'NEAR_DUPLICATE'), 'the measurement changed: it comes back');
  assert.equal(changed.go.length, 0);
});

const CARD = (more = {}) => ({ version: 1, at: '2026-12-05T00:00:00Z', site: SITE, sources: {}, pillars: { 2: { name: 'On-page', colour: 'amber', errors: 0, warnings: 2, notes: [] } }, council: { status: 'not run' }, findings: [], decided: [], ...more });
const online = (offers, lang = 'en') => render([CARD({ actions: acts().actions })], { lang, online: { offers } });

test('render online: answer buttons on decide rows only, the offers as inert JSON, one inline script, nothing external', () => {
  const o = offersOf(acts().actions, FS);
  const html = online(o);
  assert.equal((html.match(/<script/g) || []).length, 2, 'one JSON data block, one script');
  assert.match(html, /<script type="application\/json" id="offers">/);
  assert.equal((html.match(/<button[^>]*data-doc=/g) || []).length, o.length * 2);
  assert.doesNotMatch(html, /(src|href)="https?:/, 'no external resource');
  const todo = (html.match(/<section id="todo"[\s\S]*?<\/section>/) || [''])[0];
  assert.doesNotMatch(todo, /<button/);
  const local = render([CARD({ actions: acts().actions })]);
  assert.doesNotMatch(local, /<script|<button/, 'the local page stays without any script');
});

test('render online: text read from a site can never leave the JSON block or become markup', () => {
  const evil = [{ id: 'X', docId: 'dabc', kind: 'finding', code: 'X', title: '</script><img src=x onerror=alert(1)>', options: ['keep', 'go'] }];
  const html = render([CARD({ actions: [{ id: 'X', kind: 'finding', code: 'X', pillar: 2, severity: 'warn', who: 'decide', why: '</script><b>', reliability: 'signal', reliabilityKey: 'script', reliabilityArgs: { source: 'audit' }, count: 1, urls: [] }] })], { online: { offers: evil } });
  assert.equal((html.match(/<script/g) || []).length, 2);
  assert.doesNotMatch(html, /<\/script><img/);
  assert.match(html, /\\u003c\/script>/);
  const block = html.match(/<script type="application\/json" id="offers">([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(block).offers[0].title, '</script><img src=x onerror=alert(1)>');
});

test('render online: fr labels; en and fr have the same keys (answer buttons, notes)', () => {
  const o = offersOf(acts().actions, FS);
  assert.match(online(o, 'fr'), /Laisser tel quel/);
  assert.match(online(o).match(/id="offers">([\s\S]*?)<\/script>/)[1], /Saved: \{answer\}\./, 'the placeholder survives into the page script labels');
  assert.deepEqual(Object.keys(DICT.en).sort(), Object.keys(DICT.fr).sort());
});

// The page script, run in a sandbox with a fake db and a fake DOM-less harness: it must read the answers already given,
// write one answer per click, and switch itself off when there is no db.
function sandbox(db, offers) {
  const els = new Map();
  const mk = (n) => ({ n, dataset: {}, disabled: false, textContent: '', classList: { add() {}, remove() {}, toggle() {} }, listeners: {}, addEventListener(e, f) { this.listeners[e] = f; }, setAttribute() {}, closest() { return this; } });
  const btns = offers.flatMap((o) => o.options.map((a) => Object.assign(mk('btn'), { dataset: { doc: o.docId, answer: a, id: o.id } })));
  const note = mk('note');
  const data = { textContent: JSON.stringify({ offers, labels: { sent: 'Answered: {answer}', offline: 'offline', failed: 'failed' } }) };
  const document = { getElementById: (i) => (i === 'offers' ? data : i === 'answers-note' ? note : null), querySelectorAll: () => btns, querySelector: () => null };
  const ctx = { document, claude: { use: async () => db }, Date, JSON, Promise, setTimeout, clearTimeout, console };
  const src = readFileSync(join(S, 'lib/page-script.mjs'), 'utf8').match(/`([\s\S]*)`/)[1];
  return { run: () => vm.runInNewContext(src, ctx), btns, note };
}
const fakeDb = (seed = []) => {
  const docs = new Map(seed.map((d) => [d.docId, d]));
  const writes = [];
  return { writes, docs, doc: (p) => ({ set: async (v) => { writes.push([p, v]); docs.set(p.split('/')[1], v); } }), collection: () => ({ get: async () => ({ docs: [...docs].map(([id, v]) => ({ id, data: () => v })) }), onSnapshot: (f) => f({ docs: [...docs].map(([id, v]) => ({ id, data: () => v })) }) }) };
};

test('page script: writes {id, answer, at} to answers/<docId> on a click; shows an answer already given; goes off without a db', async () => {
  const o = offersOf(acts().actions, FS);
  const db = fakeDb([{ docId: o[0].docId, id: o[0].id, answer: 'keep', at: '2026-12-05T08:00:00Z' }]);
  db.docs.set(o[0].docId, { id: o[0].id, answer: 'keep', at: '2026-12-05T08:00:00Z' });
  const sb = sandbox(db, o);
  await sb.run();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(sb.btns.every((b) => !b.disabled));
  const goBtn = sb.btns.find((b) => b.dataset.answer === 'go');
  await goBtn.listeners.click();
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0][0], `answers/${o[0].docId}`);
  assert.deepEqual(Object.keys(db.writes[0][1]).sort(), ['answer', 'at', 'id']);
  assert.equal(db.writes[0][1].answer, 'go');
  assert.equal(db.writes[0][1].id, o[0].id);
  const off = sandbox(null, o);
  await off.run();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(off.btns.every((b) => b.disabled), 'no db: buttons off');
  assert.equal(off.note.textContent, 'offline');
});

test('notify: the alert carries the page link when there is one, only an https link', () => {
  const card = { ...CARD({ actions: acts().actions }), at: new Date(NOW).toISOString() };
  assert.match(message(card, { now: NOW, dashboard: 'https://claude.ai/artifacts/abc' }), /Dashboard: https:\/\/claude\.ai\/artifacts\/abc/);
});

async function replay() {
  const d = mkdtempSync(join(tmpdir(), 'seo-ans-'));
  cpSync(FIX, d, { recursive: true });
  for (const f of ['keywords.json', 'backlinks.json']) utimesSync(join(d, f), new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T10:00:00Z'));
  const base = ['--data', d, '--base', SITE];
  await run(process.execPath, [join(S, 'health.mjs'), ...base, '--now', '2026-12-05T12:00:00.000Z'], { cwd: d });
  return { d, base };
}

test('end to end: health offers, the page is written online, answers are applied, the next card follows them', async () => {
  const { d, base } = await replay();
  const open = JSON.parse(readFileSync(join(d, 'decisions-open.json'), 'utf8'));
  assert.ok(open.offers.length >= 1);
  assert.equal(open.site, SITE);
  await run(process.execPath, [join(S, 'dashboard.mjs'), ...base, '--online'], { cwd: d });
  assert.ok(existsSync(join(d, 'dashboard-online.html')));
  assert.doesNotMatch(readFileSync(join(d, 'dashboard.html'), 'utf8'), /<script/);
  assert.match(readFileSync(join(d, 'dashboard-online.html'), 'utf8'), /data-doc=/);
  const o = open.offers[0];
  writeFileSync(join(d, 'answers-export.json'), JSON.stringify([{ id: o.docId, data: { id: o.id, answer: 'keep', at: '2026-12-05T10:00:00Z' } }, { id: 'dzzzz', data: { id: 'EVIL', answer: 'keep', at: '2026-12-05T10:00:00Z' } }]));
  const r = await run(process.execPath, [join(S, 'answers.mjs'), 'apply', '--from', join(d, 'answers-export.json'), ...base, '--now', '2026-12-05T12:00:00.000Z'], { cwd: d });
  assert.match(r.stdout, /1 applied/);
  assert.match(r.stdout, /1 ignored/);
  const reg = JSON.parse(readFileSync(join(d, 'decisions.json'), 'utf8'));
  assert.ok(reg.decisions.some((e) => e.id === o.id && e.answer === 'keep' && e.source === 'page'));
  assert.ok(reg.decisions.some((e) => e.id === 'TITLE_LENGTH'), 'the earlier decisions stay');
  await run(process.execPath, [join(S, 'health.mjs'), ...base, '--now', '2026-12-05T13:00:00.000Z'], { cwd: d });
  const again = JSON.parse(readFileSync(join(d, 'decisions-open.json'), 'utf8'));
  assert.ok(!again.offers.some((x) => x.id === o.id), 'answered: no longer offered');
});

test('answers.mjs apply: a broken decisions.json is never overwritten; a missing offers file says so', async () => {
  const { d, base } = await replay();
  writeFileSync(join(d, 'decisions.json'), '{ not json');
  writeFileSync(join(d, 'a.json'), '[]');
  await assert.rejects(run(process.execPath, [join(S, 'answers.mjs'), 'apply', '--from', join(d, 'a.json'), ...base], { cwd: d }), (e) => e.code === 1 && /decisions\.json/.test(e.stderr));
  assert.equal(readFileSync(join(d, 'decisions.json'), 'utf8'), '{ not json');
  const e2 = mkdtempSync(join(tmpdir(), 'seo-ans-'));
  writeFileSync(join(e2, 'a.json'), '[]');
  await assert.rejects(run(process.execPath, [join(S, 'answers.mjs'), 'apply', '--from', join(e2, 'a.json'), '--data', e2, '--base', SITE], { cwd: e2 }), (e) => e.code === 2 && /decisions-open/.test(e.stderr));
});
