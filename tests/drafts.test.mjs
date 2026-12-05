// Brief 0.6, phase 4: drafts the run writes. Every sentence names its source and quotes it; a script refuses the rest.
// The owner's own facts come in through text boxes on the page. Research sheets and tasks are deterministic. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDraft } from '../skills/seo-loop/scripts/lib/drafts.mjs';
import { guardOf } from '../skills/seo-loop/scripts/lib/claimguard.mjs';
import { researchOf } from '../skills/seo-loop/scripts/lib/research.mjs';
import { tasksOf } from '../skills/seo-loop/scripts/lib/tasks.mjs';
import { factOffers, applyAnswers, docIdOf } from '../skills/seo-loop/scripts/lib/answers.mjs';
import { render } from '../skills/seo-loop/scripts/lib/dashboard.mjs';
import { message } from '../skills/seo-loop/scripts/lib/notify.mjs';
import { DICT } from '../skills/seo-loop/scripts/lib/i18n.mjs';
import { SCRIPT } from '../skills/seo-loop/scripts/lib/page-script.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const FIX = new URL('./fixtures/actions-run/', import.meta.url).pathname;
const SITE = 'https://example.com';
const SOURCES = { 'file:content/years.md': 'Founded in 2015 and renewed in 2021.', 'file:content/guide.md': 'The widget guide explains how to cast a widget in three steps.', 'fact:q-years': 'We have cast widgets since 2011.', 'fact:price': 'We have cast widgets since 2011.' };
const read = (k, r) => SOURCES[`${k}:${r}`] ?? null;
const guard = guardOf();
const L = (text, kind, ref, quote) => ({ text, source: { kind, ref, quote } });
const GOOD = { id: 'title-guide', type: 'text', target: `${SITE}/guide`, field: 'title', before: 'Guide', lines: [L('How to cast a widget in three steps', 'file', 'content/guide.md', 'how to cast a widget in three steps')] };
const chk = (d, more = {}) => checkDraft(d, { read, guard, ...more });

test('checkDraft: a sourced draft is ready; a line without a source, or whose quote is not in the source, is refused', () => {
  assert.equal(chk(GOOD).status, 'ready');
  const noSrc = chk({ ...GOOD, lines: [{ text: 'We are a studio' }] });
  assert.equal(noSrc.status, 'refused');
  assert.match(noSrc.problems.join(), /no source/);
  const wrong = chk({ ...GOOD, lines: [L('Cast widgets fast', 'file', 'content/guide.md', 'cast widgets fast')] });
  assert.match(wrong.problems.join(), /quote is not in file/);
  const missing = chk({ ...GOOD, lines: [L('x y z', 'file', 'content/nope.md', 'x y z')] });
  assert.match(missing.problems.join(), /not found/);
});

test('checkDraft: a figure must be in the quoted source, and the claim guard still applies to each sentence', () => {
  const fig = chk({ ...GOOD, lines: [L('Cast a widget in 5 steps', 'file', 'content/guide.md', 'cast a widget in three steps')] });
  assert.match(fig.problems.join(), /figure "5"/);
  const ok = chk({ ...GOOD, lines: [L('Cast a widget in 3 steps', 'file', 'content/guide.md', 'in three steps')] });
  assert.match(ok.problems.join(), /figure "3"/, 'three is not 3: a figure is quoted as it is written');
  const claim = chk({ ...GOOD, lines: [L('The best widget guide', 'file', 'content/guide.md', 'The widget guide')] });
  assert.match(claim.problems.join(), /superlative/);
});

test('checkDraft: needs wait for the owner; once answered, a line may quote the fact', () => {
  const art = { id: 'art-guide', type: 'article', target: 'widget casting guide', query: 'widget casting guide', impressions: 240, plan: ['What it is', 'Our experience'], lines: [L('The widget guide explains the steps', 'file', 'content/guide.md', 'The widget guide explains how to cast a widget in three steps')], needs: [{ id: 'q-years', question: 'Since when do you cast widgets?' }] };
  const waiting = chk(art);
  assert.equal(waiting.status, 'draft');
  assert.deepEqual(waiting.needs.map((n) => [n.id, n.answered]), [['q-years', false]]);
  const done = chk({ ...art, lines: [...art.lines, L('We have cast widgets since 2011', 'fact', 'q-years', 'We have cast widgets since 2011')] }, { facts: new Map([['q-years', null]]) });
  assert.equal(done.status, 'ready');
});

