#!/usr/bin/env node
// seo-loop / tasks: writes <dataDir>/tasks-latest.json, one task per action the owner must do or decide, each with a due
// date. Only when the config has a "tasks" section (the project has a task manager); the package never calls one.
//
//   node tasks.mjs export [--now ISO]
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, argOpt } from './lib/config.mjs';
import { tasksOf } from './lib/tasks.mjs';

const argv = process.argv.slice(2);
const cfg = loadConfig(argv);
const die = (c, m) => {
  console.error(m);
  process.exit(c);
};
if (argv[0] !== 'export') die(1, 'usage: node tasks.mjs export');
if (!cfg.tasks || typeof cfg.tasks !== 'object') die(2, 'No "tasks" section in seo-loop.config.json: this project has no task manager set up. Nothing written.');
const nowArg = argOpt(argv, 'now', null);
const now = nowArg === null ? Date.now() : Date.parse(nowArg);
if (!Number.isFinite(now)) die(1, '--now is an ISO date');
const H = join(cfg.dataDir, 'health');
const last = existsSync(H) ? readdirSync(H).filter((f) => f.endsWith('.json')).sort().at(-1) : null;
if (!last) die(2, `No report card under ${H}: run health.mjs first.`);
const card = JSON.parse(readFileSync(join(H, last), 'utf8'));
const tasks = tasksOf(card.actions || [], { now, dueDays: cfg.tasks.dueDays });
writeFileSync(join(cfg.dataDir, 'tasks-latest.json'), JSON.stringify({ version: 1, at: new Date(now).toISOString(), site: card.site, tasks }, null, 1) + '\n');
console.log(`${tasks.length} task(s) written to ${join(cfg.dataDir, 'tasks-latest.json')}. File them in the task manager; nothing is sent from here.`);
