// Regex-based HTML reading: enough for SEO signals, no dependency. It never executes anything it reads.
// Known limits: regular expressions are not a full HTML parser (unusual markup can fool a check); the HTML is read as
// sent, without running JavaScript; canonical and noindex sent as HTTP headers are read, hreflang sent only in headers
// or in the sitemap is not.
import { sameSite } from './http.mjs';

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  hellip: '...', copy: '(c)', reg: '(r)', trade: '(tm)', eacute: 'e', egrave: 'e', ecirc: 'e', agrave: 'a', acirc: 'a', ccedil: 'c', ocirc: 'o', ucirc: 'u', icirc: 'i', euro: 'EUR',
};
// Latin-1 letters by entity name (&eacute; &uacute; &ntilde; &uuml; &szlig; ...), code points 192 to 255, built from numbers.
const LATIN1 = Object.fromEntries(
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
    .split(' ')
    .map((n, i) => [n, String.fromCodePoint(192 + i)]),
);
export const decode = (s) =>
  String(s)
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => (Number.parseInt(h, 16) <= 0x10ffff ? String.fromCodePoint(Number.parseInt(h, 16)) : ' '))
    .replace(/&#(\d{1,7});/g, (m, d) => (Number(d) <= 0x10ffff ? String.fromCodePoint(Number(d)) : ' '))
    .replace(/&([a-z]+);/gi, (m, n) => LATIN1[n] ?? NAMED[n.toLowerCase()] ?? m)
    .trim();

// A test override of an API address: only http://127.0.0.1:<port>, parsed as a URL, never a lookalike such as
// "http://127.0.0.1:x@other.host/" (a regular expression on the text let that through, and the key with it).
export const localTestUrl = (u) => {
  try {
    const x = new URL(String(u));
    return x.protocol === 'http:' && x.hostname === '127.0.0.1' && /^\d+$/.test(x.port) && !x.username && !x.password;
  } catch {
    return false;
  }
};
export const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Text that came from a page is untrusted: no control characters (ANSI escapes, bidi marks), bounded length.
const CTRL = new RegExp(`[${[[0, 0x1f], [0x7f, 0x9f], [0x200e, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069]].map(([a, b]) => String.fromCodePoint(a) + "-" + String.fromCodePoint(b)).join("")}]`, "g"); // built from numbers: this file holds no hidden character
export const safe = (s, max = 300) =>
  String(s)
    .replace(CTRL, " ")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

// A tag, even when a quoted attribute contains ">".
const TAG = (name) => new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'gi');
const tagsOf = (html, name) => html.match(TAG(name)) || [];

// Attributes are tokenised, never searched for as substrings: "alt" inside src="/img/alt/x.png" is not an alt attribute.
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
function attrs(tag) {
  const inner = tag.replace(/^<[^\s>/]+/, '').replace(/\/?>$/, '');
  const m = new Map();
  for (const x of inner.matchAll(ATTR_RE)) {
    const k = x[1].toLowerCase();
    if (!m.has(k)) m.set(k, x[2] ?? x[3] ?? x[4] ?? '');
  }
  return m;
}
export const attr = (tag, name) => {
  const v = attrs(tag).get(name);
  return v === undefined ? null : v;
};
// A boolean attribute (async, defer, nomodule, alt) written with or without a value.
export const has = (tag, name) => attrs(tag).has(name);

// Normalise a URL for comparison: lower-case host, no trailing slash except on the root. normFull keeps the query string.
export const norm = (u, base) => {
  try {
    const x = new URL(u, base);
    return x.origin + (x.pathname.length > 1 ? x.pathname.replace(/\/$/, '') : '');
  } catch {
    return String(u);
  }
};
export const normFull = (u, base) => {
  try {
    return norm(u, base) + new URL(u, base).search;
  } catch {
    return String(u);
  }
};

// Whole-word keyword matching with a light stem: "agency" matches "agency" and "agencies", "ai" never matches "paid".
export const wordHit = (haystackWords, w) => haystackWords.some((h) => h === w || (w.length >= 5 && h.startsWith(w.slice(0, 5))));
export const wordsOf = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const SEG = new Intl.Segmenter(undefined, { granularity: 'word' }); // counts words in Chinese, Japanese, Thai too
const hasToken = (value, token) => new RegExp(`(^|\\s)${token}(\\s|$)`, 'i').test(value || '');

// Every typed node of a JSON-LD value, nested ones included (a Person inside "author" counts).
function collectTypes(v, out) {
  if (Array.isArray(v)) v.forEach((x) => collectTypes(x, out));
  else if (v && typeof v === 'object') {
    for (const t of [].concat(v['@type'] || [])) out.add(String(t));
    Object.values(v).forEach((x) => collectTypes(x, out));
  }
}

