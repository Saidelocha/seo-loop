#!/usr/bin/env node
// seo-loop / links: backlink follow-up. It CONTACTS NO ONE: it reads <dataDir>/backlinks.json and checks pages.
//
//   node links.mjs next                      what is waiting, and who acts (the assistant, the owner, the script)
//   node links.mjs verify [--allow-private]  opens each sent / replied / live target and looks for a link to your site
//   node links.mjs gsc [--file FILE]         reads the Search Console Links report saved by COLLECT.md (no network)
//
// States: found > drafted > approved > sent > replied > live   (or rejected, at any time)
//   found     a target was spotted and its listing page was opened            (assistant)
//   drafted   a message is written in <dataDir>/outreach/<id>.md              (assistant)
//   approved  the owner read and validated the text                            (owner)
//   sent      the owner sent it THEMSELVES and said so                         (owner)
//   replied   the target answered                                              (owner, then the assistant drafts the next step)
//   live      `verify` found the link on a page that answered HTTP 200         (script)
//
// `verify` fetches third-party pages that came from a file an assistant fills in, so it refuses loopback, private,
// link-local and internal hosts, also when a public name resolves to one and after a redirect. It makes one GET per
// target (it does not read the target's robots.txt) with a pause between targets. --allow-private lifts the host
// refusal, for local testing only. A target is demoted from live only on proof: a 200 page that no longer links to you.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { readLinks, crossCheck, summarise } from './lib/gsclinks.mjs';
import { safeGet, sleep } from './lib/http.mjs';
import { attr, safe } from './lib/html.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const cfg = loadConfig(argv.slice(1));
if (!cfg.site) {
  console.error('Missing site. Pass --base https://example.com or set "site" in seo-loop.config.json');
  process.exit(1);
}
if (cmd === 'gsc') {
  // The Search Console Links report saved by the user's AI (COLLECT.md). Reads files only, no network.
  const dir = join(cfg.dataDir, 'collected');
  const file = argOpt(argv, 'file', existsSync(dir) ? readdirSync(dir).filter((f) => /^gsc-links-.*\.json$/.test(f)).sort().map((f) => join(dir, f)).at(-1) : null);
  if (!file || !existsSync(file)) {
    console.error(`No ${join(dir, 'gsc-links-<date>.json')}: collect it first (COLLECT.md, Search Console Links).`);
    process.exit(1);
  }
  let read;
  try {
    read = readLinks(JSON.parse(readFileSync(file, 'utf8')), cfg.site);
  } catch (e) {
    read = { ok: false, refused: `unreadable JSON: ${e.message}` };
  }
  if (!read.ok) {
    console.error(`REFUSED ${file}: ${read.refused}. Nothing is concluded from it (not zero links: unknown).`);
    process.exit(2);
  }
  console.log(`# Search Console links (${file}): ${read.rows} rows. A sample: "not listed" never means "no link"; nofollow is not shown.`);
  for (const w of read.warnings) console.log(`! ${w}`);
  const s = summarise(read);
  const show = (title, rows, fmt) => rows.length && console.log(`\n## ${title}\n${rows.map((r) => safe(`- ${fmt(r)}`, 300)).join('\n')}`);
  show('Top linking sites', s.sites, (r) => `${r.site}: ${r.linkingPages ?? '?'} linking page(s)${r.targetPages !== undefined ? ` to ${r.targetPages} of your pages` : ''}`);
  show('Top linked pages', s.pages, (r) => `${r.page.replace(cfg.site, '') || '/'}: ${r.links ?? '?'} links${r.sites !== undefined ? ` from ${r.sites} sites` : ''}`);
  show('Top linking text', s.text, (r) => `"${r.text}"`);
  show('Internal: top linked pages', s.internal, (r) => `${r.page.replace(cfg.site, '') || '/'}: ${r.links ?? '?'} links`);
  if (existsSync(cfg.backlinks)) {
    let targets = [];
    try {
      targets = JSON.parse(readFileSync(cfg.backlinks, 'utf8')).targets || [];
    } catch (e) {
      console.log(`\n! ${cfg.backlinks} unreadable (${e.message}): no cross-check with your targets`);
    }
    const lines = crossCheck(read, Array.isArray(targets) ? targets : []);
    show('Your outreach targets (backlinks.json)', lines, (l) => `[${l.state}] ${l.id}: ${l.msg}`);
  }
  process.exit(0);
}
if (!existsSync(cfg.backlinks)) {
  console.error(`No ${cfg.backlinks}. Copy examples/backlinks.json there first.`);
  process.exit(1);
}
const HOST = new URL(cfg.site).hostname.replace(/^www\./, '');
const data = JSON.parse(readFileSync(cfg.backlinks, 'utf8'));
if (!data || !Array.isArray(data.targets)) {
  console.error(`${cfg.backlinks} must look like { "targets": [ ... ] }`);
  process.exit(1);
}
// Ids become file names (outreach/<id>.md): lower-case letters, digits and dashes only.
const badId = data.targets.find((t) => !/^[a-z0-9][a-z0-9-]*$/.test(String(t.id)));
if (badId) {
  console.error(`Invalid id "${safe(badId.id, 60)}" in ${cfg.backlinks}: use lower-case letters, digits and dashes.`);
  process.exit(1);
}

