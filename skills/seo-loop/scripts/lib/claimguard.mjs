// The claim guard shared by claims.mjs (lint of copy and outreach) and drafts.mjs (every sentence of a draft).
export const DEFAULTS = [
  { re: '(\\b(best|number one|world-class|leading|top-rated)\\b|(^|\\s)#1\\b)', flags: 'i', msg: 'superlative: needs a source' },
  { re: '\\bguarantee[sd]?\\b', flags: 'i', msg: 'guarantee: nobody can promise a ranking or a result' },
  { re: '\\b\\d[\\d,.]*\\+?\\s*(clients|customers|users|members|employees|projects|years)\\b', flags: 'i', msg: 'number of clients, projects or years: needs the owner\'s confirmed figure' },
  { re: '[$€£¥₹₩₫]\\s?\\d|\\d\\s?[$€£¥₹₩₫]|\\b\\d+\\s?(usd|eur|gbp)\\b', flags: 'i', msg: 'price: needs the owner\'s confirmed figure' },
];
export const guardOf = (list) => (list?.length ? list : DEFAULTS).map((g) => ({ ...g, rx: new RegExp(g.re, `${(g.flags || 'i').replace(/g/g, '')}g`) }));
export const scan = (text, guard) => guard.flatMap((g) => [...String(text).matchAll(g.rx)].map((m) => ({ match: m[0].trim(), msg: g.msg })));
