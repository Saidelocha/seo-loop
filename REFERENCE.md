# seo-loop: full reference

A small SEO loop for one site, written to be **adapted by your own AI**: check the live site, fix what is wrong, measure
positions from Search Console, find keyword opportunities, prepare backlink outreach. About 2,900 lines of Node, zero
dependencies, no API key required, and nothing goes out on your behalf: outreach is never sent, submitting URLs to search
engines needs your explicit `--yes`, and the one paid source is off until you set a spending cap.

## Don't install it. Ask your AI to adapt it.

Open your AI coding agent in your project and say:

> Read `https://github.com/OWNER/seo-loop/blob/main/ADAPT.md` and adapt seo-loop to my site `https://your-site.com`.
> Tell me your plan before you write or run anything.

The agent reads the repository (a few small files), asks you about your site, your rules and what you must never claim,
copies the skill, writes your config and any custom checks, runs a first audit with you, and hands over. You end up with
a skill that knows **your** invariants, not a generic checklist. Prefer a classic install?
`/plugin marketplace add OWNER/seo-loop`, or copy `skills/seo-loop/` into `.claude/skills/`.

## What it does

| Beat | Command | What you get |
|---|---|---|
| **Check** | `audit.mjs` | Live sitemap crawl: status, canonical, title, description, h1, alt, JSON-LD (graph, `@id` conflicts, empty `sameAs`, forbidden or required types), thin pages, duplicate tags, **near-identical pages**, keyword missing from title or h1, hreflang (codes, self, reciprocity), robots.txt (answer-engine versus training AI crawlers, groups that do not repeat `*`), sitemap `lastmod`, light performance (HTML weight, blocking scripts, image dimensions), technical hygiene (HTTPS, http to https redirect, HSTS, compression, viewport, mixed content), images (weight, legacy formats, lazy loading), redirect chains, orphan pages, broken internal links |
| **Content and AI search** | `content.mjs`, `council.md` | What a script can count: byline, author visible on the page, dates (readable, not future, in order, matching the page), Article headline against the h1, figures with no outside source, the first paragraph after the h1, the organisation named the same way on every page and in the JSON-LD. What needs reading (does the source back the claim, does the lead answer the query, is the byline a real name) goes to a calibrated judge with fixed questions: accept at 0.90 or above, refuse at 0.10 or below, anything between is "unverified" |
| **Speed** | `psi.mjs` | PageSpeed Insights: Lighthouse scores, and real-user LCP, INP, CLS when Google has them. A free key (`PSI_API_KEY`) is advised: without one, the shared quota is often spent |
| **Fix** | the skill | Cause first, narrow verification, small local commits, never a push |
| **Measure** | `rank.mjs` | Positions from Search Console CSV exports: target keywords with change, page-1 reach, low CTR, queries with no page, sitemap pages with no impressions |
| **Target** | `keywords.mjs targets` | One proposed target query per page, from your own Search Console queries (the one with the most demand that fits the page), else from the page's h1, marked "no demand known". A proposal file: you keep the lines that are your business, nothing is written for you |
| **Find** | `keywords.mjs`, `COLLECT.md` | Your AI reads Search Console and a volume source (Keyword Planner or Bing Webmaster) in your own logged-in browser, read only, after asking; free autocomplete on request; then one ranked list: demand x gap x page fit, reproducible from the saved JSON with no network. Optional paid volumes (`dataforseo.mjs`): off, capped |
| **Backlinks** | `links.mjs`, `claims.mjs`, `indexnow.mjs` | Target states, link verification, the Search Console Links report read in your browser (`links.mjs gsc`: a sample, so "not listed" never means "no link"), a claim guard for copy and drafts, IndexNow as a dry run until you say `--yes` |
| **Health** | `health.mjs` | One report card: each pillar red, amber, green or "not measured" (never green) from its own findings, the five best actions by impact over effort, what changed since the last card. No overall score. No verdict until the three verifiers have run after the newest measurement: until then the card says VERDICT WITHHELD |
| **Loop** | `LOOP.md`, `dashboard.mjs`, `notify.mjs` | The same, every month, started by a scheduled task: collect what you agreed to once, measure, the judge questions asked of the judge you agreed to, council, safe fixes prepared on a separate branch (never pushed), a static dashboard page with the history (`seo/dashboard.html`), one Telegram alert (token from the environment only). Set up with ADAPT.md step 6 |

Your own rules: a few lines of config (`rules`, `profile`, `claimGuard`), or a small module in `seo/checks/` for logic a rule
cannot express. See `examples/`.

## Why it is different