test('checkDraft: type rules (text needs field and before, article needs measured demand, backlink never sent and no e-mail)', () => {
  assert.match(chk({ ...GOOD, field: 'nope' }).problems.join(), /field/);
  assert.match(chk({ ...GOOD, type: 'article' }).problems.join(), /impressions/);
  assert.match(chk({ ...GOOD, type: 'zzz' }).problems.join(), /type is one of/);
  const bl = { id: 'dir-1', type: 'backlink', target: 'dir-1', notSent: true, listing: { url: 'https://directory.example.org/add', verified: true }, lines: [L('The widget guide explains how to cast a widget', 'file', 'content/guide.md', 'The widget guide explains how to cast a widget')] };
  assert.equal(chk(bl).status, 'ready');
  assert.match(chk({ ...bl, notSent: false }).problems.join(), /notSent/);
  assert.match(chk({ ...bl, listing: { url: 'https://directory.example.org/add', verified: false } }).problems.join(), /verified listing/);
  assert.match(chk({ ...bl, contact: 'owner@example.org' }).problems.join(), /e-mail/);
  assert.match(chk(bl, { entity: 'Example makes widgets for studios' }).problems.join(), /canonical description/);
});

test('researchOf: demand without a page, and pages within reach of page 1; under the threshold is left out', () => {
  const targets = [{ query: 'widget casting guide', page: '/guide' }];
  const queries = [{ q: 'widget casting guide', impr: 300, pos: 12 }, { q: 'cast a widget', impr: 500, pos: 25 }, { q: 'tiny', impr: 3, pos: 3 }];
  const r = researchOf({ queries, targets, min: 200 });
  assert.deepEqual(r.map((f) => [f.kind, f.query]), [['no-page', 'cast a widget'], ['near-page-1', 'widget casting guide']]);
  assert.equal(r[1].page, '/guide');
  assert.match(r[0].why, /500 impressions at position 25\.0/);
  assert.deepEqual(researchOf({ queries, targets, min: 200 }), r, 'same inputs, same output');
});

test('tasksOf: one task per owner or decide action, with a due date and a stable id', () => {
  const acts = [{ id: 'A', code: 'A', who: 'owner', why: 'w', urls: [`${SITE}/a`] }, { id: 'B', code: 'B', who: 'decide', why: 'v', urls: [] }, { id: 'C', code: 'C', who: 'claude', why: 'x', urls: [] }];
  const t = tasksOf(acts, { now: Date.parse('2026-12-05T00:00:00Z'), dueDays: 3 });
  assert.deepEqual(t.map((x) => [x.who, x.due]), [['owner', '2026-12-08'], ['decide', '2026-12-08']]);
  assert.equal(t[0].id, `seo-loop-${docIdOf('A')}`);
});

test('facts: a text answer to a fact offer is filed in facts.json; too long, empty, or a keep on a fact is ignored', () => {
  const offers = factOffers([{ id: 'art-guide', status: 'draft', needs: [{ id: 'q-years', question: 'Since when?', answered: false }, { id: 'q-done', question: 'x', answered: true }] }]);
  assert.deepEqual(offers.map((o) => o.id), ['fact:q-years']);
  assert.deepEqual(offers[0].options, ['text']);
  const NOW = Date.parse('2026-12-05T12:00:00Z');
  const a = (more) => ({ id: 'fact:q-years', answer: 'text', at: '2026-12-05T09:00:00Z', ...more });
  const r = applyAnswers({ version: 1, decisions: [] }, offers, [a({ text: '  Since   2011 ' }), a({ text: '' }), a({ text: 'x'.repeat(501) }), a({ answer: 'keep', text: 'y' })], { now: NOW });
  assert.equal(r.applied.length, 1);
  assert.equal(r.ignored.length, 3);
  assert.deepEqual(r.facts.facts.map((f) => [f.id, f.text, f.source]), [['q-years', 'Since 2011', 'page']]);
  assert.equal(r.register.decisions.length, 0, 'a fact is not a decision');
  assert.equal(applyAnswers(r.register, offers, [a({ text: 'Since 2011' })], { now: NOW, facts: r.facts }).applied.length, 0, 'replay is a no-op');
});

