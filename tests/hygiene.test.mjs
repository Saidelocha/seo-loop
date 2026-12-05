// A public skill must not hide characters: bidirectional controls and zero-width characters in source or docs
// ("Trojan Source") are refused outright. This file builds the forbidden ranges from numbers, so that it contains none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
// zero-width and direction marks, embeddings and isolates, word joiner, BOM, soft hyphen
const RANGES = [[0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff], [0x00ad, 0x00ad]];
const HIDDEN = new RegExp(`[${RANGES.map(([a, b]) => String.fromCodePoint(a) + '-' + String.fromCodePoint(b)).join('')}]`, 'u');
const SKIP = new Set(['.git', 'node_modules']);

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (SKIP.has(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.mjs', '.js', '.json', '.md'].includes(extname(p))) out.push(p);
  }
  return out;
}

test('no hidden or bidirectional characters in any source, doc or data file', () => {
  const offenders = [];
  for (const f of walk(ROOT)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (HIDDEN.test(line)) offenders.push(`${f.replace(ROOT, '')}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test('the package has no dependency and no install script', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  for (const k of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts?.[k], undefined, k);
});

test('security: an API override is only http://127.0.0.1:<port>, never a lookalike that sends the key elsewhere', async () => {
  const { localTestUrl } = await import('../skills/seo-loop/scripts/lib/html.mjs');
  assert.equal(localTestUrl('http://127.0.0.1:8080/runPagespeed'), true);
  for (const bad of ['http://127.0.0.1:x@evil.example/', 'http://127.0.0.1@evil.example/', 'http://127.0.0.1.evil.example:80/', 'https://127.0.0.1:443/', 'http://127.0.0.1/', 'http://u:p@127.0.0.1:80/', 'not a url'])
    assert.equal(localTestUrl(bad), false, bad);
});
