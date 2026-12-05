// Second review round: each test fails on the behaviour it replaces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, decode, wordHit, wordsOf, normFull } from '../skills/seo-loop/scripts/lib/html.mjs';
import { parseRobots } from '../skills/seo-loop/scripts/lib/robots.mjs';
import { isPrivateHost } from '../skills/seo-loop/scripts/lib/http.mjs';
import { jsonldChecks } from '../skills/seo-loop/scripts/lib/checks.mjs';
import { DEFAULT_RULES } from '../skills/seo-loop/scripts/lib/config.mjs';

const B = 'https://e.com';

test('robots: a non-ASCII rule matches its percent-encoded path; on a tie Allow wins; the more specific rule wins', () => {
  const r = parseRobots('User-agent: *\nDisallow: /café\nDisallow: /tie\nAllow: /tie\nDisallow: /dir/\nAllow: /dir/ok');
  assert.equal(r.isAllowed(new URL('https://e.com/café').pathname), false);
  assert.equal(r.isAllowed('/tie'), true, 'equal length: Allow beats Disallow');
  assert.equal(r.isAllowed('/dir/x'), false);
  assert.equal(r.isAllowed('/dir/ok'), true, 'longer Allow beats shorter Disallow');
});

test('keywords: whole words with a light stem, accents folded', () => {
  assert.equal(wordHit(wordsOf('paid search'), 'ai'), false, '"ai" is not inside "paid"');
  assert.equal(wordHit(wordsOf('casting agencies'), 'agency'), true, 'plural matches');
  assert.equal(wordHit(wordsOf('Café du coin'), 'cafe'), true, 'diacritics are folded');
  assert.equal(wordHit(wordsOf('cast'), 'casting'), false);
});

test('html: attribute names are not searched inside attribute values', () => {
  const a = analyse('<head><script src="/js/async/m.js"></script></head><body><img src="/img/alt/x.png"><img src=a.png alt></body>', B);
  assert.equal(a.imgNoAlt, 1, 'src="/img/alt/x.png" is not an alt attribute');
  assert.equal(a.blockingScripts, 1, 'src="/js/async/m.js" is not async');
});

test('html: entities are decoded; none and per-crawler headers', () => {
  assert.equal(decode('A &#8211; B &#x2019;s &eacute;t&eacute; &nbsp;x'), 'A – B ’s été  x'.replace('–', '–'));
  assert.ok(analyse('<meta name="robots" content="none">', B).robots.includes('none'));
  assert.ok(!analyse('<html></html>', B, B, { xRobots: 'bingbot: noindex' }).robots.includes('noindex'), 'a directive for another crawler is not a global noindex');
  assert.ok(analyse('<html></html>', B, B, { xRobots: 'googlebot: noindex' }).robots.includes('noindex'));
});

test('url compare: a relative canonical resolves against the page, the query string counts', () => {
  assert.equal(normFull('foo', 'https://e.com/blog/p/'), 'https://e.com/blog/p/foo');
  assert.notEqual(normFull('https://e.com/x?id=1', B), normFull('https://e.com/x?id=2', B));
});

test('json-ld: a forbidden type nested inside another node is found', () => {
  const a = analyse('<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"X"}}</script>', B);
  const p = { loc: B + '/p', _a: a };
  assert.ok(jsonldChecks([p], { ...DEFAULT_RULES, forbidTypes: ['Person'] }, B).some((i) => i.code === 'FORBIDDEN_JSONLD_TYPE'));
});

test('http: single-label names, internal suffixes and non-public IPv6 are private', () => {
  for (const h of ['intranet', 'metadata', 'db.corp', 'x.home.arpa', '[::7f00:1]', '[64:ff9b::7f00:1]', '[fec0::1]', '224.0.0.1', '198.18.0.1', '255.255.255.255']) assert.ok(isPrivateHost(h), h);
  for (const h of ['example.com', '[2606:4700::1111]', '8.8.8.8', 'sub.example.org']) assert.ok(!isPrivateHost(h), h);
});