test('render: drafts and research in the first block, a text box for each fact, escaped; the local page has no script', () => {
  const card = { version: 1, at: '2026-12-05T00:00:00Z', site: SITE, sources: {}, pillars: { 2: { name: 'On-page', colour: 'amber', errors: 0, warnings: 1, notes: [] } }, council: { status: 'not run' }, findings: [], decided: [], actions: [] };
  const drafts = { drafts: [{ id: 'title-guide', type: 'text', status: 'ready', problems: [] }, { id: 'art-<b>', type: 'article', status: 'refused', problems: ['line 1: no source'] }, { id: 'art-2', type: 'article', status: 'draft', problems: [] }] };
  const research = { fiches: [{ kind: 'no-page', query: 'cast <i>a</i> widget', why: '500 impressions' }] };
  const offers = [{ id: 'fact:q-years', docId: docIdOf('fact:q-years'), kind: 'fact', code: 'FACT', title: 'Since when? </script>', options: ['text'] }];
  const html = render([card], { drafts, research, online: { offers } });
  assert.match(html, /1 ready, 1 waiting for your facts, 1 refused/);
  assert.match(html, /art-&lt;b&gt;/);
  assert.match(html, /cast &lt;i&gt;a&lt;\/i&gt; widget/);
  assert.match(html, /<textarea data-fact="d[0-9a-f]{10}"/);
  assert.equal((html.match(/<script/g) || []).length, 2);
  assert.doesNotMatch(render([card], { drafts, research }), /<script|<textarea/);
  assert.match(render([card], { drafts, lang: 'fr' }), /1 prêts, 1 en attente de tes faits, 1 refusés/);
  assert.deepEqual(Object.keys(DICT.en).sort(), Object.keys(DICT.fr).sort());
});

test('page script: a text answer writes { id, answer: "text", text, at }; an empty box writes nothing', async () => {
  const offers = [{ id: 'fact:q-years', docId: 'dabc', kind: 'fact', options: ['text'] }];
  const writes = [];
  const area = { value: '  Since 2011  ', dataset: { fact: 'dabc' } };
  const btn = { dataset: { doc: 'dabc', id: 'fact:q-years', answer: 'text' }, disabled: false, classList: { toggle() {} }, setAttribute() {}, addEventListener(e, f) { this.click = f; } };
  const note = { textContent: '' };
  const document = { getElementById: (i) => (i === 'offers' ? { textContent: JSON.stringify({ offers, labels: { sent: 'ok {answer}' } }) } : note), querySelectorAll: (sel) => (sel.startsWith('textarea') ? [area] : [btn]), querySelector: () => null };
  const db = { doc: (p) => ({ set: async (v) => writes.push([p, v]) }), collection: () => ({ get: async () => ({ docs: [] }) }) };
  vm.runInNewContext(SCRIPT, { document, claude: { use: async () => db }, Date, JSON, Promise, setTimeout });
  await new Promise((r) => setTimeout(r, 20));
  area.value = '   ';
  await btn.click();
  assert.equal(writes.length, 0);
  area.value = '  Since 2011  ';
  await btn.click();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'answers/dabc');
  assert.deepEqual([writes[0][1].id, writes[0][1].answer, writes[0][1].text], ['fact:q-years', 'text', 'Since 2011']);
});

test('notify: the alert counts the drafts', () => {
  const card = { version: 1, at: '2026-12-05T12:00:00.000Z', site: SITE, pillars: { 2: { name: 'On-page', colour: 'green', errors: 0, warnings: 0 } }, council: { status: 'run' }, actions: [] };
  assert.match(message(card, { now: Date.parse('2026-12-05T13:00:00Z'), drafts: { drafts: [{ status: 'ready' }, { status: 'draft' }] } }), /Drafts: 1 ready, 1 waiting for your facts, 0 refused\./);
});

