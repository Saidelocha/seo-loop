#!/usr/bin/env node
// seo-loop / dashboard: writes <dataDir>/dashboard.html from the saved report cards (<dataDir>/health/*.json, written by
// health.mjs), the fixes the loop prepared (<dataDir>/fixes-latest.json) and its run record (<dataDir>/loop-run.json,
// LOOP.md). No network.
//
//   node dashboard.mjs [--max 12] [--online]
//
// --online also writes dashboard-online.html: the same page with answer buttons and one script, to publish as a private
// artifact (LOOP.md). The local page stays without any script.
//
// Cards of another site than the newest one (or than "site" in the config) are left out, never mixed.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { render } from './lib/dashboard.mjs';
import { OPTIONS } from './lib/answers.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const max = Number(argOpt(argv, 'max', 12));
if (!Number.isInteger(max) || max < 1) {
  console.error('--max is a whole number of 1 or more');
  process.exit(1);
}
const D = cfg.dataDir;
const HDIR = join(D, 'health');
const read = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};
let cards = existsSync(HDIR) ? readdirSync(HDIR).filter((f) => f.endsWith('.json')).sort().map((f) => read(join(HDIR, f))).filter(Boolean) : [];
if (cfg.site) cards = cards.filter((c) => String(c.site).replace(/\/$/, '') === cfg.site);
const opts = { lang: cfg.lang, fixes: read(join(D, 'fixes-latest.json')), run: read(join(D, 'loop-run.json')), drafts: read(join(D, 'drafts-latest.json')), research: read(join(D, 'research-latest.json')), max };
const html = render(cards, opts);
if (!html) {
  console.error(`No report card under ${HDIR}: run health.mjs first.`);
  process.exit(2);
}
const out = join(D, 'dashboard.html');
writeFileSync(out, html);
console.log(`Dashboard: ${out}`);
if (argv.includes('--online')) {
  const open = read(join(D, 'decisions-open.json'));
  const offers = open && String(open.site).replace(/\/$/, '') === String(cards.at(-1).site).replace(/\/$/, '') && Array.isArray(open.offers) ? open.offers.filter((o) => o && typeof o.id === 'string' && typeof o.docId === 'string' && (OPTIONS.every((x) => o.options?.includes(x)) || (o.kind === 'fact' && o.options?.length === 1 && o.options[0] === 'text'))) : [];
  const on = join(D, 'dashboard-online.html');
  writeFileSync(on, render(cards, { ...opts, online: { offers } }));
  console.log(`Online page: ${on} (${offers.length} question(s) to answer)`);
}
