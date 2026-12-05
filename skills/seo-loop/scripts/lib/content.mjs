// Pillars 10 (content quality) and 11 (AI search): what a script can count about a page. Pure functions, no network.
// Every check returns { severity, code, url, msg }. The questions that need reading are built in lib/judge.mjs.
//
// Counted here (objective): a byline (JSON-LD author, resolved through @id, meta author, rel or itemprop author), dates
// (present, ISO 8601, real days, not in the future, in order, shown on the page), outside sources linked from the body,
// figures in the body, the first paragraph after the h1, the Article headline against the h1, the author visible on the
// page, the organisation named the same way on every page and in the JSON-LD.
// An article is a page whose top-level JSON-LD node (or a WebPage's mainEntity) is an Article type, a page with
// og:type "article", or a page under rules.articlePaths. Byline, date and source checks run on articles only.
// Limits: regular expressions, not a full parser. "Visible" means in the HTML outside script, style, noscript, template
// and elements with the hidden attribute or an inline display:none (stylesheets are not read; an unclosed element inside
// a hidden one can hide more than it should). Figures are a heuristic count. Long pages are read in linear time.
import { analyse, decode, fold, safe, attr, has } from './html.mjs';
import { sameSite } from './http.mjs';
export { ACCEPT, REFUSE, verdictOf, judgeItems, entityItems } from './judge.mjs';

const I = (severity, code, url, msg, extra = {}) => ({ severity, code, url, msg, ...extra });
const ARTICLE = /^(Article|BlogPosting|NewsArticle|TechArticle|ScholarlyArticle|Report|LiveBlogPosting|AnalysisNewsArticle|OpinionNewsArticle|ReviewNewsArticle)$/;
const ORG = /(Organization|Business|Corporation|Store|Agency)$/;
const TAG = (name) => new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'gi');
const textOf = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const squash = (s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const typesOf = (n) => [].concat(n?.['@type'] || []).map(String);
const isType = (n, re, extra = []) => n && typeof n === 'object' && typesOf(n).some((t) => re.test(t) || extra.includes(t));
const SEG = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordCount = (s) => [...SEG.segment(s)].filter((x) => x.isWordLike).length; // Chinese and Japanese too
// ISO 8601 as Google's Article docs ask: a date, optionally T and a time with an optional zone. The day must exist
// (Date.parse rolls 2026-02-31 over to March: the round trip catches it).
const ISO = /^(\d{4})-(\d{2})-(\d{2})(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)?)?$/;
const dayOf = (s) => {
  const m = String(s || '').trim().match(ISO);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
// The days a date may be shown as: its own day, and its UTC day when it carries a time ("23:30-05:00" is the next day).
const daysOf = (s) => [dayOf(s), /T/.test(String(s)) && dayOf(s) ? new Date(Date.parse(s)).toISOString().slice(0, 10) : null].filter(Boolean);

function walk(v, fn, depth = 0) {
  if (depth > 50) return;
  if (Array.isArray(v)) v.forEach((x) => walk(x, fn, depth + 1));
  else if (v && typeof v === 'object') {
    fn(v);
    Object.values(v).forEach((x) => walk(x, fn, depth + 1));
  }
}

// Visible text: hidden parts removed. A candidate is re-read as a tag: class="hidden sm:block" is not the hidden
// attribute; a false candidate is neutralised and the text is read again, so a hidden child inside it is still found.
export function visibleText(html) {
  let h = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|head)\b[\s\S]*?<\/\1>/gi, ' ');
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    h = h.replace(/<(\w+)\b[^>]*?(hidden|display\s*:\s*none)[^>]*>[\s\S]*?<\/\1>/gi, (m, name) => {
      const open = m.match(/^<[^>]*>/)[0];
      changed = true;
      return has(open, 'hidden') || /display\s*:\s*none/i.test(attr(open, 'style') || '') ? ' ' : `<${name}>${m.slice(open.length)}`;
    });
    if (!changed) break;
  }
  return decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