async function project() {
  const d = mkdtempSync(join(tmpdir(), 'seo-p4-'));
  const data = join(d, 'seo');
  mkdirSync(data);
  cpSync(FIX, data, { recursive: true });
  for (const f of ['keywords.json', 'backlinks.json']) utimesSync(join(data, f), new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T10:00:00Z'));
  mkdirSync(join(d, 'content'));
  writeFileSync(join(d, 'content/guide.md'), SOURCES['file:content/guide.md']);
  writeFileSync(join(d, ['', 'env'].join('.')), 'SECRET=abc123');
  const base = ['--data', data, '--base', SITE];
  await run(process.execPath, [join(S, 'health.mjs'), ...base, '--now', '2026-12-05T12:00:00.000Z'], { cwd: d });
  return { d, data, base };
}
const putDraft = (data, d) => {
  mkdirSync(join(data, 'drafts'), { recursive: true });
  writeFileSync(join(data, 'drafts', `${d.id}.json`), JSON.stringify(d));
};

test('end to end: health writes research sheets; drafts.mjs checks, refuses untraceable ones and merges fact questions into the page offers', async () => {
  const { d, data, base } = await project();
  assert.ok(Array.isArray(JSON.parse(readFileSync(join(data, 'research-latest.json'), 'utf8')).fiches));
  putDraft(data, GOOD);
  putDraft(data, { id: 'art-guide', type: 'article', target: 'q', query: 'q', impressions: 240, plan: ['a'], lines: [L('The widget guide explains the steps', 'file', 'content/guide.md', 'The widget guide explains how to cast a widget in three steps')], needs: [{ id: 'q-years', question: 'Since when do you cast widgets?' }] });
  const ok = await run(process.execPath, [join(S, 'drafts.mjs'), 'check', ...base], { cwd: d });
  assert.match(ok.stdout, /2 draft\(s\): 1 ready, 1 waiting for your facts, 0 refused/);
  const open = JSON.parse(readFileSync(join(data, 'decisions-open.json'), 'utf8'));
  assert.ok(open.offers.some((o) => o.id === 'fact:q-years' && o.kind === 'fact'));
  assert.ok(open.offers.some((o) => o.kind === 'finding'), 'the decision offers of health stay');
  // the owner answers on the page, the next check sees the fact
  writeFileSync(join(d, 'ans.json'), JSON.stringify([{ id: 'x', data: { id: 'fact:q-years', answer: 'text', text: 'We have cast widgets since 2011', at: '2026-12-05T10:00:00Z' } }]));
  const ap = await run(process.execPath, [join(S, 'answers.mjs'), 'apply', '--from', join(d, 'ans.json'), ...base, '--now', '2026-12-05T12:00:00.000Z'], { cwd: d });
  assert.match(ap.stdout, /1 applied/);
  assert.equal(JSON.parse(readFileSync(join(data, 'facts.json'), 'utf8')).facts[0].text, 'We have cast widgets since 2011');
  putDraft(data, { id: 'art-guide', type: 'article', target: 'q', query: 'q', impressions: 240, plan: ['a'], lines: [L('We have cast widgets since 2011', 'fact', 'q-years', 'We have cast widgets since 2011')], needs: [{ id: 'q-years', question: 'Since when do you cast widgets?' }] });
  assert.match((await run(process.execPath, [join(S, 'drafts.mjs'), 'check', ...base], { cwd: d })).stdout, /2 ready/);
  // refused: the project's secrets file, a path out of the project
  putDraft(data, { id: 'bad-1', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('Secret abc123', 'file', ['', 'env'].join('.'), 'abc123')] });
  putDraft(data, { id: 'bad-2', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('Hosts', 'file', '../../../etc/hosts', 'localhost')] });
  await assert.rejects(run(process.execPath, [join(S, 'drafts.mjs'), 'check', ...base], { cwd: d }), (e) => e.code === 1 && /REFUSED: bad-1/.test(e.stdout) && /REFUSED: bad-2/.test(e.stdout));
  const latest = JSON.parse(readFileSync(join(data, 'drafts-latest.json'), 'utf8'));
  assert.equal(latest.drafts.filter((x) => x.status === 'refused').length, 2);
});

test('tasks.mjs export: refused without a "tasks" section; with one, a task per owner or decide action', async () => {
  const { d, data, base } = await project();
  await assert.rejects(run(process.execPath, [join(S, 'tasks.mjs'), 'export', ...base], { cwd: d }), (e) => e.code === 2 && /no task manager/.test(e.stderr));
  writeFileSync(join(d, 'cfg.json'), JSON.stringify({ tasks: { dueDays: 5 } }));
  const r = await run(process.execPath, [join(S, 'tasks.mjs'), 'export', ...base, '--config', join(d, 'cfg.json'), '--now', '2026-12-05T12:00:00Z'], { cwd: d });
  assert.match(r.stdout, /task\(s\) written/);
  const t = JSON.parse(readFileSync(join(data, 'tasks-latest.json'), 'utf8'));
  assert.ok(t.tasks.length >= 1 && t.tasks.every((x) => x.due === '2026-12-10' && ['owner', 'decide'].includes(x.who)));
  assert.ok(existsSync(join(data, 'tasks-latest.json')));
});

test('checkDraft (review): a quote is a proof of the words and figures used, not a pass; figures match whole numbers', () => {
  const stolen = chk({ ...GOOD, lines: [L('We are the only certified provider in Europe', 'file', 'content/guide.md', 'the')] });
  assert.match(stolen.problems.join(), /words not in the quoted source/);
  const partial = chk({ ...GOOD, lines: [L('Rated 5 stars by 1 reviewers', 'file', 'content/years.md', 'Founded in 2015 and renewed in 2021')] });
  assert.match(partial.problems.join(), /figure "5"/);
  assert.match(partial.problems.join(), /figure "1"/);
  assert.equal(chk({ ...GOOD, lines: [L('Founded in 2015', 'file', 'content/years.md', 'Founded in 2015')] }).status, 'ready');
  assert.match(chk({ ...GOOD, lines: [L('Founded in ２０１５', 'file', 'content/years.md', 'Founded in 2015 and')] }).status, /ready|refused/);
});

