#!/usr/bin/env node
// seo-loop / answers: files the owner's answers from the online page into decisions.json.
//
//   node answers.mjs apply --from FILE [--now ISO]
//
// FILE is the answers read from the page's database (an array of { id, data: { id, answer, at } }, or of { id, answer, at }).
// Only questions listed in decisions-open.json (written by health.mjs) are accepted, with the answer "keep" or "go".
// A broken decisions.json is never overwritten. No network.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { applyAnswers } from './lib/answers.mjs';
import { safe } from './lib/html.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const die = (code, m) => {
  console.error(m);
  process.exit(code);
};
if (argv[0] !== 'apply') die(1, 'usage: node answers.mjs apply --from FILE');
const from = argOpt(argv, 'from', null);
if (!from) die(1, '--from is the file of answers read from the page');
const nowArg = argOpt(argv, 'now', null);
const now = nowArg === null ? Date.now() : Date.parse(nowArg);
if (!Number.isFinite(now)) die(1, '--now is an ISO date, for example 2026-12-05T12:00:00Z');
const D = cfg.dataDir;
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const openFile = join(D, 'decisions-open.json');
if (!existsSync(openFile)) die(2, `No ${openFile}: run health.mjs first (it lists what the page may ask).`);
let open, raw, reg;
try { open = json(openFile); } catch (e) { die(1, `decisions-open.json: ${safe(e.message, 120)}`); }
if (cfg.site && String(open.site).replace(/\/$/, '') !== cfg.site) die(1, 'decisions-open.json is for another site: nothing applied.');
try { raw = json(from); } catch (e) { die(1, `${from}: ${safe(e.message, 120)}`); }
const regFile = join(D, 'decisions.json');
if (existsSync(regFile)) {
  try { reg = json(regFile); } catch (e) { die(1, `decisions.json: ${safe(e.message, 120)}: left untouched, fix it first.`); }
  if (!reg || !Array.isArray(reg.decisions)) die(1, 'decisions.json is not a register ({ "decisions": [ ... ] }): left untouched.');
} else reg = { version: 1, decisions: [] };
const factsFile = join(D, 'facts.json');
let facts = { version: 1, facts: [] };
if (existsSync(factsFile)) {
  try { facts = json(factsFile); } catch (e) { die(1, `facts.json: ${safe(e.message, 120)}: left untouched, fix it first.`); }
  if (!facts || !Array.isArray(facts.facts)) die(1, 'facts.json is not { "facts": [ ... ] }: left untouched.');
}
const list = (Array.isArray(raw) ? raw : raw?.documents || raw?.docs || []).map((x) => (x && typeof x.data === 'object' && x.data ? x.data : x));
const r = applyAnswers(reg, Array.isArray(open.offers) ? open.offers : [], list, { now, facts });
if (r.applied.length) {
  writeFileSync(regFile, JSON.stringify(r.register, null, 1) + '\n');
  writeFileSync(factsFile, JSON.stringify(r.facts, null, 1) + '\n');
}
console.log(`${r.applied.length} applied, ${r.ignored.length} ignored.`);
for (const a of r.applied) console.log(`+ ${safe(a.id, 80)}: ${a.answer} (${a.date})`);
for (const i of r.ignored) console.log(`- ${i}`);
