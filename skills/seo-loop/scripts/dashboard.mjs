#!/usr/bin/env node
// seo-loop / dashboard: writes <dataDir>/dashboard.html from the saved report cards (<dataDir>/health/*.json, written by
// health.mjs), the fixes the loop prepared (<dataDir>/fixes-latest.json) and its run record (<dataDir>/loop-run.json,
// LOOP.md). No network.
//
//   node dashboard.mjs [--max 12]
//
// Cards of another site than the newest one (or than "site" in the config) are left out, never mixed.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { render } from './lib/dashboard.mjs';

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
const html = render(cards, { lang: cfg.lang, fixes: read(join(D, 'fixes-latest.json')), run: read(join(D, 'loop-run.json')), max });
if (!html) {
  console.error(`No report card under ${HDIR}: run health.mjs first.`);
  process.exit(2);
}
const out = join(D, 'dashboard.html');
writeFileSync(out, html);
console.log(`Dashboard: ${out}`);