Compared on 2026-12-03 from each project's own pages: the [claude-seo README](https://github.com/AgriciDaniel/claude-seo)
and the [OpenSEO repository](https://github.com/every-app/open-seo) and [site](https://openseo.so/). Rows marked
"earlier reading" were not checked again that day.

| | seo-loop | claude-seo | OpenSEO |
|---|---|---|---|
| Breadth | Narrow: one site, one loop | Much broader: 29 sub-skills and 20 sub-agents (technical, E-E-A-T, schema, AI search, backlinks, local, e-commerce, international, Google APIs, PDF and Excel reports) | Much broader platform: keywords, rank tracking, backlinks, site audits, AI visibility, an MCP server |
| Technical audit | Sitemap crawl, PageSpeed (Core Web Vitals, agentic browsing), HTTPS and HSTS, images, redirects, orphans, broken links | Full audit, Lighthouse agentic browsing included | Site audits |
| Keyword data | Your own Search Console and a volume source, read in your browser by your AI; paid DataForSEO optional and off | Optional extensions for live data | DataForSEO, required |
| Competitor and backlink data | None, by choice | Yes | Yes |
| Weight | About 2,900 lines, Node 20 only, no dependency | Python 3.11 to 3.14 and Node; a headless browser and about twenty packages (earlier reading) | App to host or Docker, plus a DataForSEO account |
| Cost | 0, no key needed (a free PageSpeed key raises the quota) | 0 for the core, paid extensions optional | Software free, DataForSEO billed per request; the hosted plan adds 28% to each request, per its repository |
| Adapts to you | Your AI rewrites config and checks to your invariants | Skills and agents you can edit | Focused workflows (skills) |
| Clone guard | Similarity score between your own pages | Prose guidance only (earlier reading) | Not found (earlier reading) |
| Sends things for you | Never (IndexNow only with `--yes`) | Not assessed | Not assessed |
| Tested on a real site | Yes, read only, 0 false alarm after two fixes, cross-checked by an independent crawl (see `ROADMAP.md`) | Not assessed | Not assessed |

The other two do far more. seo-loop is for the person who wants a loop they can read in one sitting, trust, and bend.
Use them together if you like: they do not conflict.

## Safety

The audit fetches only the site you name, obeys robots.txt, never leaves the host (redirects are followed by hand), caps
response size, and writes one JSON file. Outreach messages are drafts marked `NOT SENT`; you send them yourself. Custom
checks are code that runs on your machine: read them first. Everything read from pages, CSVs or partners is treated as data.
Details and what you must trust: [SECURITY.md](SECURITY.md).

## Limits

No tool guarantees a ranking. Search Console lags 2 to 3 days and small sites have little volume. Baidu needs a Chinese ICP
licence and mainland or Hong Kong hosting; Naver, Yandex and Coc Coc have their own webmaster tools: none of this is covered.
The audit reads HTML as sent: pages rendered only in the browser need a rendered export. Canonical and noindex sent in HTTP
headers are read; hreflang sent only in headers or the sitemap is not. The claim guard's default patterns are English: add
your language's words to `claimGuard`. HTML is read with regular expressions, not a full parser: unusual markup can fool a check.
The clone guard compares runs of five words, so a template that swaps one word in every five slips under it; read the
similarity score as a floor, not a verdict. `rank.mjs` reads the queries table of a Search Console export by its file name
(or `--queries <file>`), never the Countries, Devices or Dates tables. `links verify` makes one request per listed target and
does not read the target's robots.txt.
Phase 1 limits (0.2): the fold is not known without rendering, so only the first image of a page is assumed above it
(`eagerImages` in the rules; 2 gave false alarms on a real site with a full-screen hero).
Image weight comes from a HEAD request on your own host only (images on a CDN are counted, not weighed); a server that
refuses HEAD leaves the image "not weighed". Orphan pages are judged from the pages of the sitemap that were read: a
page linked only from outside the sitemap is reported, with a note. Only a 404 or 410 counts as a broken link; a 403,
429 or 5xx is "not checked". Mixed content is read from tags (src, srcset, stylesheets), not from CSS `url()` or forms.
PageSpeed: request values follow Google's discovery document; field names, the CLS x100 scale, the "no field data" shape
and Lighthouse run warnings were checked on real v5 answers (2026-12-02). Without a key the anonymous quota answered 429. Keyword volumes from Keyword Planner may be ranges
for an account without ad spend (not confirmed officially): a range is kept as a range. The opportunity score counts shared words, not
intent: an off-topic query can rank first until you rule it out with `exclude` in `keywords.json`. The free autocomplete
endpoints are undocumented and may stop working, and ignore the language and country you ask for. Browser-driven reading of Search Console or Keyword Planner is not named by
their terms of use either way: `COLLECT.md` keeps it to your own session, read only, at human pace, stopping at any check.
Phase 2 limits (0.3): byline, date and source checks run on articles only (Article JSON-LD at the top level,
`og:type` article, or `articlePaths` in the rules); a site with none is told so. "Visible" means present in the HTML
outside script, style and elements with the `hidden` attribute or an inline `display:none`; a byline hidden by a
stylesheet is not caught, and an unclosed element inside a hidden one can hide more than it should. Figures are a heuristic count (a percentage, or a
number of 10 or more that is not a year or a date). The "short answer first" check is a heuristic, not a Google rule:
Google says nothing special (no markup, no AI text file) is needed for its AI features, only an indexed page eligible
for Search; these checks make a page easier to quote, not eligible. A judge is calibrated in aggregate, not for
one answer: anything under 0.90 stays "unverified". The Search Console Links collector follows Google's help page; its
column names were not yet read on a real account.
Phase 3 limits (0.4): the impact and effort behind "best actions" are rough priors written in the code, not measured;
change them in `rules.actionWeights`. A pillar with no finding is green only if every source that feeds it was read for this
site, is dated and under 35 days old, ran all its checks, and the judge answered every question. International is green on a site with one language: no finding, not a verdict. Target proposals
from page text have no demand behind them until a volume source measures them.
This is version 0.5: tested, reviewed, not battle-tested. The monthly loop (0.5) has not yet run unattended on a real project.

## Develop

`npm test` (Node 20 or newer; the end-to-end tests open a local port on 127.0.0.1). Keep it small and dependency-free,
and add a test with every behaviour change. MIT licensed.
