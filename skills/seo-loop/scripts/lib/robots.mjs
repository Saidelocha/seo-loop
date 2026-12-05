// Minimal robots.txt reader. Longest matching rule wins, Allow beats Disallow on a tie (RFC 9309). Wildcards (* and $)
// are supported, percent-escapes compare case-insensitively, groups naming the same agent are merged. A named group
// replaces "*" entirely (no inheritance). Paths are matched WITH their query string: pass pathname + search.

// Rules and paths are compared percent-encoded (RFC 9309): "/café" and "/caf%C3%A9" are the same path.
const pct = (s) => s.replace(/[^\x00-\x7f]/g, (c) => encodeURIComponent(c)).replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
const toRegex = (rule) => new RegExp('^' + pct(rule).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));

function allowFn(rules) {
  return (path) => {
    const p = pct(path);
    let best = null;
    for (const r of rules) {
      if (!r.re.test(p)) continue;
      if (!best || r.len > best.len || (r.len === best.len && r.allow)) best = r;
    }
    return best ? best.allow : true;
  };
}

export function parseRobots(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (cur && (key === 'allow' || key === 'disallow') && val !== '') cur.rules.push({ allow: key === 'allow', raw: val, len: val.length, re: toRegex(val) });
  }
  const rulesWhere = (test) => groups.filter((g) => g.agents.some(test)).flatMap((g) => g.rules);
  const hasGroup = (test) => groups.some((g) => g.agents.some(test));
  const starRules = rulesWhere((a) => a === '*');
  const forAgent = (name) => {
    const n = name.toLowerCase();
    return { isAllowed: allowFn(hasGroup((a) => a === n) ? rulesWhere((a) => a === n) : starRules) };
  };
  const own = (a) => a.includes('seo-loop');
  return {
    groups,
    sitemaps: [...String(text).matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]),
    forAgent,
    // What seo-loop itself must obey: its own group when present, else "*".
    isAllowed: allowFn(hasGroup(own) ? rulesWhere(own) : starRules),
  };
}
