import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, int, dec } from '../skills/seo-loop/scripts/lib/csv.mjs';
import { analyse, shingles, jaccard, norm } from '../skills/seo-loop/scripts/lib/html.mjs';
import { parseRobots } from '../skills/seo-loop/scripts/lib/robots.mjs';
import { sameSite } from '../skills/seo-loop/scripts/lib/http.mjs';
import { robotsChecks, hreflangChecks, jsonldChecks, sitemapChecks } from '../skills/seo-loop/scripts/lib/checks.mjs';
import { DEFAULT_RULES } from '../skills/seo-loop/scripts/lib/config.mjs';

test('csv: quotes, BOM, semicolons, numbers', () => {
  const rows = parseCsv('\uFEFFTop queries,Clicks\n"web design, london",3\n');
  assert.deepEqual(rows[1], ['web design, london', '3']);
  assert.equal(int('1,234'), 1234);
  assert.equal(int('1 234'), 1234);
  assert.equal(dec('12,3'), 12.3);
  assert.equal(dec('2.5%'), 2.5);
});

const PAGE = `<!doctype html><html><head>
<title>Example title for a page</title>
<meta name="description" content="A description.">
<meta name="robots" content="index, follow">
<link rel="canonical" href="https://e.com/a">
<link rel="alternate" hreflang="en" href="https://e.com/a">
<link rel="alternate" hreflang="fr" href="https://e.com/fr/a">
<script src="/x.js"></script><script src="/y.js" defer></script><script src="/poly.js" noModule=""></script><script src="/z.js" async=""></script>
<script type="application/ld+json">{"@graph":[{"@type":["Organization","EmploymentAgency"],"@id":"https://e.com/#org","name":"E","sameAs":[]}]}</script>
<script type="application/ld+json">{ broken</script>
</head><body><header>menu words here</header><main><h1>Heading</h1><p>Real body text with several words.</p>
<img src="/i.png"><img src="/j.png" alt="" width="10" height="10"><a href="/b">b</a></main><footer>footer</footer></body></html>`;

test('html: tags, graph, scripts, images', () => {
  const a = analyse(PAGE, 'https://e.com');
  assert.equal(a.title, 'Example title for a page');
  assert.equal(a.canonical, 'https://e.com/a');
  assert.equal(a.h1s.length, 1);
  assert.equal(a.alternates.length, 2);
  assert.equal(a.ldBad, 1);
  assert.equal(a.ldNodes.length, 1);
  assert.equal(a.imgNoAlt, 1);
  assert.equal(a.imgNoDims, 1);
  assert.equal(a.blockingScripts, 1);
  assert.ok(!a.words.includes('menu'), 'menu text is outside <main>');
  assert.equal(norm('https://e.com/a/', 'https://e.com'), 'https://e.com/a');
});

test('similarity: clones score high, different texts low', () => {
  const w = (s) => s.split(' ');
  const a = shingles(w('we build websites for small companies across the region with hosting handled in one place for you'));
  const b = shingles(w('we build websites for small companies across the region with hosting handled in one place today'));
  const c = shingles(w('a completely different paragraph about gardening tools and how to sharpen blades before winter comes'));
  assert.ok(jaccard(a, b) > 0.5);
  assert.ok(jaccard(a, c) < 0.1);
});

test('robots: longest rule wins, groups do not inherit, search and training bots differ', () => {
  const txt = `User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n\nSitemap: https://e.com/sitemap.xml`;
  const r = parseRobots(txt);
  assert.equal(r.isAllowed('/private/x'), false);
  assert.equal(r.isAllowed('/private/ok'), true);
  assert.equal(r.forAgent('GPTBot').isAllowed('/'), false);
  assert.equal(r.forAgent('OAI-SearchBot').isAllowed('/private/x'), true, 'a named group ignores "*"');
  assert.deepEqual(r.sitemaps, ['https://e.com/sitemap.xml']);
  const codes = robotsChecks(txt, 'u').map((i) => i.code);
  assert.ok(codes.includes('ROBOTS_GROUP_NOT_SUPERSET'), 'OAI-SearchBot group drops the /private rule');
  assert.ok(codes.includes('AI_TRAINING_POLICY'));
  assert.ok(!codes.includes('AI_SEARCH_BLOCKED'));
  const blocked = robotsChecks('User-agent: PerplexityBot\nDisallow: /', 'u').map((i) => i.code);
  assert.ok(blocked.includes('AI_SEARCH_BLOCKED'));
});

test('sameSite: www is ignored, another host or port is off', () => {
  assert.ok(sameSite('https://www.e.com/x', 'https://e.com'));
  assert.ok(sameSite('http://e.com/x', 'https://e.com'));
  assert.ok(!sameSite('https://evil.com/x', 'https://e.com'));
  assert.ok(!sameSite('https://e.com:8080/x', 'https://e.com'));
  assert.ok(!sameSite('file:///etc/passwd', 'https://e.com'));
});

test('hreflang: reciprocity and self reference', () => {
  const mk = (loc, alts) => ({ loc, _a: { alternates: alts } });
  const en = mk('https://e.com/a', [{ lang: 'en', href: 'https://e.com/a' }, { lang: 'fr', href: 'https://e.com/fr/a' }]);
  const fr = mk('https://e.com/fr/a', [{ lang: 'fr', href: 'https://e.com/fr/a' }]); // does not link back to en
  const codes = hreflangChecks([en, fr], 'https://e.com').map((i) => i.code);
  assert.ok(codes.includes('HREFLANG_NOT_RECIPROCAL'));
  assert.ok(!codes.includes('HREFLANG_NO_SELF'));
  assert.ok(hreflangChecks([mk('https://e.com/z', [{ lang: 'english', href: 'https://e.com/z' }])], 'https://e.com').some((i) => i.code === 'HREFLANG_BAD_CODE'));
});

test('json-ld: competing nodes, empty sameAs, id conflict, forbidden and required types', () => {
  const org = { '@type': 'Organization', '@id': 'https://e.com/#o', name: 'E', sameAs: [] };
  const lb = { '@type': 'LocalBusiness', '@id': 'https://e.com/#lb', name: 'E' };
  const p1 = { loc: 'https://e.com/', _a: { ldNodes: [org, lb, { '@type': 'Person', name: 'X' }] } };
  const p2 = { loc: 'https://e.com/blog/x', _a: { ldNodes: [{ ...org, '@type': 'LocalBusiness' }] } }; // same @id, another kind of entity
  const rules = { ...DEFAULT_RULES, noCompetingOrgNodes: true, forbidTypes: ['Person'], requireTypes: [{ pathPrefix: '/blog', types: ['Article'] }] };
  const codes = jsonldChecks([p1, p2], rules, 'https://e.com').map((i) => i.code);
  for (const c of ['COMPETING_ORG_NODES', 'EMPTY_SAMEAS', 'FORBIDDEN_JSONLD_TYPE', 'MISSING_JSONLD_TYPE', 'JSONLD_ID_CONFLICT']) assert.ok(codes.includes(c), c);
});

test('sitemap: future lastmod is flagged', () => {
  const xml = '<urlset><url><loc>https://e.com/</loc><lastmod>2999-01-01</lastmod></url></urlset>';
  assert.ok(sitemapChecks(xml, 'u').some((i) => i.code === 'LASTMOD_FUTURE'));
});
