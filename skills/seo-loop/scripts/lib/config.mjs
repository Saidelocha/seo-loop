// Shared option and config loading. A flag beats the config file; the config file beats the profile; the profile
// beats the defaults. Profiles are small JSON files in skills/seo-loop/profiles/, meant to be copied and edited.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { LANGS } from './i18n.mjs';

export function argOpt(argv, key, fallback) {
  const i = argv.indexOf(`--${key}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

export const DEFAULT_RULES = {
  thin: 250,
  thinSkip: [], // paths not judged by word count: a form, a chat, a tool ("/contact" covers /contact and /contact/...)
  titleMin: 25,
  titleMax: 65,
  descMin: 70,
  descMax: 165,
  minInternalLinks: 3,
  maxHtmlBytes: 300000,
  compressMinBytes: 1024, // HTML at least this big should be sent compressed
  eagerImages: 1, // the first N images of a page are treated as above the fold (no rendering here). 2 was tried: on a
  // real site with a full-screen hero, image 2 sat 1,600 to 6,800 px below the fold every time (false alarms)
  maxImageBytes: 200000,
  maxImageChecks: 100, // HEAD requests for image weight, per run
  maxLinkChecks: 100, // requests for linked URLs that are not in the sitemap, per run
  noCompetingOrgNodes: false, // an Organization node AND a separate LocalBusiness node on one page
  forbidTypes: [], // JSON-LD types that must not appear (for example "Person")
  requireTypes: [], // [{ "pathPrefix": "/blog", "types": ["Article", "BlogPosting"] }]
};

const readJson = (path, what) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    console.error(`Cannot read ${what} ${path}: ${e.message}`);
    process.exit(1);
  }
};

export function loadConfig(argv) {
  const explicit = argOpt(argv, 'config', null);
  const path = explicit || (existsSync('seo-loop.config.json') ? 'seo-loop.config.json' : null);
  const file = path ? readJson(path, 'config') : {};
  const profileName = argOpt(argv, 'profile', file.profile || 'default');
  if (!/^[a-z0-9-]+$/.test(profileName)) {
    console.error('Profile names are lower-case letters, digits and dashes only');
    process.exit(1);
  }
  const profilePath = new URL(`../../profiles/${profileName}.json`, import.meta.url);
  const profile = existsSync(profilePath) ? readJson(profilePath, 'profile') : {};
  const dataDir = argOpt(argv, 'data', file.dataDir || 'seo');
  const siteRaw = argOpt(argv, 'base', file.site || '').replace(/\/$/, '');
  if (siteRaw) {
    let u;
    try {
      u = new URL(siteRaw);
    } catch {
      console.error(`"${siteRaw}" is not a valid URL`);
      process.exit(1);
    }
    if (!/^https?:$/.test(u.protocol)) {
      console.error('Only http(s) sites are supported');
      process.exit(1);
    }
  }
  const lang = argOpt(argv, 'lang', file.lang || 'en');
  if (!LANGS.includes(lang)) {
    console.error(`lang is one of: ${LANGS.join(', ')}`);
    process.exit(1);
  }
  const rules = { ...DEFAULT_RULES, ...(profile.rules || {}), ...(file.rules || {}) };
  const thinFlag = argOpt(argv, 'thin', null);
  if (thinFlag) rules.thin = Number(thinFlag);
  return {
    site: siteRaw,
    dataDir,
    profile: profileName,
    lang, // the language of the dashboard (en or fr)
    keywords: file.keywords || join(dataDir, 'keywords.json'),
    backlinks: file.backlinks || join(dataDir, 'backlinks.json'),
    entity: file.entity || join(dataDir, 'entity.md'),
    loop: file.loop || null, // LOOP.md: the run's own settings (loop.fixes.classes says which safe fixes it may make)
    configDir: path ? dirname(resolve(path)) : process.cwd(), // the project folder: drafts may quote files under it only
    tasks: file.tasks || null, // optional: the project has a task manager (tasks.mjs export)
    checks: file.checks || [], // paths of your own check modules (see ADAPT.md)
    claimGuard: file.claimGuard || profile.claimGuard || null,
    notify: file.notify || null, // the loop's alert: { "channel": "telegram", "chatId": "..." }; the token comes from the environment only (notify.mjs)
    dataforseo: file.dataforseo || null, // optional paid volumes: off unless enabled with a spending cap (dataforseo.mjs)
    maxPages: Number(argOpt(argv, 'max-pages', file.maxPages ?? 200)),
    delayMs: Number(argOpt(argv, 'delay', file.delayMs ?? 150)),
    rules,
  };
}
