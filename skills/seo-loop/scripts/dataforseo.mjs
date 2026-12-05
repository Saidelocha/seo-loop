#!/usr/bin/env node
// seo-loop / dataforseo: OPTIONAL paid search volumes (Google Ads data through DataForSEO). OFF by default.
//
//   node dataforseo.mjs --keywords "a, b" | --keywords-file list.txt --location-code 2704 --language-code vi [--yes]
//
// It refuses to make any request unless ALL of these hold, checked in this order before the first byte goes out:
//   1. seo-loop.config.json has "dataforseo": { "enabled": true, "maxSpendUsd": <cap> } (a cap above 0, your choice);
//   2. DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are set in the environment (never in a file of the repo);
//   3. what was already spent (<dataDir>/dataforseo-ledger.json) plus this run's estimate stays under the cap;
//   4. --yes is given. Without it the run is a dry run: it prints the estimate and sends nothing.
// Price used for the estimate: "pricePerTaskUsd" in the config, default 0.09 per task of up to 1,000 keywords
// (DataForSEO pricing page, Google Ads search volume "live", read 2026-12-02). DataForSEO also lets you set a daily
// limit in its own dashboard: set it too. Each task is booked at the estimate BEFORE the request, then settled at the cost
// the API reports (kept at the estimate when it reports none): a crash or a lost answer can only over-count the spend.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet } from './lib/http.mjs';
import { safe, localTestUrl } from './lib/html.mjs';

const API = 'https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/live';
const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const d = cfg.dataforseo || {};
const usd = (x) => `USD ${x.toFixed(2)}`; // no "$${...}": a static scanner cannot parse it
const stop = (msg, code = 1) => {
  console.error(msg);
  process.exit(code);
};

if (d.enabled !== true) stop('DataForSEO is disabled (the default). It is paid. To use it, set "dataforseo": { "enabled": true, "maxSpendUsd": 5 } in seo-loop.config.json, with a cap you chose.');
const cap = Number(d.maxSpendUsd);
if (!Number.isFinite(cap) || cap <= 0) stop('No spending cap: set "dataforseo.maxSpendUsd" to a positive number of US dollars before the first call.');
const login = process.env.DATAFORSEO_LOGIN;
const password = process.env.DATAFORSEO_PASSWORD;
if (!login || !password) stop('Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in the environment (API credentials from your DataForSEO dashboard).');
const location = Number(argOpt(argv, 'location-code', NaN));
const language = argOpt(argv, 'language-code', '');
if (!Number.isInteger(location) || !/^[a-z]{2,3}$/.test(language)) stop('--location-code <number> (for example 2704 for Vietnam) and --language-code <code> (for example vi) are required');
const file = argOpt(argv, 'keywords-file', null);
const raw = file ? readFileSync(file, 'utf8').split(/\r?\n/) : argOpt(argv, 'keywords', '').split(',');
const keywords = [...new Set(raw.map((s) => safe(s, 80).toLowerCase()).filter(Boolean))];
if (!keywords.length) stop('No keyword: --keywords "a, b" or --keywords-file list.txt');

const price = Number(d.pricePerTaskUsd) > 0 ? Number(d.pricePerTaskUsd) : 0.09;
const tasks = [];
for (let i = 0; i < keywords.length; i += 1000) tasks.push(keywords.slice(i, i + 1000));
const ledgerPath = join(cfg.dataDir, 'dataforseo-ledger.json');
let ledger = { spentUsd: 0, calls: [] };
if (existsSync(ledgerPath)) {
  try {
    ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  } catch {
    stop(`${ledgerPath} is unreadable: fix it before spending (it is what keeps the cap honest).`);
  }
  if (!Number.isFinite(ledger.spentUsd) || !Array.isArray(ledger.calls)) stop(`${ledgerPath} has no valid "spentUsd": fix it before spending.`);
}
const estimate = tasks.length * price;
console.log(`DataForSEO: ${keywords.length} keyword(s), ${tasks.length} task(s), estimate ${usd(estimate)}; spent so far ${usd(ledger.spentUsd)}; cap ${usd(cap)}`);
if (ledger.spentUsd + estimate > cap) stop(`Refused: ${usd(ledger.spentUsd)} spent + ${usd(estimate)} estimated would pass the cap of ${usd(cap)}. Nothing was sent.`, 2);
if (!argv.includes('--yes')) {
  console.log('Dry run. Nothing was sent. Add --yes to make the paid call.');
  process.exit(0);
}