export function analyse(html, base, pageUrl = base, headers = {}) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');
  const ldRaw = [...clean.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const head = (clean.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
  const noScript = clean.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ');

  const title = safe(decode((noScript.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ''])[1]));
  const metas = tagsOf(noScript, 'meta');
  const metaAll = (n) => metas.filter((t) => (attr(t, 'name') || '').toLowerCase() === n).map((t) => attr(t, 'content') || '');
  const description = safe(decode(metaAll('description')[0] || ''));
  // X-Robots-Tag: "bingbot: noindex" is addressed to one crawler; only unprefixed or googlebot directives count here.
  const xRobots = (headers.xRobots || '').split(',').map((t) => t.trim()).filter((t) => !/^[\w-]+\s*:/.test(t) || /^googlebot\s*:/i.test(t)).map((t) => t.replace(/^[\w-]+\s*:/, '')).join(',');
  const robots = [...metaAll('robots'), ...metaAll('googlebot'), xRobots].join(',').toLowerCase();
  const links = tagsOf(noScript, 'link');
  const headerCanonical = ((headers.link || '').match(/<([^>]+)>\s*;[^,]*rel\s*=\s*"?canonical"?/i) || [])[1] || null;
  const canonical = links.map((t) => (hasToken(attr(t, 'rel'), 'canonical') ? attr(t, 'href') : null)).find(Boolean) || headerCanonical;
  const alternates = links
    .filter((t) => hasToken(attr(t, 'rel'), 'alternate') && attr(t, 'hreflang'))
    .map((t) => ({ lang: safe(attr(t, 'hreflang'), 40), href: attr(t, 'href') || '' }));
  const h1s = [...noScript.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => safe(decode(m[1].replace(/<[^>]+>/g, ' '))));

  let ldBad = 0;
  const ldNodes = [];
  const ldTypesAll = new Set();
  for (const b of ldRaw) {
    try {
      const j = JSON.parse(b);
      collectTypes(j, ldTypesAll);
      const list = Array.isArray(j) ? j : Array.isArray(j['@graph']) ? j['@graph'] : [j];
      for (const n of list) if (n && typeof n === 'object') ldNodes.push(n);
    } catch {
      ldBad++;
    }
  }

  const imgs = tagsOf(noScript, 'img');
  const imgNoAlt = imgs.filter((t) => !has(t, 'alt')).length;
  const imgNoDims = imgs.filter((t) => attr(t, 'width') === null || attr(t, 'height') === null).length;
  const blockingScripts = tagsOf(head, 'script').filter((t) => attr(t, 'src') && !['async', 'defer', 'nomodule'].some((a) => has(t, a)) && !/module/i.test(attr(t, 'type') || '')).length;

  // Body text: <main> when present (menu and footer excluded), else the body minus header/footer/nav.
  const mainM = noScript.match(/<main\b[\s\S]*?<\/main>/i);
  const scope = mainM ? mainM[0] : (noScript.match(/<body[\s\S]*<\/body>/i) || [noScript])[0];
  const strip = mainM ? /<(svg|nav)\b[\s\S]*?<\/\1>/gi : /<(svg|nav|header|footer)\b[\s\S]*?<\/\1>/gi;
  const text = decode(scope.replace(strip, ' ').replace(/<[^>]+>/g, ' '));
  const words = [...SEG.segment(text)].filter((s) => s.isWordLike).map((s) => s.segment.toLowerCase());

  let internalLinks = 0;
  const hrefs = new Set(); // internal link targets, absolute, without the #fragment
  for (const t of tagsOf(noScript, 'a')) {
    const h = (attr(t, 'href') || '').trim();
    if (!h || /^(#|mailto:|tel:|javascript:|data:)/i.test(h)) continue;
    try {
      const abs = new URL(h, pageUrl);
      abs.hash = '';
      if (!base || sameSite(abs.href, base)) {
        internalLinks++;
        hrefs.add(abs.href);
      }
    } catch {
      /* unreadable href: not counted */
    }
  }
  const viewport = metaAll('viewport')[0] ?? null;
  // Images in document order, with what is needed to judge weight, format and lazy loading. An <img> inside a <picture>
  // that offers a webp or avif <source> is marked `picture`: the browser picks the modern file.
  const src = (t) => absolute(attr(t, 'src') || (attr(t, 'srcset') || '').trim().split(/\s+/)[0], pageUrl);
  const modern = (t) => /image\/(webp|avif)/i.test(attr(t, 'type') || '') || /\.(webp|avif)(\?|\s|$)/i.test(attr(t, 'srcset') || '');
  const inPicture = new Set();
  for (const m of noScript.matchAll(/<picture\b[\s\S]*?<\/picture>/gi)) if (tagsOf(m[0], 'source').some(modern)) tagsOf(m[0], 'img').forEach((t) => inPicture.add(src(t)));
  const images = imgs.map((t) => ({ src: src(t), loading: (attr(t, 'loading') || '').toLowerCase(), picture: inPicture.has(src(t)) || modern(t) }));
  // Mixed content: a sub-resource loaded over http:// on a page served over https:// (a plain link is not one).
  const insecure = [];
  if (/^https:/i.test(pageUrl)) {
    const markup = clean.replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2>)/gi, '$1$3'); // tags kept, script text dropped
    for (const [tag, at] of [['img', 'src'], ['img', 'srcset'], ['script', 'src'], ['iframe', 'src'], ['source', 'src'], ['source', 'srcset'], ['video', 'src'], ['audio', 'src'], ['embed', 'src'], ['object', 'data']])
      for (const t of tagsOf(markup, tag)) if (/(^|,\s*)http:\/\//i.test((attr(t, at) || '').trim())) insecure.push(safe(attr(t, at), 200));
    for (const t of links) if (/^http:\/\//i.test((attr(t, 'href') || '').trim()) && /stylesheet|preload|icon|modulepreload/i.test(attr(t, 'rel') || '')) insecure.push(safe(attr(t, 'href'), 200));
  }
  return { title, description, robots, canonical, alternates, h1s, ldCount: ldRaw.length, ldBad, ldNodes, ldTypesAll: [...ldTypesAll], imgNoAlt, imgNoDims, blockingScripts, words, internalLinks, hrefs: [...hrefs], viewport, images, insecure };
}

const absolute = (u, base) => {
  try {
    return u ? new URL(u.trim(), base).href : '';
  } catch {
    return '';
  }
};

export const shingles = (words, k = 5) => {
  const s = new Set();
  for (let i = 0; i + k <= words.length; i++) s.add(words.slice(i, i + k).join(' '));
  return s;
};

export const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};
