#!/usr/bin/env node
// seo-loop / claims: a claim guard for copy and outreach drafts. It reads files; it changes nothing, sends nothing.
//
//   node claims.mjs lint <file-or-folder>... [--entity seo/entity.md]
//
// Two jobs:
//   1. Patterns that must not appear unless the owner supplied the fact: superlatives, guarantees, unsourced numbers,
//      prices. The list is the config key "claimGuard": [{ "re": "...", "flags": "i", "msg": "..." }]. The defaults
//      below are ENGLISH ONLY: for copy in another language, put that language's words in your claimGuard. In
//      JavaScript "\b" only understands ASCII letters: for words with accents use "(?<![\p{L}\p{N}])word(?![\p{L}\p{N}])"
//      with the flags "iu".
//   2. With --entity: every outreach draft must contain the first line of the canonical description verbatim, so a
//      directory profile never describes you differently from your own site.
// A draft must also carry the marker "NOT SENT" until the owner has sent it themselves.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { safe } from './lib/html.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const cfg = loadConfig(rest);
const DEFAULTS = [
  { re: '(\\b(best|number one|world-class|leading|top-rated)\\b|(^|\\s)#1\\b)', flags: 'i', msg: 'superlative: needs a source' },
  { re: '\\bguarantee[sd]?\\b', flags: 'i', msg: 'guarantee: nobody can promise a ranking or a result' },
  { re: '\\b\\d[\\d,.]*\\+?\\s*(clients|customers|users|members|employees|projects|years)\\b', flags: 'i', msg: 'number of clients, projects or years: needs the owner\'s confirmed figure' },
  { re: '[$€£¥₹₩₫]\\s?\\d|\\d\\s?[$€£¥₹₩₫]|\\b\\d+\\s?(usd|eur|gbp)\\b', flags: 'i', msg: 'price: needs the owner\'s confirmed figure' },
];
const guard = (cfg.claimGuard?.length ? cfg.claimGuard : DEFAULTS).map((g) => ({ ...g, rx: new RegExp(g.re, `${(g.flags || 'i').replace(/g/g, '')}g`) }));

const files = [];
const walk = (p) => {
  if (!existsSync(p)) return console.error(`not found: ${p}`);
  if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
  else if (['.md', '.txt', '.html', '.json'].includes(extname(p))) files.push(p);
};

if (cmd !== 'lint' || !rest.filter((x) => !x.startsWith('--')).length) {
  console.error('usage: claims.mjs lint <file-or-folder>... [--entity seo/entity.md]');
  process.exit(1);
}
const entityPath = argOpt(rest, 'entity', null);
const skip = new Set([entityPath].filter(Boolean));
const args = rest.filter((x, i) => !x.startsWith('--') && !rest[i - 1]?.startsWith('--'));
args.forEach(walk);

const entityLine = entityPath && existsSync(entityPath) ? readFileSync(entityPath, 'utf8').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) : null;
let findings = 0;
for (const f of files.filter((x) => !skip.has(x))) {
  let text = readFileSync(f, 'utf8');
  if (f.endsWith('.html')) text = text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
  text.split('\n').forEach((line, i) => {
    for (const g of guard) {
      for (const m of line.matchAll(g.rx)) {
        findings++;
        console.log(safe(`${f}:${i + 1}: "${m[0].trim()}": ${g.msg}`, 300));
      }
    }
  });
  if (entityLine && f.includes('outreach') && !text.replace(/\s+/g, ' ').includes(entityLine.replace(/\s+/g, ' '))) {
    findings++;
    console.log(`${f}: does not contain the canonical description (first line of ${entityPath}) verbatim`);
  }
  if (f.includes('outreach') && f.endsWith('.md') && !/\bNOT SENT\b/i.test(text)) {
    findings++;
    console.log(`${f}: missing the "NOT SENT" marker`);
  }
}
console.log(`\n${files.length} files read, ${findings} finding(s).`);
process.exit(findings ? 1 : 0);