// Figures that read like claims: a percentage, or a number of 10 or more. Not counted: years, dates, times, prices,
// phone numbers, version numbers, names like COVID-19 or ISO 9001, legal references (Decree 219, 219/2025/ND-CP),
// days in written dates (7 August, December 31). Numbers grouped by thousands count once.
export function countFigures(text) {
  const t = String(text)
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b\d{1,2}:\d{2}\b/g, ' ')
    .replace(/\bv?\d+\.\d+\.\d+\b|\b[A-Za-z]+-\d+\b|\b[A-Z]{2,}\s\d+\b/g, ' ')
    .replace(/\b\d+(\/[\w-]+)+/g, ' ') // reference numbers: 219/2025/ND-CP
    .replace(/\b(decree|law|article|circular|section|chapter|clause|resolution|directive|regulation|rule|no\.|n°)\s+\d+/gi, ' ')
    .replace(new RegExp(`\\b\\d{1,2}(st|nd|rd|th)?\\s+(${MONTHS})\\b|\\b(${MONTHS})\\s+\\d{1,2}(st|nd|rd|th)?\\b`, 'gi'), ' ') // 7 August, December 31
    .replace(/[$€£¥]\s?\d[\d.,]*|\b\d[\d.,]*\s?(usd|eur|gbp|vnd|dollars?|euros?)\b/gi, ' ')
    .replace(/\+?\(?\d[\d ().-]{5,}\d/g, (m) => {
      const groups = m.trim().split(/[ .]/);
      const thousands = !/[+()-]/.test(m) && groups[0].length <= 3 && groups.slice(1).every((g) => g.length === 3);
      return thousands ? ` ${groups.join('')} ` : ' '; // a phone number is not a figure
    });
  return (t.match(/\d[\d.,]*\s?%?/g) || []).map((x) => x.trim().replace(/[.,]+$/, '')).filter((x) => /%/.test(x) || (!/^(19|20)\d\d$/.test(x) && Number(x.replace(/[^\d]/g, '')) >= 10)).length;
}

const SHARE = /(\/share|sharer|intent\/tweet|shareArticle|pin\/create|submit\?url|\/send\?text)/i;
const BLOCK_OPEN = ['<p', '<li', '<blockquote', '<td', '<div', '<figcaption', '<dd', '<caption'];
const BLOCK_END = /<\/(p|li|blockquote|td|div|figcaption|dd|caption)>|<(p|li|div|td)\b/i;

export function pageFacts(html, url, base, rules = {}) {
  const a = analyse(html, base, url);
  const clean = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const mainM = clean.match(/<main\b[\s\S]*?<\/main>/i) || clean.match(/<article\b[\s\S]*?<\/article>/i);
  const main = mainM ? mainM[0] : (clean.match(/<body[\s\S]*<\/body>/i) || [clean])[0].replace(/<(nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ');
  const baseHost = new URL(base).hostname.replace(/^www\./, '');

  // JSON-LD: references ({"@id": ...}) are resolved against the named nodes of the page.
  const byId = new Map();
  walk(a.ldNodes, (n) => typeof n['@id'] === 'string' && Object.keys(n).length > 1 && byId.set(n['@id'].trim(), n));
  const deref = (n) => (n && typeof n === 'object' && !Array.isArray(n) && typeof n['@id'] === 'string' && Object.keys(n).length === 1 ? byId.get(n['@id'].trim()) || n : n);
  const top = a.ldNodes.map(deref);
  const articles = [...top.filter((n) => isType(n, ARTICLE)), ...top.map((n) => deref(n.mainEntity)).filter((n) => isType(n, ARTICLE))];
  const orgNodes = [...top, ...articles.flatMap((n) => [].concat(n.publisher || []).map(deref))].filter((n) => isType(n, ORG, rules.entityTypes || []) && typeof n.name === 'string');
  const orgs = [...new Set(orgNodes)].map((n) => ({ id: typeof n['@id'] === 'string' ? safe(n['@id'], 200) : '', name: safe(n.name, 120), url: typeof n.url === 'string' ? safe(n.url, 200).replace(/\/$/, '').toLowerCase() : '', telephone: String(n.telephone || '').replace(/[^\d+]/g, '').slice(0, 30), sameAs: safe([].concat(n.sameAs || []).map(String).sort().join(' '), 500) }));
  const metas = html.match(TAG('meta')) || [];
  const meta = (key, val) => metas.filter((t) => (attr(t, key) || '').toLowerCase() === val).map((t) => attr(t, 'content') || '');
  const path = new URL(url).pathname;
  const isArticle = articles.length > 0 || meta('property', 'og:type').some((x) => x.toLowerCase() === 'article') || (rules.articlePaths || []).some((p) => path.startsWith(p));
  const names = (v) => [].concat(v || []).map(deref).map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? x.name : '')).filter((x) => typeof x === 'string' && x.trim()).map((x) => safe(x, 120));
  const ldAuthors = [...new Set(articles.flatMap((n) => names(n.author)))];
  const metaAuthors = meta('name', 'author').map((x) => safe(decode(x), 120)).filter(Boolean);
  const vis = ` ${squash(visibleText(html))} `;
  const alts = ` ${squash((clean.match(TAG('img')) || []).map((t) => attr(t, 'alt') || '').join(' '))} `;
  const timeDays = (clean.match(TAG('time')) || []).map((t) => dayOf(attr(t, 'datetime'))).filter(Boolean);
  const h1M = main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);

  // The lead: the first non-empty paragraph after the h1, found by index (no regex that can go quadratic).
  const lower = main.toLowerCase();
  let lead = '';
  for (let i = h1M ? lower.indexOf('</h1>') : 0, k = 0; k < 10; k++) {
    i = lower.indexOf('<p', i);
    if (i < 0) break;
    if (!/[\s>]/.test(lower[i + 2] || '')) {
      i += 2;
      continue;
    }
    const close = lower.indexOf('</p>', i);
    const next = lower.indexOf('<p', i + 2);
    const end = Math.min(...[close, next, i + 3000].filter((x) => x > i));
    const t = textOf(main.slice(i, end).replace(/^<p\b[^>]*>/i, ''));
    i = end;
    if (t) {
      lead = safe(t, 1500);
      break;
    }
  }

  // Outside sources: links in the body to another site (not a subdomain of yours, not a share button). The claim is
  // the block that holds the link, read in a bounded window around it.
  const citations = [];
  for (const m of main.matchAll(TAG('a'))) {
    if (citations.length >= 200) break;
    let abs;
    try {
      abs = new URL(decode(attr(m[0], 'href') || ''), url);
    } catch {
      continue;
    }
    const host = abs.hostname.toLowerCase().replace(/^www\./, '');
    if (!/^https?:$/.test(abs.protocol) || sameSite(abs.href, base) || host === baseHost || host.endsWith(`.${baseHost}`) || SHARE.test(abs.href)) continue;
    const from = Math.max(0, m.index - 1500);
    const back = lower.slice(from, m.index);
    const start = from + Math.max(0, ...BLOCK_OPEN.map((b) => back.lastIndexOf(b)));
    const ahead = main.slice(m.index + m[0].length, m.index + m[0].length + 1500);
    const stop = ahead.search(BLOCK_END);
    citations.push({ href: safe(abs.href, 300), claim: safe(textOf(main.slice(start, m.index + m[0].length + (stop < 0 ? ahead.length : stop))), 400) });
  }
  return {
    url, isArticle, title: a.title, h1: h1M ? safe(textOf(h1M[1]), 200) : a.h1s[0] || '', hasH1: Boolean(h1M) || a.h1s.length > 0,
    headlines: articles.map((n) => n.headline).filter((x) => typeof x === 'string').map((x) => safe(x, 200)),
    authors: [...new Set([...ldAuthors, ...metaAuthors])], ldAuthors,
    markedAuthor: /\brel\s*=\s*["']?[^"'>]*\bauthor\b/i.test(clean) || /\bitemprop\s*=\s*["']?author\b/i.test(clean),
    authorsHidden: ldAuthors.filter((n) => !vis.includes(` ${squash(n)} `)),
    published: articles.map((n) => n.datePublished).concat(meta('property', 'article:published_time')).filter(Boolean).map((x) => safe(x, 60)),
    modified: articles.map((n) => n.dateModified).concat(meta('property', 'article:modified_time')).filter(Boolean).map((x) => safe(x, 60)),
    timeDays, lead, leadWords: wordCount(lead), figures: countFigures(textOf(main)), namedSources: /\b(sources?|according to|references?)\s*:/i.test(textOf(main)), citations, orgs, visible: vis, alts,
  };
}

