// The dashboard: one static HTML page built from the saved report cards (health/*.json) and the fixes the AI prepared
// (fixes-latest.json, see LOOP.md). Pure function, no network, no script, no outside font or image: the page opens from
// the disk in any browser and shows nothing it did not read. Every value from a card or a site is escaped.
import { PILLARS, diff } from './health.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LABEL = { red: 'Red', amber: 'Amber', green: 'Green', grey: 'Not measured' };
const colourOf = (c) => (typeof c === 'string' && Object.hasOwn(LABEL, c) ? c : 'grey');
const day = (iso) => esc(String(iso || '').slice(0, 10));
// Site URLs shown as paths, also inside a pair ("a | b"); the home page stays "/".
const path = (u, site) => String(u || '').split(site).join('').replace(/^$|^(?= \|)/, '/').replace(/\| (?=\s|$)/g, '| /');

const bare = (u) => String(u || '').replace(/\/+$/, '');
// A fixes file counts only for this site, for this card (written after it, a few hours of slack) and with a known
// status. "ready" needs a branch and at least one item. Anything else is left out: the page says no fixes for this card.
export function fixesFor(fixes, card) {
  if (!fixes || typeof fixes !== 'object' || !card || bare(fixes.site) !== bare(card.site)) return null;
  if (!['ready', 'none', 'failed'].includes(fixes.status)) return null;
  if (!(Date.parse(fixes.at) >= Date.parse(card.at) - 6 * 3600000)) return null;
  const items = Array.isArray(fixes.items) ? fixes.items.filter((i) => i && typeof i === 'object') : [];
  if (fixes.status === 'ready' && (!items.length || !fixes.branch)) return null;
  return { status: fixes.status, at: fixes.at, branch: fixes.branch || '', error: fixes.error || '', items };
}
// The loop's own record of this run (LOOP.md): the steps that failed or were skipped, said out loud.
export function runFor(run, card) {
  if (!run || typeof run !== 'object' || !card || bare(run.site) !== bare(card.site) || !Array.isArray(run.steps)) return null;
  const bad = run.steps.filter((x) => x && typeof x === 'object' && x.ok !== true).map((x) => ({ step: String(x.step || '?'), status: x.ok === false ? 'failed' : 'skipped', error: String(x.error || '') }));
  return { at: run.at, bad };
}

