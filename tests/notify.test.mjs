// Phase 4: the Telegram alert. A local fake Telegram server on 127.0.0.1; nothing reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { message, apiBase, tokenOk, LIMIT } from '../skills/seo-loop/scripts/lib/notify.mjs';

const run = promisify(execFile);
const S = new URL('../skills/seo-loop/scripts/', import.meta.url).pathname;
const SITE = 'https://example.com';
const TOKEN = `123456:${'A'.repeat(35)}`;
const NOW = Date.parse('2026-12-01T10:00:00Z');
const CARD = {
  version: 1, at: '2026-12-01T00:00:00Z', site: SITE,
  pillars: { 1: { name: 'Crawl and indexation', colour: 'green' }, 2: { name: 'On-page', colour: 'red', errors: 2 }, 9: { name: 'Rankings', colour: 'grey' } },
  actions: [{ code: 'TITLE_MISSING', pillar: 2, severity: 'error', count: 2, msg: 'no title', urls: [`${SITE}/a`] }],
  council: { status: 'not run' },
};

test('message: counts, the red pillars, best actions as paths, fixes, dashboard; withheld verdict said', () => {
  const t = message(CARD, { now: NOW, fixes: { site: SITE, at: '2026-12-01T02:00:00Z', status: 'ready', branch: 'seo/fixes', items: [{}, {}] }, dashboard: '/x/seo/dashboard.html' });
  assert.match(t, /1 red, 0 amber, 1 green, 1 not measured/);
  assert.match(t, /Red: On-page \(2 error\(s\)\)/);
  assert.match(t, /Verdict withheld/);
  assert.match(t, /1\. TITLE_MISSING \(On-page\): no title \[\/a\]/);
  assert.match(t, /Fixes ready: 2 on branch seo\/fixes\. Nothing is pushed/);
  assert.match(t, /Dashboard: \/x\/seo\/dashboard\.html/);
  assert.equal(message(null), null);
  const long = message({ ...CARD, actions: Array.from({ length: 3 }, () => ({ code: 'X', pillar: 2, msg: 'y'.repeat(5000) })) }, { now: NOW });
  assert.ok(long.length <= LIMIT);
});

test('the token can only go to Telegram or a local test server', () => {
  assert.equal(apiBase({}), 'https://api.telegram.org');
  assert.equal(apiBase({ SEO_LOOP_TELEGRAM_API: 'http://127.0.0.1:8080' }), 'http://127.0.0.1:8080');
  assert.equal(apiBase({ SEO_LOOP_TELEGRAM_API: 'https://evil.example.net' }), null);
  assert.equal(apiBase({ SEO_LOOP_TELEGRAM_API: 'http://127.0.0.1.evil.example.net:80' }), null);
  assert.equal(tokenOk(TOKEN), true);
  assert.equal(tokenOk('abc'), false);
});