const WHO = {
  found: ['assistant', 'write the draft (owner voice, canonical description)'],
  drafted: ['owner', 'read and approve the text'],
  approved: ['owner', 'send it personally, then say "sent"'],
  sent: ['owner', 'follow up after 7 days if there is no reply'],
  replied: ['assistant', 'draft the next message for approval'],
  live: ['script', 'verify the link every month'],
};
const today = () => new Date().toISOString().slice(0, 10);

if (cmd === 'next') {
  const open = data.targets.filter((t) => t.status !== 'rejected');
  for (const t of open) {
    const [who, what] = Object.hasOwn(WHO, t.status) ? WHO[t.status] : ['?', '?'];
    console.log(safe(`- [${t.status}] ${t.name} (${t.kind}): ${who}: ${what}${t.verified ? '' : ' (listing not verified)'}${t.note ? ` [${t.note}]` : ''}`, 400));
  }
  console.log(`\n${open.length} active targets, ${data.targets.filter((t) => t.linked).length} live links.`);
} else if (cmd === 'verify') {
  const check = data.targets.filter((t) => ['sent', 'replied', 'live'].includes(t.status));
  if (!check.length) console.log('Nothing has been sent yet: nothing to verify.');
  for (const [i, t] of check.entries()) {
    if (i && cfg.delayMs) await sleep(cfg.delayMs);
    const name = safe(t.name, 80);
    const r = await safeGet(t.linkUrl || t.url, { ua: 'seo-loop/0.1 (backlink check)', publicOnly: !argv.includes('--allow-private') });
    if (r.status !== 200) {
      // Not proof either way (a 403, a 429, a 5xx, a page too large, a network error): report it, change nothing.
      console.log(`? ${name}: ${r.error || `HTTP ${r.status}`}: status left as it was, check by hand`);
      continue;
    }
    // Only real links: not an <a> in a comment, a script or a noscript block.
    const visible = r.text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
    const anchors = [...visible.matchAll(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map((m) => m[0]).filter((tag) => {
      try {
        return new URL(attr(tag, 'href') || '', r.url).hostname.replace(/^www\./, '') === HOST;
      } catch {
        return false;
      }
    });
    t.lastChecked = today();
    const wasLive = t.status === 'live';
    t.linked = anchors.length > 0;
    if (t.linked) {
      t.status = 'live';
      delete t.note;
      t.rel = anchors.some((a) => /(^|\s)(nofollow|ugc|sponsored)(\s|$)/i.test(attr(a, 'rel') || '')) ? 'nofollow/ugc/sponsored' : 'followed';
    } else if (wasLive) {
      t.status = 'sent';
      t.note = `link no longer found on ${today()}`;
    }
    console.log(`${t.linked ? 'OK' : 'NO'} ${name}: HTTP 200${t.linked ? `, link found (${t.rel})` : ', no link to your site'}${wasLive && !t.linked ? ' (it was live: back to sent)' : ''}`);
  }
  writeFileSync(cfg.backlinks, JSON.stringify(data, null, 2) + '\n');
} else {
  console.error('usage: links.mjs next | verify [--allow-private] | gsc [--file FILE]');
  process.exit(1);
}