// Per-page checks.
export function contentChecks(f, rules = {}, now = Date.now()) {
  const out = [];
  const u = f.url;
  if (f.isArticle) {
    if (!f.authors.length && !f.markedAuthor) out.push(I('warn', 'BYLINE_MISSING', u, 'article with no author: no JSON-LD author, no meta author, no rel or itemprop author'));
    for (const n of f.authorsHidden) out.push(I('error', 'AUTHOR_NOT_VISIBLE', u, `JSON-LD author "${n}" does not appear in the page text (Google: do not mark up content that is not visible)`));
    for (const n of f.ldAuthors) if (/[,|]|\s[-:]\s|\b(ceo|founder|editor|manager|director|phd)\b|\bdr\.(\s|$)/i.test(n.replace(/,\s*(jr|sr|ii|iii|iv)\.?$/i, ''))) out.push(I('warn', 'AUTHOR_NAME_EXTRA', u, `author.name "${n}" carries more than a name (Google: only the name; job title in jobTitle)`));
    const all = [...f.published, ...f.modified];
    if (!all.length && !f.timeDays.length) out.push(I('warn', 'DATE_MISSING', u, 'article with no datePublished, dateModified, article:published_time or <time datetime>'));
    for (const d of all) {
      if (!dayOf(d)) out.push(I('error', 'DATE_INVALID', u, `date "${d}" is not an ISO 8601 date with a real day`));
      else if (Date.parse(d) > now + 864e5) out.push(I('error', 'DATE_FUTURE', u, `date ${d} is in the future`));
    }
    const pub = f.published.filter(dayOf).sort((x, y) => Date.parse(x) - Date.parse(y))[0];
    const mod = f.modified.filter(dayOf).sort((x, y) => Date.parse(x) - Date.parse(y)).at(-1);
    if (pub && mod && Date.parse(mod) < Date.parse(pub)) out.push(I('error', 'DATE_ORDER', u, `dateModified ${mod} is before datePublished ${pub}`));
    const shown = (d) => d && daysOf(d).some((x) => f.timeDays.includes(x));
    if (pub && f.timeDays.length && !shown(pub) && !shown(mod)) out.push(I('warn', 'DATE_MISMATCH', u, `datePublished ${pub} is not a date shown on the page (${f.timeDays.join(', ')})`));
    // The headline names the article: it may match the h1 or the page <title> (often "headline · site name").
    const near = (a, b) => a && b && (a.includes(b) || b.includes(a));
    for (const h of f.headlines) {
      const a = squash(h);
      const b = squash(f.h1);
      if (b && a && !near(a, b) && !near(a, squash(f.title))) out.push(I('warn', 'HEADLINE_MISMATCH', u, `JSON-LD headline "${h}" differs from the h1 "${f.h1}"`));
    }
    if (f.figures >= (rules.minFiguresForSources ?? 3) && !f.citations.length) out.push(I('warn', 'SOURCES_NONE', u, `${f.figures} figures in the body and no link to an outside source${f.namedSources ? ' (sources are named in the text but not linked: a reader or an answer engine cannot follow them)' : ''}`));
  }
  if (f.hasH1 && !f.lead) out.push(I('warn', 'LEAD_MISSING', u, 'no paragraph after the h1: nothing answers first'));
  else if (f.leadWords > (rules.leadMaxWords ?? 80)) out.push(I('info', 'LEAD_LONG', u, `first paragraph is ${f.leadWords} words (heuristic, not a Google rule: a short direct answer first is easier to quote)`));
  return out;
}

