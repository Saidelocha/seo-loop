#!/usr/bin/env node
// seo-loop / indexnow: tells search engines that URLs changed (IndexNow protocol). DRY RUN unless you pass --yes.
//
//   node indexnow.mjs --key YOUR_KEY [--urls urls.txt | --from-audit] [--yes]
//
// Submitting URLs is public: the engines learn them from you. So the default prints exactly what would be sent and
// stops. Before sending, the script checks that your key file really is served at https://yoursite/<key>.txt.
// At most 100 URLs per run, only URLs on your own site.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safeGet, sameSite } from './lib/http.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const key = argOpt(argv, 'key', null);
if (!cfg.site || !key || !/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
  console.error('usage: indexnow.mjs --base https://example.com --key YOUR_KEY [--urls file | --from-audit] [--yes]');
  process.exit(1);
}
const urlsFile = argOpt(argv, 'urls', null);
let urls = [];
if (urlsFile) urls = readFileSync(urlsFile, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
else if (argv.includes('--from-audit')) {
  const f = join(cfg.dataDir, 'audit-latest.json');
  if (!existsSync(f)) {
    console.error(`No ${f}: run audit.mjs first`);
    process.exit(1);
  }
  urls = JSON.parse(readFileSync(f, 'utf8')).pages.filter((p) => p.status === 200).map((p) => p.loc);
} else {
  console.error('Give --urls file or --from-audit');
  process.exit(1);
}
const mine = [...new Set(urls)].filter((u) => sameSite(u, cfg.site));
const dropped = urls.length - mine.length;
const batch = mine.slice(0, 100);
const keyLocation = `${cfg.site}/${key}.txt`;
console.log(`Would send ${batch.length} URL(s) to https://api.indexnow.org/indexnow (host ${new URL(cfg.site).host}, key file ${keyLocation})`);
if (dropped > 0) console.log(`${dropped} URL(s) dropped (duplicates or not on your site)`);
batch.slice(0, 10).forEach((u) => console.log(`  ${u}`));
if (batch.length > 10) console.log(`  ... +${batch.length - 10}`);
if (!argv.includes('--yes')) {
  console.log('\nDry run. Nothing was sent. Re-run with --yes to submit.');
  process.exit(0);
}
const kf = await safeGet(keyLocation, { origin: cfg.site, ua: 'seo-loop/0.1' });
if (kf.status !== 200 || kf.text.trim() !== key) {
  console.error(`The key file is not served at ${keyLocation} (HTTP ${kf.status}). Not sending.`);
  process.exit(2);
}
const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: new URL(cfg.site).host, key, keyLocation, urlList: batch }),
});
console.log(`IndexNow answered HTTP ${res.status} (200 or 202 means accepted).`);
