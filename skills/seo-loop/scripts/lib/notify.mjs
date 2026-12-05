// The loop's alert: a short plain-text message from the newest report card and the prepared fixes. Pure function.
// Plain text on purpose: no parse mode, so nothing read from a site can turn into a link or markup in the message.
import { PILLARS } from './health.mjs';
import { safe } from './html.mjs';
import { fixesFor, runFor } from './dashboard.mjs';

export const LIMIT = 4096; // Telegram sendMessage: "1-4096 characters after entities parsing" (Bot API 10.5, read 2026-12-04)

const DAY = 86400000;
// card: the newest saved card. run: the loop's record of this run (LOOP.md). A card older than maxCardDays is not this
// run's: the message then says the run produced no card, never repeats old colours as news.
export function message(card, { fixes = null, run = null, drafts = null, dashboard = '', top = 3, now = Date.now(), maxCardDays = 2 } = {}) {
  if (!card?.pillars || !card.site) return null;
  const site = card.site;
  const short = (s, n = 160) => safe(String(s ?? '').split(site).join(''), n);
  const rn = runFor(run, card);
  const failed = rn?.bad.length ? `Steps not done: ${rn.bad.map((b) => `${short(b.step, 30)} ${b.status}${b.error ? ` (${short(b.error, 80)})` : ''}`).join('; ')}` : '';
  if (!(now - Date.parse(card.at) <= maxCardDays * DAY))
    return [`SEO loop: ${safe(site, 120)}: NO NEW REPORT CARD this run.`, `The newest card is from ${String(card.at || 'an unknown date').slice(0, 10)}: its colours are old, not this month's.`, failed, 'Read the run log of the scheduled task.'].filter(Boolean).join('\n');
  const ps = Object.entries(card.pillars);
  const n = (c) => ps.filter(([, p]) => p.colour === c).length;
  const L = [`SEO health: ${safe(site, 120)} (${String(card.at || '').slice(0, 10)})`];
  L.push(`${n('red')} red, ${n('amber')} amber, ${n('green')} green, ${ps.length - n('red') - n('amber') - n('green')} not measured`);
  const red = ps.filter(([, p]) => p.colour === 'red').map(([k, p]) => `${p.name || PILLARS[k]} (${p.errors || 0} error(s))`);
  if (red.length) L.push(`Red: ${red.join(', ')}`);
  if (failed) L.push(failed);
  const old = Object.entries(card.sources || {}).filter(([, x]) => x?.ok && Date.parse(card.at) - Date.parse(x.at) > 7 * DAY).map(([k, x]) => `${k} ${String(x.at).slice(0, 10)}`);
  if (old.length) L.push(`Older data in this card: ${old.join(', ')}`);
  if (card.council?.status !== 'run') L.push(`Verdict withheld: council ${short(card.council?.status || 'not run', 40)}. Colours are the scripts' reading.`);
  const acts = (card.actions || []).slice(0, top);
  if (acts.length) {
    L.push('', 'Best actions:');
    acts.forEach((a, i) => L.push(a.who ? `${i + 1}. ${short(a.code, 40)} [${short(a.who, 10)}, ${short(a.reliability, 12)}] (${PILLARS[a.pillar] || a.pillar}): ${short(a.why)}${a.urls?.[0] ? ` [${short(a.urls[0], 80)}]` : ''}` : `${i + 1}. ${short(a.code, 40)} (${PILLARS[a.pillar] || a.pillar}): ${short(a.msg)}${a.urls?.[0] ? ` [${short(a.urls[0], 80)}]` : ''}`));
  }
  if (card.decided?.length) L.push(`${card.decided.length} already decided by you: not listed.`);
  const fx = fixesFor(fixes, card);
  L.push('');
  if (fx?.status === 'ready') L.push(`Fixes ready: ${fx.items.length} on branch ${short(fx.branch, 80)}. Nothing is pushed: read the diff, then push or drop it.`);
  else if (fx?.status === 'failed') L.push(`The fix step failed: ${short(fx.error, 120)}. Nothing was changed.`);
  else if (fx?.status === 'none') L.push('No safe fix to prepare this time.');
  const dl = Array.isArray(drafts?.drafts) ? drafts.drafts : [];
  if (dl.length) L.push(`Drafts: ${dl.filter((d) => d.status === 'ready').length} ready, ${dl.filter((d) => d.status === 'draft').length} waiting for your facts, ${dl.filter((d) => d.status === 'refused').length} refused.`);
  if (dashboard) L.push(`Dashboard: ${dashboard}`);
  const text = L.join('\n');
  return text.length > LIMIT ? `${text.slice(0, LIMIT - 20)}\n[cut at 4096 chars]` : text;
}

// Where the requests go. Only Telegram itself, or a local test server: an environment variable must never be able to
// send the token somewhere else.
export function apiBase(env = process.env) {
  const b = env.SEO_LOOP_TELEGRAM_API || 'https://api.telegram.org';
  return b === 'https://api.telegram.org' || /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(b) ? b : null;
}
export const tokenOk = (t) => typeof t === 'string' && /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t);
export const redact = (s, token) => (token ? String(s).split(token).join('<token>') : String(s));
