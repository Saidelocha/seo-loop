<p align="center"><img src="assets/hero.svg" alt="seo-loop: a small SEO loop for one site. Your AI adapts it. You decide." width="100%"></p>

**seo-loop looks at your website the way a search engine does, tells you what is wrong, fixes the safe things, and puts
the decisions on one page for you.** Once a month, on its own. Plain Node, no dependency, no API key. Small enough to
read in one sitting, and written to be **adapted by your own AI** to your site and your rules.

## Start in 30 seconds

Open your AI coding agent in your project and say:

> Read `https://github.com/OWNER/seo-loop/blob/main/ADAPT.md` and adapt seo-loop to my site `https://your-site.com`.
> Tell me your plan before you write or run anything.

The agent asks about your site and what you must never claim, copies the skill, writes your config, runs a first audit
with you, then hands over. You end up with a loop that knows **your** rules, not a generic checklist.
Prefer a classic install? `/plugin marketplace add OWNER/seo-loop`, or copy `skills/seo-loop/` into `.claude/skills/`.

## The loop, on a ruler

<p align="center"><img src="assets/month.svg" alt="A month on the ruler: collect, measure, council, fix, alert, then you decide, then the next card" width="100%"></p>

| Step | What happens | Where it lives |
|---|---|---|
| **01 Check** | Crawls your sitemap: titles, canonicals, structured data, images, redirects, broken links, near-identical pages, AI crawlers in `robots.txt`, speed and Core Web Vitals, and whether a page is easy to trust and quote | `audit.mjs` `content.mjs` `psi.mjs` |
| **02 Fix** | Finds the cause (a template, not one page), makes the safe fixes on a separate branch, never pushes | the skill, `LOOP.md` |
| **03 Measure** | Reads your Search Console exports and a volume source in **your own logged-in browser**, read only, after asking. Ranks keyword opportunities by demand, gap and fit | `rank.mjs` `keywords.mjs` `COLLECT.md` |
| **04 Prepare** | Backlink targets and outreach as drafts marked `NOT SENT`. Every line of a draft quotes its source, or it is refused | `links.mjs` `drafts.mjs` |

## What you get: one page, three blocks

<p align="center"><img src="assets/real-page.png" alt="The real dashboard page, built by seo-loop on invented data: done by the run, to decide, to do by you, then the pillars" width="86%"></p>
<p align="center"><sub><b>FIG.02</b> &nbsp;The real page, produced by <code>dashboard.mjs</code> from the test fixtures (invented data, example.com).</sub></p>

- **Done by the run:** what it fixed alone, waiting on a branch for your review.
- **To decide:** the calls that are yours, with two buttons, `keep` or `go`. Answer on a private page; your answers are
  filed in `decisions.json`, and a finding stays closed until its numbers change.
- **To do by you:** what only you can do.
- **Pillars:** 12 areas plus your own checks, each with an honest state. No overall score to game.
- The card says **VERDICT WITHHELD** until three independent verifiers have checked the newest measurement.
  It never says "all green" on its own word.

Available in English and French (`lang` in the config).

## How it reads a measure

<p align="center"><img src="assets/scales.svg" alt="Three scales: the four pillar states, the judge answer from 0 to 1, and the search position ruler" width="100%"></p>

**Green never means perfect.** It means "nothing found in what was read". A pillar read only in part is half-filled, one not
read is hatched, and none of them is ever green by default. Every action says who acts, why (with the figure), and how
reliable it is: `signal`, `weak` (too few impressions) or `unverified`.

## What it will never do alone

<p align="center"><img src="assets/ledger.svg" alt="What runs alone, and what always waits for your signature" width="100%"></p>

- **Counts come from scripts, reading from a judge.** Anything countable is a script. Anything that needs reading goes to a
  calibrated judge with fixed questions.
- **Drafts cannot invent.** A sentence must quote a file, a figure or a fact you gave, word for word, or `drafts.mjs check`
  refuses it. A missing fact becomes a text box on your page.
- **Tested:** 192 tests with no network, plus a read-only run on a real site with 0 false alarm after two fixes.

Details and what you must still trust: [SECURITY.md](SECURITY.md).

## Honest about its size

| | seo-loop |
|---|---|
| Scope | One site, one loop. Narrow on purpose |
| Weight | About 4,200 lines of Node 20, no dependency |
| Cost | 0. A free PageSpeed key raises the quota. The one paid source is off until you set a spending cap |
| Competitor and backlink databases | None, by choice |
| Rendering | Reads HTML as sent; pages rendered only in the browser need a rendered export |

Other projects do far more (claude-seo, OpenSEO). seo-loop is for the person who wants a loop they can read, trust and bend.
Use them together if you like: they do not conflict. The full comparison, every command and every limit are in
**[REFERENCE.md](REFERENCE.md)**.

## Learn more

- [`ADAPT.md`](ADAPT.md): the step-by-step install and tailoring, written for your AI
- [`REFERENCE.md`](REFERENCE.md): every script, the comparison table, the limits
- [`skills/seo-loop/LOOP.md`](skills/seo-loop/LOOP.md): the monthly run, the private page, the drafts
- [`ROADMAP.md`](ROADMAP.md): where it is going
- [`examples/`](examples): configs and custom checks

No tool guarantees a ranking. This one makes the work measurable and repeatable.