function fakeTelegram(answer) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push({ url: req.url, body: b ? JSON.parse(b) : null });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(answer(req.url)));
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` })));
}
function project(notify) {
  const d = mkdtempSync(join(tmpdir(), 'seo-notify-'));
  mkdirSync(join(d, 'seo', 'health'), { recursive: true });
  writeFileSync(join(d, 'seo', 'health', '2026-12-01T00-00-00-000Z.json'), JSON.stringify(CARD));
  writeFileSync(join(d, 'seo-loop.config.json'), JSON.stringify({ site: SITE, notify }));
  return d;
}
const notify = (d, args, env) => run(process.execPath, [join(S, 'notify.mjs'), ...args, '--now', '2026-12-01T10:00:00Z'], { cwd: d, env: { PATH: process.env.PATH, ...env } }).then((r) => ({ code: 0, ...r }), (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));

test('notify.mjs: prints without --send and calls nothing; sends with --send; a refusal is reported with the token hidden', async () => {
  const t = await fakeTelegram((u) => (u.includes('fail') ? {} : u.endsWith('/sendMessage') ? { ok: true, result: { message_id: 1 } } : { ok: false, description: `bad ${TOKEN}` }));
  try {
    const d = project({ channel: 'telegram', chatId: '42' });
    const env = { SEO_LOOP_TELEGRAM_TOKEN: TOKEN, SEO_LOOP_TELEGRAM_API: t.base };
    let r = await notify(d, [], env);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /not sent: add --send/);
    assert.equal(t.seen.length, 0);
    r = await notify(d, ['--send'], env);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(t.seen[0].url, `/bot${TOKEN}/sendMessage`);
    assert.equal(t.seen[0].body.chat_id, '42');
    assert.deepEqual(t.seen[0].body.link_preview_options, { is_disabled: true });
    assert.match(t.seen[0].body.text, /SEO health: https:\/\/example\.com/);
    r = await notify(d, ['chat-id'], env);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /refused: bad <token>/);
    assert.doesNotMatch(r.stderr + r.stdout, new RegExp(TOKEN));
  } finally {
    t.srv.close();
  }
});

test('notify.mjs: a token in the config, no token, no channel, a foreign API: refused, nothing sent', async () => {
  const t = await fakeTelegram(() => ({ ok: true, result: {} }));
  try {
    const env = { SEO_LOOP_TELEGRAM_TOKEN: TOKEN, SEO_LOOP_TELEGRAM_API: t.base };
    let r = await notify(project({ channel: 'telegram', chatId: '42', botToken: TOKEN }), ['--send'], env);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /holds a secret/);
    r = await notify(project({ channel: 'telegram', chatId: '42' }), ['--send'], { SEO_LOOP_TELEGRAM_API: t.base });
    assert.match(r.stderr, /SEO_LOOP_TELEGRAM_TOKEN is missing/);
    r = await notify(project(null), ['--send'], env);
    assert.match(r.stderr, /No alert channel set/);
    r = await notify(project({ channel: 'telegram', chatId: '42' }), ['--send'], { ...env, SEO_LOOP_TELEGRAM_API: 'https://evil.example.net' });
    assert.match(r.stderr, /may only be https:\/\/api\.telegram\.org/);
    assert.equal(t.seen.length, 0);
  } finally {
    t.srv.close();
  }
});

test('notify.mjs chat-id: lists the chats the bot sees', async () => {
  const t = await fakeTelegram(() => ({ ok: true, result: [{ message: { chat: { id: 777, type: 'private', username: 'someone' } } }] }));
  try {
    const r = await notify(project(null), ['chat-id'], { SEO_LOOP_TELEGRAM_TOKEN: TOKEN, SEO_LOOP_TELEGRAM_API: t.base });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /- 777: private @someone/);
  } finally {
    t.srv.close();
  }
});

test('review: an old card is never sent as this month\'s news; failed steps and old data are said', () => {
  const stale = message(CARD, { now: NOW + 40 * 86400000, run: { site: SITE, at: '2027-01-10T00:00:00Z', steps: [{ step: 'audit', ok: false, error: 'site down' }] } });
  assert.match(stale, /NO NEW REPORT CARD this run/);
  assert.match(stale, /its colours are old/);
  assert.match(stale, /audit failed \(site down\)/);
  assert.doesNotMatch(stale, /Best actions/);
  const card = { ...CARD, sources: { audit: { ok: true, at: '2026-10-20T00:00:00Z' }, content: { ok: true, at: '2026-12-01T00:00:00Z' } } };
  const t = message(card, { now: NOW, run: { site: `${SITE}/`, steps: [{ step: 'audit', ok: false, error: 'timeout' }, { step: 'collect' }, { step: 'psi', ok: true }] } });
  assert.match(t, /Steps not done: audit failed \(timeout\); collect skipped/);
  assert.match(t, /Older data in this card: audit 2026-10-20/);
  assert.doesNotMatch(t, /psi/);
});

test('review: fixes from an older run, a "ready" with nothing in it, or another form of the site', () => {
  const base = { site: `${SITE}/`, status: 'ready', branch: 'seo/fixes-x', items: [{ finding: 'TITLE_LENGTH' }] };
  assert.match(message(CARD, { now: NOW, fixes: { ...base, at: '2026-12-01T03:00:00Z' } }), /Fixes ready: 1 on branch seo\/fixes-x/);
  assert.doesNotMatch(message(CARD, { now: NOW, fixes: { ...base, at: '2026-11-01T03:00:00Z' } }), /Fixes ready/);
  assert.doesNotMatch(message(CARD, { now: NOW, fixes: { ...base, at: '2026-12-01T03:00:00Z', items: [] } }), /Fixes ready/);
  assert.doesNotMatch(message(CARD, { now: NOW, fixes: { ...base, at: '2026-12-01T03:00:00Z', branch: '' } }), /Fixes ready/);
});

test('review: a redirect is not followed with the token; no "site" in the config, no send', async () => {
  const t = await fakeTelegram(() => ({ ok: true, result: {} }));
  const redirect = http.createServer((req, res) => {
    res.writeHead(307, { location: `${t.base}${req.url}` });
    res.end();
  });
  await new Promise((ok) => redirect.listen(0, '127.0.0.1', ok));
  try {
    const d = project({ channel: 'telegram', chatId: '42' });
    let r = await notify(d, ['--send'], { SEO_LOOP_TELEGRAM_TOKEN: TOKEN, SEO_LOOP_TELEGRAM_API: `http://127.0.0.1:${redirect.address().port}` });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /no answer/);
    assert.doesNotMatch(r.stderr, new RegExp(TOKEN));
    assert.equal(t.seen.length, 0);
    writeFileSync(join(d, 'seo-loop.config.json'), JSON.stringify({ notify: { channel: 'telegram', chatId: '42' } }));
    r = await notify(d, ['--send'], { SEO_LOOP_TELEGRAM_TOKEN: TOKEN, SEO_LOOP_TELEGRAM_API: t.base });
    assert.match(r.stderr, /Set "site"/);
    assert.equal(t.seen.length, 0);
  } finally {
    t.srv.close();
    redirect.close();
  }
});
