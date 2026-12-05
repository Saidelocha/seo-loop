#!/usr/bin/env node
// seo-loop / drafts: checks the drafts the run wrote (<dataDir>/drafts/*.json) and says which are ready, which wait for a fact
// only the owner has, and which are refused. A draft is only lines, each with its source and a quote found in that source.
//
//   node drafts.mjs check [DIR]     writes <dataDir>/drafts-latest.json; exit 1 if a draft is refused
//
// The facts a draft needs become text questions on the online page (decisions-open.json); the owner's typed answers come
// back through answers.mjs into facts.json and a draft may then quote them. Nothing is sent, pushed or published here.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, resolve, sep, relative, basename, extname } from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { guardOf } from './lib/claimguard.mjs';
import { checkDraft } from './lib/drafts.mjs';
import { factOffers } from './lib/answers.mjs';
import { safe } from './lib/html.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
if (argv[0] !== 'check') {
  console.error('usage: node drafts.mjs check [DIR]');
  process.exit(1);
}
const D = cfg.dataDir;
const dir = argv[1] && !argv[1].startsWith('--') ? argv[1] : join(D, 'drafts');
const root = realpathSync(cfg.configDir || process.cwd());
const json = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};
// A draft may quote a project file or a measurement, never a secret and never itself: nothing is read through a symlink
// out of its folder, from a dot-file or dot-folder, from the drafts folder, or from a file the run itself writes.
const OWN = /(-latest|decisions-open|answers-export|facts|tasks-latest)\.json$|^decisions\.json$/; // matched on the file name
const CONTENT = new Set(['.md', '.mdx', '.markdown', '.txt', '.html', '.htm', '.astro', '.csv', '.json']); // an allowlist: copy and measurements only
const SECRETISH = /secret|credential|token|passw|private|api[-_]?key|service[-_]?account|id_(rsa|ed25519|ecdsa)|\.(pem|key|p12|pfx)$/i;
const draftsDir = existsSync(dir) ? realpathSync(dir) : resolve(dir);
const text = (base, ref) => {
  let p;
  try {
    p = realpathSync(resolve(base, ref));
  } catch {
    return null;
  }
  const rel = relative(base, p);
  if (!rel || rel.startsWith('..') || resolve(base, rel) !== p) return null;
  if (rel.split(sep).some((seg) => seg.startsWith('.')) || OWN.test(basename(rel)) || !CONTENT.has(extname(rel).toLowerCase()) || SECRETISH.test(basename(rel)) || p === draftsDir || p.startsWith(draftsDir + sep)) return null;
  return statSync(p).isFile() && statSync(p).size <= 1_000_000 ? readFileSync(p, 'utf8') : null;
};
const facts = json(join(D, 'facts.json'));
const list = (Array.isArray(facts?.facts) ? facts.facts : []).filter((f) => f && typeof f.id === 'string' && typeof f.text === 'string');
const known = new Map(list.map((f) => [f.id, f.text]));
const entityText = cfg.entity && existsSync(cfg.entity) ? readFileSync(cfg.entity, 'utf8').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) : null;
const ctx = { read: (kind, ref) => (kind === 'fact' ? known.get(ref) ?? null : text(kind === 'data' ? (existsSync(resolve(D)) ? realpathSync(resolve(D)) : resolve(D)) : root, ref)), facts: new Map(list.map((f) => [f.id, typeof f.question === 'string' ? f.question : null])), guard: guardOf(cfg.claimGuard), entity: entityText };

const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
const results = files.map((f) => {
  const d = json(join(dir, f));
  const r = checkDraft(d, ctx);
  return d ? r : { ...r, id: f.replace(/\.json$/, ''), problems: ['unreadable JSON'] };
});
const at = new Date().toISOString();
writeFileSync(join(D, 'drafts-latest.json'), JSON.stringify({ version: 1, at, site: cfg.site || '', drafts: results }, null, 1) + '\n');
// The facts the drafts wait for join the questions the page may ask (health.mjs wrote the others).
const openFile = join(D, 'decisions-open.json');
const open = json(openFile);
if (open && Array.isArray(open.offers)) writeFileSync(openFile, JSON.stringify({ ...open, offers: [...open.offers.filter((o) => o.kind !== 'fact'), ...factOffers(results)] }, null, 1) + '\n');
for (const r of results) {
  console.log(`${r.status.toUpperCase()}: ${r.id} (${r.type}, ${r.lines} line(s))${r.needs.filter((n) => !n.answered).length ? `, waiting for ${r.needs.filter((n) => !n.answered).length} fact(s)` : ''}`);
  for (const p of r.problems) console.log(`  - ${safe(p, 240)}`);
}
console.log(`${results.length} draft(s): ${results.filter((r) => r.status === 'ready').length} ready, ${results.filter((r) => r.status === 'draft').length} waiting for your facts, ${results.filter((r) => r.status === 'refused').length} refused.`);
process.exit(results.some((r) => r.status === 'refused') ? 1 : 0);
