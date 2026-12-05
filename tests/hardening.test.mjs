// Each test pins a defect found by an independent review: it fails on the old behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, int, dec } from '../skills/seo-loop/scripts/lib/csv.mjs';
import { analyse, safe } from '../skills/seo-loop/scripts/lib/html.mjs';
import { parseRobots } from '../skills/seo-loop/scripts/lib/robots.mjs';
import { isPrivateHost } from '../skills/seo-loop/scripts/lib/http.mjs';
import { hreflangChecks, jsonldChecks } from '../skills/seo-loop/scripts/lib/checks.mjs';
import { DEFAULT_RULES } from '../skills/seo-loop/scripts/lib/config.mjs';

const B = 'https://e.com';

test('csv: semicolon exports and European or English number formats', () => {
  assert.deepEqual(parseCsv('Requetes;Clics\nweb design; london;3\n'.replace('design; london', '"design; london"'))[1], ['web design; london', '3']);
  assert.deepEqual(parseCsv('a;b\n1;2\n')[1], ['1', '2']);
  assert.equal(dec('1.234,5'), 1234.5);
  assert.equal(dec('1,234.5'), 1234.5);
  assert.equal(dec('12,3'), 12.3);
  assert.equal(int('1.234'), 1234);
  assert.equal(int('1 234'), 1234);
});

test('html: unquoted attributes, data- look-alikes, ">" inside a value', () => {
  const a = analyse('<head><link rel=canonical href=/x><meta name=description content=Hello><meta name="robots" content="index"><meta name="robots" content="noindex"></head><body><img data-alt="x" src=a.png><meta name="description" content="Foo -> bar"></body>', B);
  assert.equal(a.canonical, '/x');
  assert.equal(a.description, 'Hello');
  assert.equal(a.imgNoAlt, 1, 'data-alt is not alt');
  assert.ok(a.robots.includes('noindex'), 'a second robots meta is read');
  assert.equal(analyse('<meta name="description" content="Foo -> bar">', B).description, 'Foo -> bar');
});

test('html: h1 inside a script or a comment is not a heading', () => {
  const a = analyse('<body><script>var s = "<h1>x</h1>";</script><!-- <h1>y</h1> --><h1>Real</h1></body>', B);
  assert.deepEqual(a.h1s, ['Real']);
});

test('html: canonical and noindex sent as HTTP headers are read', () => {
  const a = analyse('<html><head></head><body></body></html>', B, B + '/p', { link: '<https://e.com/p>; rel="canonical"', xRobots: 'noindex' });
  assert.equal(a.canonical, 'https://e.com/p');
  assert.ok(a.robots.includes('noindex'));
});

test('html: Chinese text is counted in words, relative links count as internal', () => {
  const zh = analyse('<main><h1>标题</h1><p>' + '这是一个用于测试的中文句子。'.repeat(30) + '</p></main>', B);
  assert.ok(zh.words.length > 40, `got ${zh.words.length}`);
  const a = analyse('<a href="page">a</a><a href="./y">b</a><a href="../z">c</a><a href="mailto:x@y.z">m</a><a href="https://other.com/">o</a>', B, B + '/dir/p');
  assert.equal(a.internalLinks, 3);
});

test('html: text from a page is stripped of control characters and bounded', () => {
  assert.equal(safe('a\u001b[31mred\u202eevil'), 'a [31mred evil');
  assert.equal(safe('x'.repeat(500)).length, 300);
});

test('robots: query strings, merged groups, percent-escape case', () => {
  const r = parseRobots('User-agent: *\nDisallow: /*?s=\nDisallow: /%c3%a9\n\nUser-agent: seo-loop\nDisallow: /a\n\nUser-agent: seo-loop\nDisallow: /b\n');
  assert.equal(r.forAgent('somebot').isAllowed('/x?s=1'), false, 'the query string is matched');
  assert.equal(r.forAgent('somebot').isAllowed('/%C3%A9'), false, 'escapes compare case-insensitively');
  assert.equal(r.isAllowed('/a'), false);
  assert.equal(r.isAllowed('/b'), false, 'two groups naming the same agent are merged');
  assert.equal(r.isAllowed('/x?s=1'), true, 'a named group replaces "*"');
});

test('http: private and internal hosts are recognised, public ones are not', () => {
  for (const h of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.16.0.1', '172.31.255.1', '192.168.1.1', '0.0.0.0', 'localhost', 'a.localhost', 'db.internal', 'printer.local', '[::1]', 'fd00::1', 'fe80::1']) assert.ok(isPrivateHost(h), h);
  for (const h of ['example.com', '93.184.216.34', '172.32.0.1', '8.8.8.8', 'internal.example.com']) assert.ok(!isPrivateHost(h), h);
  assert.equal(new URL('http://2130706433/').hostname, '127.0.0.1', 'the URL parser normalises numeric hosts first');
});

test('hreflang: language tags are case-insensitive; json-ld: a translated name is not an @id conflict', () => {
  const p = { loc: B + '/', _a: { alternates: [{ lang: 'EN-us', href: B + '/' }] } };
  assert.ok(!hreflangChecks([p], B).some((i) => i.code === 'HREFLANG_BAD_CODE'));
  const mk = (loc, name) => ({ loc, _a: { ldNodes: [{ '@type': 'Organization', '@id': B + '/#org', name }] } });
  assert.ok(!jsonldChecks([mk(B + '/', 'Example'), mk(B + '/fr', 'Exemple')], DEFAULT_RULES, B).some((i) => i.code === 'JSONLD_ID_CONFLICT'));
});