const api = argOpt(argv, 'api', API); // tests point this at a local fake; nothing else, so credentials only go to DataForSEO
if (api !== API && !localTestUrl(api)) stop('--api is for local tests only (http://127.0.0.1)');
const auth = 'Basic ' + Buffer.from(`${login}:${password}`).toString('base64');
const rows = [];
const errors = [];
mkdirSync(join(cfg.dataDir, 'collected'), { recursive: true });
// One run at a time: two runs reading the same ledger would both pass the cap check.
const lock = `${ledgerPath}.lock`;
try {
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
} catch {
  stop(`${lock} exists: another run is in progress, or one crashed. Check the ledger, then delete the lock by hand.`, 2);
}
const saveLedger = () => writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n');
const round = (x) => Math.round(x * 1e6) / 1e6;
for (const batch of tasks) {
  if (ledger.spentUsd + price > cap) {
    errors.push('cap reached before the next task: stopped');
    break;
  }
  // The estimate is booked BEFORE the request: a crash or a lost answer can only over-count, never under-count.
  const entry = { at: new Date().toISOString(), keywords: batch.length, costUsd: price, state: 'pending' };
  ledger.calls.push(entry);
  ledger.spentUsd = round(ledger.spentUsd + price);
  saveLedger();
  const r = await safeGet(api, { method: 'POST', body: JSON.stringify([{ keywords: batch, location_code: location, language_code: language }]), reqHeaders: { authorization: auth, 'content-type': 'application/json' }, publicOnly: !argv.includes('--allow-private'), ua: 'seo-loop/0.2 (dataforseo)', timeoutMs: 120000, maxBytes: 20_000_000, maxHops: 0 });
  let j = null;
  try {
    j = JSON.parse(r.text);
  } catch {
    /* not JSON */
  }
  // Settle: the cost the API reports, else keep the estimate. Only a request our own guard stopped is known to be free.
  const notSent = r.status === 0 && ['BAD_URL', 'BAD_PROTOCOL', 'OFF_ORIGIN', 'PRIVATE_HOST', 'GATED'].includes(r.error);
  const cost = Number.isFinite(j?.cost) && j.cost >= 0 ? j.cost : notSent ? 0 : price;
  ledger.spentUsd = round(ledger.spentUsd - price + cost);
  Object.assign(entry, { costUsd: cost, state: 'settled', http: r.status, error: r.error || null });
  saveLedger();
  const task = j?.tasks?.[0];
  if (r.status !== 200 || j?.status_code !== 20000 || task?.status_code !== 20000) {
    errors.push(safe(`${r.status ? `HTTP ${r.status}` : r.error} ${j?.status_message || ''} ${task?.status_message || ''}`, 200));
    break;
  }
  for (const x of task.result || []) if (typeof x?.keyword === 'string' && Number.isFinite(x.search_volume)) rows.push({ keyword: safe(x.keyword, 120), volume: x.search_volume });
}
const status = errors.length ? (rows.length ? 'partial' : 'failed') : 'ok';
rmSync(lock, { force: true });
let out = join(cfg.dataDir, 'collected', 'volumes-dataforseo.json');
if (status === 'failed' && existsSync(out)) out = out.replace(/\.json$/, '-failed.json'); // never erase paid data with a failure
writeFileSync(out, JSON.stringify({ source: 'dataforseo', kind: 'volumes', method: 'api', collectedAt: new Date().toISOString(), location: String(location), language, status, error: errors.join('; '), rows }, null, 2) + '\n');
console.log(`${rows.length} volume(s), status ${status}${errors.length ? ` (${errors.join('; ')})` : ''}; spent so far ${usd(ledger.spentUsd)} -> ${out}`);
if (status !== 'ok') process.exitCode = 3;