test('checkDraft (review): a fact only counts for the question it answered, and only for a need of that draft', () => {
  const art = { id: 'a', type: 'article', target: 'q', query: 'q', impressions: 240, plan: ['a'], needs: [{ id: 'price', question: 'What is the price of B?' }], lines: [L('We have cast widgets since 2011', 'fact', 'price', 'We have cast widgets since 2011')] };
  const old = new Map([['price', 'What is the price of A?']]);
  assert.equal(chk(art, { facts: old }).status, 'refused', 'another question under the same id is not an answer');
  assert.equal(chk(art, { facts: new Map([['price', 'what is the  price of B?']]) }).status, 'ready');
  assert.match(chk({ ...art, needs: [] }, { facts: new Map([['price', null]]) }).problems.join(), /not an answered need/);
});

test('facts (review): a fact made only of invisible characters is ignored; the question is kept with the fact', () => {
  const offers = factOffers([{ id: 'd', status: 'draft', needs: [{ id: 'q', question: 'Since when?', answered: false }] }]);
  const NOW = Date.parse('2026-12-05T12:00:00Z');
  const r = applyAnswers({ decisions: [] }, offers, [{ id: 'fact:q', answer: 'text', text: '\u200b\u0007 ', at: '2026-12-05T09:00:00Z' }], { now: NOW });
  assert.equal(r.applied.length, 0);
  const ok = applyAnswers({ decisions: [] }, offers, [{ id: 'fact:q', answer: 'text', text: 'Since 2011', at: '2026-12-05T09:00:00Z' }], { now: NOW });
  assert.equal(ok.facts.facts[0].question, 'Since when?');
});

test('drafts.mjs (review): no reading through a symlink, from a dot-folder, from the drafts folder itself, or outside the project', async () => {
  const { d, data, base } = await project();
  const { symlinkSync } = await import('node:fs');
  symlinkSync('/etc/hosts', join(d, 'hosts-link'));
  mkdirSync(join(d, '.aws'));
  writeFileSync(join(d, '.aws', 'credentials'), 'aws secret value');
  const self = { id: 'self', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('Invented claim about us', 'data', 'drafts/self.json', 'Invented claim about us')] };
  putDraft(data, self);
  putDraft(data, { id: 'sym', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('localhost', 'file', 'hosts-link', 'localhost')] });
  putDraft(data, { id: 'dot', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('aws secret value', 'file', '.aws/credentials', 'aws secret value')] });
  writeFileSync(join(d, 'service-account.json'), '{"private": "zzz secret"}');
  writeFileSync(join(d, 'deploy.sh'), 'echo hidden command');
  putDraft(data, { id: 'key', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('zzz secret', 'file', 'service-account.json', 'zzz secret')] });
  putDraft(data, { id: 'sh', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('hidden command', 'file', 'deploy.sh', 'hidden command')] });
  putDraft(data, { id: 'own', type: 'text', target: 't', field: 'title', before: 'x', lines: [L('widget casting guide', 'data', 'keywords.json', 'widget casting guide')] });
  await assert.rejects(run(process.execPath, [join(S, 'drafts.mjs'), 'check', ...base], { cwd: d }), (e) => ['self', 'sym', 'dot', 'key', 'sh'].every((id) => new RegExp(`REFUSED: ${id}`).test(e.stdout)) && !/REFUSED: own/.test(e.stdout));
});

test('health keeps the fact questions the drafts step added (the page is not emptied between the two)', async () => {
  const { d, data, base } = await project();
  putDraft(data, { id: 'art', type: 'article', target: 'q', query: 'q', impressions: 240, plan: ['a'], lines: [L('The widget guide explains the steps', 'file', 'content/guide.md', 'The widget guide explains how to cast a widget in three steps')], needs: [{ id: 'q-years', question: 'Since when?' }] });
  await run(process.execPath, [join(S, 'drafts.mjs'), 'check', ...base], { cwd: d });
  await run(process.execPath, [join(S, 'health.mjs'), ...base, '--now', '2026-12-05T13:00:00.000Z'], { cwd: d });
  assert.ok(JSON.parse(readFileSync(join(data, 'decisions-open.json'), 'utf8')).offers.some((o) => o.id === 'fact:q-years'));
});

test('review: a short word outside the quote is refused too ("no" changes the meaning)', () => {
  assert.match(chk({ ...GOOD, lines: [L('No cast widgets in three steps', 'file', 'content/guide.md', 'cast a widget in three steps')] }).problems.join(), /words not in the quoted source/);
});