// Site-level: the organisation is named the same way everywhere, in the markup and on the pages.
export function entityChecks(facts, rules = {}) {
  const out = [];
  const nodes = facts.flatMap((f) => f.orgs.map((o) => ({ ...o, page: f.url })));
  if (!nodes.length) return [I('info', 'ENTITY_NONE', facts[0]?.url || '', 'no Organization or LocalBusiness node with a name on any page read')];
  const pagesOf = (list) => [...new Set(list.map((n) => n.page))].join(' | ');
  const groups = new Map();
  for (const n of nodes) {
    const k = n.id ? n.id.toLowerCase() : '(no @id)';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n);
  }
  for (const [k, list] of groups) {
    const names = [...new Set(list.map((n) => n.name.trim()))];
    if (names.length > 1) {
      // The finding points at the pages that carry a minority name: the majority spelling is taken as the house style.
      const freq = names.map((x) => [x, new Set(list.filter((n) => n.name.trim() === x).map((n) => n.page)).size]).sort((a, b) => b[1] - a[1]);
      const odd = freq[0][1] > freq[1][1] ? names.filter((x) => x !== freq[0][0]) : names;
      const caseOnly = new Set(names.map(squash)).size === 1;
      out.push(I(k === '(no @id)' || caseOnly ? 'warn' : 'error', 'ENTITY_NAME_VARIANTS', pagesOf(list.filter((n) => odd.includes(n.name.trim()))), `${k}: ${freq.map(([x, c]) => `"${x}" (${c} page${c > 1 ? 's' : ''})`).join(' vs ')}${caseOnly ? ' (letter case or punctuation only)' : ''}`, { names }));
    }
    if (k === '(no @id)') continue;
    for (const field of ['url', 'telephone', 'sameAs']) {
      const vals = [...new Set(list.map((n) => n[field]).filter(Boolean))];
      if (vals.length > 1) out.push(I('warn', 'ENTITY_FIELD_VARIANTS', pagesOf(list), `${k}: ${field} differs (${vals.map((v) => safe(v, 80)).join(' vs ')})`));
    }
  }
  const names = [...new Set(nodes.map((n) => n.name.trim()))];
  const pagesWith = (n) => pagesOf(nodes.filter((x) => x.name.trim() === n));
  if (rules.entityName) for (const n of names) if (squash(n) !== squash(rules.entityName)) out.push(I('error', 'ENTITY_NAME_NOT_CANONICAL', pagesWith(n), `"${n}" is not the canonical name "${safe(rules.entityName, 120)}"`));
  for (const n of names) if (!facts.some((f) => f.visible.includes(` ${squash(n)} `) || (f.alts || '').includes(` ${squash(n)} `))) out.push(I('warn', 'ENTITY_NAME_NOT_VISIBLE', pagesWith(n), `"${n}" appears in JSON-LD but in the visible text (or a logo alt) of no page read`));
  return out;
}