export function render(cards, { fixes = null, run = null, max = 12 } = {}) {
  const list = (cards || []).filter((c) => c && c.pillars && c.site).sort((a, b) => (a.at < b.at ? -1 : 1));
  if (!list.length) return null;
  const cur = list.at(-1);
  const site = cur.site;
  const mine = list.filter((c) => c.site === site);
  const hist = mine.slice(-max);
  const prev = mine.length > 1 ? mine.at(-2) : null;
  const fx = fixesFor(fixes, cur);
  const rn = runFor(run, cur);
  const counts = { red: 0, amber: 0, green: 0, grey: 0 };
  for (const p of Object.values(cur.pillars)) counts[colourOf(p.colour)]++;

  const tiles = Object.entries(cur.pillars).map(([n, p]) => {
    const c = colourOf(p.colour);
    const notes = (p.notes || []).map((x) => `<li>${esc(x)}</li>`).join('');
    return `<article class="tile ${c}"><header><span class="num">${esc(n)}</span><h3>${esc(p.name || PILLARS[n] || n)}</h3></header>`
      + `<p class="state"><span class="dot ${c}"></span>${LABEL[c]}</p>`
      + `<p class="counts">${Number(p.errors) || 0} error(s), ${Number(p.warnings) || 0} warning(s)</p>${notes ? `<ul class="notes">${notes}</ul>` : ''}</article>`;
  }).join('\n');

  const histHead = hist.map((c) => `<th scope="col">${day(c.at)}</th>`).join('');
  const histRows = Object.keys(cur.pillars).map((n) => `<tr><th scope="row">${esc(n)}. ${esc(cur.pillars[n].name || PILLARS[n] || n)}</th>`
    + hist.map((c) => {
      const p = c.pillars[n];
      const col = colourOf(p?.colour);
      return `<td title="${esc(`${LABEL[col]}${p ? `: ${p.errors || 0} error(s), ${p.warnings || 0} warning(s)` : ''}`)}"><span class="dot ${col}"></span><span class="sr">${LABEL[col]}</span></td>`;
    }).join('') + '</tr>').join('\n');

  const tag = (cls, t) => `<span class="tag ${cls}">${esc(t)}</span>`;
  const actions = (cur.actions || []).slice(0, 12).map((a) => (a.who ? `<li><strong>${esc(a.code)}</strong> ${tag('who', a.who)} ${tag(`rel ${a.reliability === 'signal' ? 'signal' : 'doubt'}`, a.reliability)}<br>${esc(a.why)} <span class="muted">(${esc(a.reliabilityWhy)})</span>${a.urls?.[0] ? ` <code>${esc(path(a.urls[0], site))}</code>` : ''}</li>` : `<li><strong>${esc(a.code)}</strong> <span class="muted">(${esc(PILLARS[a.pillar] || a.pillar)}, ${esc(a.severity)}, ${Number(a.count) || 0} finding(s), impact ${esc(a.impact)} / effort ${esc(a.effort)})</span><br>${esc(a.msg)}${a.urls?.[0] ? ` <code>${esc(path(a.urls[0], site))}</code>` : ''}</li>`)).join('\n');
  const decided = (cur.decided || []).length
    ? `<details><summary>Decided (${cur.decided.length}): not actions unless the measurement changes</summary><ul>${cur.decided.map((d) => `<li><strong>${esc(d.code)}</strong> (${Number(d.count) || 0}): ${esc(d.answer)} <span class="muted">(${esc(d.source)}, ${esc(d.date)})</span></li>`).join('')}</ul></details>` : '';

  const change = prev ? diff(prev, cur).lines : ['First card: nothing to compare.'];
  const changeHtml = change.map((l) => `<li class="${l.startsWith('+') ? 'up' : l.startsWith('-') ? 'down' : ''}">${esc(l.replace(site, ''))}</li>`).join('\n');

  let fixHtml = '<p class="muted">No fixes for this card. The loop prepares them on a branch when a safe fix exists (LOOP.md).</p>';
  if (fx?.status === 'failed') fixHtml = `<p class="bad">The fix step failed: ${esc(fx.error || 'no reason given')}. Nothing was changed.</p>`;
  else if (fx?.status === 'none') fixHtml = `<p class="muted">Checked ${day(fx.at)}: no safe fix to prepare.</p>`;
  else if (fx?.status === 'ready')
    fixHtml = `<p><strong>${fx.items.length} fix(es) ready</strong> on branch <code>${esc(fx.branch)}</code> (${day(fx.at)}). Nothing is pushed: read the diff, then push or drop the branch.</p>`
      + `<ul>${fx.items.map((i) => `<li><strong>${esc(i.finding)}</strong> <code>${esc(path(i.url, site))}</code>: ${esc(i.change)}${i.file ? ` <span class="muted">(${esc(i.file)})</span>` : ''}</li>`).join('')}</ul>`;

  const council = cur.council?.status === 'run'
    ? `<p class="banner ok">Checked by the council on ${day(cur.council.at)}: ${esc(cur.council.detail)}.</p>`
    : `<p class="banner warn">Verdict withheld: council ${esc(cur.council?.status || 'not run')}${cur.council?.detail ? ` (${esc(cur.council.detail)})` : ''}. The colours are the scripts' reading, not a checked result.</p>`;
  const sources = Object.entries(cur.sources || {}).map(([n, s]) => `<li>${esc(n)}: ${s.ok ? `read, measured ${day(s.at) || 'date unknown'}` : `not used: ${esc(s.error)}`}</li>`).join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>SEO health: ${esc(site)}</title>
<style>
:root{--bg:#f7f7f5;--fg:#1b1b1b;--muted:#666;--card:#fff;--line:#ddd;--red:#c62828;--amber:#b26a00;--green:#2e7d32;--grey:#8a8a8a}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#eee;--muted:#aaa;--card:#1e1e1e;--line:#333;--red:#ef5350;--amber:#ffb74d;--green:#66bb6a;--grey:#9e9e9e}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:1100px;margin:0 auto;padding:24px 16px 48px}h1{margin:0 0 4px;font-size:24px}h2{margin:32px 0 12px;font-size:18px}
.muted{color:var(--muted)}.summary{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0}.summary span{display:inline-flex;align-items:center;gap:6px}
.banner{padding:10px 14px;border-radius:8px;border:1px solid var(--line);background:var(--card)}.banner.warn{border-left:4px solid var(--amber)}.banner.ok{border-left:4px solid var(--green)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.tile{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--grey);border-radius:8px;padding:12px}
.tile.red{border-top-color:var(--red)}.tile.amber{border-top-color:var(--amber)}.tile.green{border-top-color:var(--green)}
.tile header{display:flex;gap:8px;align-items:baseline}.tile h3{margin:0;font-size:15px}.num{color:var(--muted);font-variant-numeric:tabular-nums}
.state,.counts{margin:6px 0 0}.notes{margin:6px 0 0;padding-left:18px;font-size:13px;color:var(--muted)}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--grey);vertical-align:middle}
.dot.red{background:var(--red)}.dot.amber{background:var(--amber)}.dot.green{background:var(--green)}.dot.grey{background:transparent;border:2px solid var(--grey)}
.state .dot{margin-right:6px}.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap}
th[scope=row]{text-align:left;font-weight:500}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
ol,ul{padding-left:20px}li{margin:6px 0}code{font-size:13px;word-break:break-all}.tag{display:inline-block;padding:0 7px;border-radius:9px;border:1px solid var(--line);font-size:12px}.tag.signal{border-color:var(--green)}.tag.doubt{border-color:var(--amber);color:var(--amber)}summary{cursor:pointer}.up{color:var(--red)}.down{color:var(--green)}.bad{color:var(--red)}
</style></head><body><main>
<h1>SEO health: ${esc(site)}</h1>
<p class="muted">Last card ${day(cur.at)}, ${mine.length} card(s) in the history. Built by seo-loop from the files in this folder; nothing is sent anywhere.</p>
<div class="summary"><span><span class="dot red"></span>${counts.red} red</span><span><span class="dot amber"></span>${counts.amber} amber</span><span><span class="dot green"></span>${counts.green} green</span><span><span class="dot grey"></span>${counts.grey} not measured</span></div>
${council}
${rn?.bad.length ? `<p class="banner warn">This run (${day(rn.at)}): ${rn.bad.map((b) => `${esc(b.step)} ${b.status}${b.error ? ` (${esc(b.error)})` : ''}`).join('; ')}. The pillars these steps feed show older data or none.</p>` : ''}
<h2>Fixes ready</h2>
${fixHtml}
<h2>Actions</h2>
${actions ? `<ol>${actions}</ol>` : '<p class="muted">None above info.</p>'}
${decided}
<h2>The pillars</h2>
<div class="grid">
${tiles}
</div>
<h2>Since the last card${prev ? ` (${day(prev.at)})` : ''}</h2>
<ul>${changeHtml}</ul>
<h2>History</h2>
<div class="scroll"><table><thead><tr><th scope="col">Pillar</th>${histHead}</tr></thead><tbody>
${histRows}
</tbody></table></div>
<h2>Sources of the last card</h2>
<ul>${sources}</ul>
</main></body></html>
`;
}
