#!/usr/bin/env node
// seo-loop / notify: the loop's alert, by Telegram. It prints the message; it sends it only with --send.
//
//   node notify.mjs              prints the message built from the newest card in <dataDir>/health/ (nothing sent)
//   node notify.mjs --send       sends it to "notify.chatId" (seo-loop.config.json) through your own bot
//   node notify.mjs ... --now ISO   the date to judge the card's age against (tests)
//   node notify.mjs chat-id      after you wrote any message to your bot: lists the chats it sees, to find your chatId
//
// The bot token is read from the environment variable SEO_LOOP_TELEGRAM_TOKEN only, never from a file: a config that
// holds a token is refused. Create the bot with @BotFather in Telegram (LOOP.md, "Alert").
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safe } from './lib/html.mjs';
import { message, apiBase, tokenOk, redact } from './lib/notify.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const now = argOpt(argv, 'now', null) === null ? Date.now() : Date.parse(argOpt(argv, 'now', ''));
const token = process.env.SEO_LOOP_TELEGRAM_TOKEN || '';
const n = cfg.notify;
const die = (code, msg) => {
  console.error(redact(msg, token));
  process.exit(code);
};
if (n && typeof n === 'object' && Object.keys(n).some((k) => /token|secret|key/i.test(k)))
  die(1, 'seo-loop.config.json holds a secret under "notify": remove it. The token goes in the environment variable SEO_LOOP_TELEGRAM_TOKEN only.');
if (!Number.isFinite(now)) die(1, '--now is an ISO date, for example 2026-12-03T12:00:00Z');
const base = apiBase();
if (!base) die(1, 'SEO_LOOP_TELEGRAM_API may only be https://api.telegram.org or a local test server (http://127.0.0.1:port).');

async function call(method, body) {
  if (!tokenOk(token)) die(1, 'SEO_LOOP_TELEGRAM_TOKEN is missing or does not look like a bot token (digits, a colon, then letters).');
  let res, j;
  try {
    // redirect: 'error': the token is in the path, it must never follow a redirect to another host.
    res = await fetch(`${base}/bot${token}/${method}`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    j = await res.json();
  } catch (e) {
    die(1, `Telegram ${method}: no answer (${safe(redact(e.message, token), 120)}). Nothing was sent.`);
  }
  if (!j || j.ok !== true) die(1, `Telegram ${method} refused: ${safe(redact(j?.description || `HTTP ${res.status}`, token), 200)}. Nothing was sent.`);
  return j.result;
}

if (argv[0] === 'chat-id') {
  const ups = await call('getUpdates', { limit: 100 });
  const chats = new Map();
  for (const u of Array.isArray(ups) ? ups : []) {
    const c = u?.message?.chat;
    if (c && c.id !== undefined) chats.set(c.id, `${c.id}: ${c.type || '?'} ${safe(c.username ? `@${c.username}` : c.title || c.first_name || '', 60)}`);
  }
  if (!chats.size) die(2, 'No chat seen: write any message to your bot in Telegram, then run this again.');
  console.log('Chats your bot sees (put yours in seo-loop.config.json as "notify": { "channel": "telegram", "chatId": "..." }):');
  for (const l of chats.values()) console.log(`- ${l}`);
  process.exit(0);
}

const HDIR = join(cfg.dataDir, 'health');
const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};
const files = existsSync(HDIR) ? readdirSync(HDIR).filter((f) => f.endsWith('.json')).sort() : [];
const card = files.length ? read(join(HDIR, files.at(-1))) : null;
if (cfg.site && card && String(card.site).replace(/\/$/, '') !== cfg.site) die(2, `The newest card is for ${safe(card.site, 80)}, not ${cfg.site}: nothing to say.`);
const dash = join(cfg.dataDir, 'dashboard.html');
// The private page the loop published (page.json: { url }, written by the run, LOOP.md): its link replaces the local file path.
const pageUrl = (() => {
  const u = argOpt(argv, 'url', null) ?? read(join(cfg.dataDir, 'page.json'))?.url;
  return typeof u === 'string' && u.length < 300 && /^https:\/\/[^\s<>"']+$/.test(u) ? u : '';
})();
const text = message(card, { fixes: read(join(cfg.dataDir, 'fixes-latest.json')), run: read(join(cfg.dataDir, 'loop-run.json')), drafts: read(join(cfg.dataDir, 'drafts-latest.json')), now, dashboard: pageUrl || (existsSync(dash) ? resolve(dash) : '') });
if (!text) die(2, `No report card under ${HDIR}: run health.mjs first. Nothing was sent.`);
console.log(text);
if (!argv.includes('--send')) {
  console.log('\n(not sent: add --send)');
  process.exit(0);
}
if (!cfg.site) die(1, 'Set "site" in seo-loop.config.json before sending: without it, a card for another site could go out.');
if (n?.channel !== 'telegram') die(1, 'No alert channel set: add "notify": { "channel": "telegram", "chatId": "..." } to seo-loop.config.json.');
if (!/^-?\d+$|^@\w{5,}$/.test(String(n.chatId ?? ''))) die(1, '"notify.chatId" is a number (find it with: node notify.mjs chat-id) or a public @channel name.');
await call('sendMessage', { chat_id: n.chatId, text, link_preview_options: { is_disabled: true } });
console.log(`\nSent to Telegram chat ${safe(String(n.chatId), 40)}.`);
