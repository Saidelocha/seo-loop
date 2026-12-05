// The dashboard: one static HTML page built from the saved report cards (health/*.json) and the fixes the AI prepared
// (fixes-latest.json, see LOOP.md). Pure function, no network, no script, no outside font or image: the page opens from
// the disk in any browser and shows nothing it did not read. Three blocks first (done by the run, to decide, to do by you), then the pillars with their legend and honest state. Every value from a card or a site is escaped.
import { PILLARS, diff } from './health.mjs';
import { t, DICT } from './i18n.mjs';
import { stateOf } from './pillars-state.mjs';
import { CSS } from './dashboard-css.mjs';
import { SCRIPT } from './page-script.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COLOURS = ['red', 'amber', 'green', 'grey'];
const colourOf = (c) => (typeof c === 'string' && COLOURS.includes(c) ? c : 'grey');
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

const STATES = ['healthy', 'thin', 'problem', 'unmeasured'];
const LIST = 6; // rows shown per block before "+N more"

// online: { offers } adds the answer buttons and the one script (the page is then published as a private artifact); without it the page has no script at all.
export function render(cards, { fixes = null, run = null, max = 12, lang = 'en', online = null, drafts = null, research = null } = {}) {
  const list = (cards || []).filter((c) => c && c.pillars && c.site).sort((a, b) => (a.at < b.at ? -1 : 1));
  if (!list.length) return null;
  const L = Object.hasOwn(DICT, lang) ? lang : 'en';
  const tr = t(L);
  const T = (k, p) => esc(tr(k, p));
  const cur = list.at(-1);
  const site = cur.site;
  const mine = list.filter((c) => c.site === site);
  const hist = mine.slice(-max);
  const prev = mine.length > 1 ? mine.at(-2) : null;
  const fx = fixesFor(fixes, cur);
  const rn = runFor(run, cur);
  const acts = (cur.actions || []).map((a) => ({ ...a, who: ['claude', 'decide', 'owner'].includes(a.who) ? a.who : 'owner' }));

  // One row per action: the sentence, then its code and how far to trust it (a click opens the reason and the page).
  const offers = new Map((online?.offers || []).map((o) => [o.id, o]));
  const ask = (a) => {
    const o = a.who === 'decide' ? offers.get(a.id) : null;
    if (!o) return '';
    const q = a.kind === 'question' ? 'answer.q' : 'answer';
    return `<p class="ans">${['keep', 'go'].map((x) => `<button type="button" data-doc="${esc(o.docId)}" data-id="${esc(o.id)}" data-answer="${x}" aria-pressed="false">${T(`${q}.${x}`)}</button>`).join('')}</p>`;
  };
  const factRows = [...offers.values()].filter((o) => o.kind === 'fact').map((o) => `<li class="act"><p class="why">${esc(o.title)}</p><textarea data-fact="${esc(o.docId)}" maxlength="500" rows="3" placeholder="${T('answer.fact.ph')}"></textarea><p class="ans"><button type="button" data-doc="${esc(o.docId)}" data-id="${esc(o.id)}" data-answer="text" aria-pressed="false">${T('answer.fact.save')}</button></p></li>`);
  const row = (a) => {
    const rel = ['signal', 'weak', 'unverified'].includes(a.reliability) ? a.reliability : null;
    const reason = rel ? tr(`rel.${a.reliabilityKey}`, a.reliabilityArgs || {}) : '';
    const detail = rel ? esc(reason === `rel.${a.reliabilityKey}` ? a.reliabilityWhy || '' : reason) : '';
    const tag = rel ? `<span class="tag ${rel === 'signal' ? '' : 'doubt'}">${T(`rel.${rel}`)}</span>` : '';
    const head = `<span class="code">${esc(a.code)}</span>${tag}`;
    return `<li class="act"><p class="why">${esc(a.why || a.msg)}</p>${a.urls?.[0] ? `<p class="where"><code>${esc(path(a.urls[0], site))}</code></p>` : ''}${detail ? `<details><summary class="meta">${head}</summary><p class="more">${detail}</p></details>` : `<div class="meta">${head}</div>`}${ask(a)}</li>`;
  };
  const rows = (arr) => {
    if (!arr.length) return `<p class="muted">${T('empty')}</p>`;
    const more = arr.slice(LIST);
    return `<ul class="list">${arr.slice(0, LIST).map(row).join('')}</ul>${more.length ? `<details class="dec"><summary>${T('more', { n: more.length })}</summary><ul class="list">${more.map(row).join('')}</ul></details>` : ''}`;
  };
  const block = (id, n, hint, inner) => `<section id="${id}" class="block"><header><span class="big${n > 0 && id !== 'done' ? ' on' : ''}">${n}</span><div><h2>${T(`${id === 'todo' ? 'todo' : id}.title`)}</h2><p class="hint">${T(hint)}</p></div></header>${inner}</section>`;

  let fixHtml = `<p class="muted">${T('fixes.none')}</p>`;
  if (fx?.status === 'failed') fixHtml = `<p class="bad">${T('fixes.failed', { error: fx.error || '?' })}</p>`;
  else if (fx?.status === 'none') fixHtml = `<p class="muted">${T('fixes.nosafe', { day: String(fx.at).slice(0, 10) })}</p>`;
  else if (fx?.status === 'ready')
    fixHtml = `<p><strong>${T('fixes.ready', { n: fx.items.length })}</strong> ${T('fixes.on')} <code>${esc(fx.branch)}</code> (${day(fx.at)}). ${T('fixes.after')}</p>`
      + `<ul class="plain">${fx.items.map((i) => `<li><strong>${esc(i.finding)}</strong> <code>${esc(path(i.url, site))}</code>: ${esc(i.change)}${i.file ? ` <span class="muted">(${esc(i.file)})</span>` : ''}</li>`).join('')}</ul>`;
  const queued = acts.filter((a) => a.who === 'claude');
  const goHtml = (cur.go || []).length ? `<p class="muted" style="margin-top:16px">${T('go.queued')}</p><ul class="plain">${cur.go.map((g) => `<li><strong>${esc(g.code)}</strong>: ${T('go.item', { day: esc(g.date) })}</li>`).join('')}</ul>` : '';
  const dr = Array.isArray(drafts?.drafts) ? drafts.drafts.filter((d) => d && typeof d === 'object') : [];
  const nOf = (st) => dr.filter((d) => d.status === st).length;
  const draftHtml = dr.length ? `<p class="muted" style="margin-top:16px">${T('drafts.title')} ${T('drafts.line', { ready: nOf('ready'), wait: nOf('draft'), bad: nOf('refused') })}</p><ul class="plain">${dr.slice(0, LIST).map((d) => `<li><strong>${esc(d.id)}</strong> (${esc(d.type)}): ${Object.hasOwn(DICT.en, `drafts.status.${d.status}`) ? T(`drafts.status.${d.status}`) : esc(d.status)}${d.status === 'refused' && d.problems?.[0] ? ` <span class="muted">(${esc(d.problems[0])})</span>` : ''}</li>`).join('')}</ul>` : '';
  const fiches = Array.isArray(research?.fiches) ? research.fiches.filter((f) => f && typeof f === 'object') : [];
  const researchHtml = fiches.length ? `<p class="muted" style="margin-top:16px">${T('research.title')} ${fiches.length}</p><ul class="plain">${fiches.slice(0, 3).map((f) => `<li><strong>${esc(f.query)}</strong> (${Object.hasOwn(DICT.en, `research.${f.kind}`) ? T(`research.${f.kind}`) : esc(f.kind)}): ${esc(f.why)}</li>`).join('')}</ul>` : '';
  const doneHtml = fixHtml + goHtml + draftHtml + researchHtml + (queued.length ? `<p class="muted" style="margin-top:16px">${T('fixes.queued')}</p>${rows(queued)}` : '');
  const decide = acts.filter((a) => a.who === 'decide');
  const todo = acts.filter((a) => a.who === 'owner');
  const decidedHtml = (cur.decided || []).length
    ? `<details class="dec"><summary>${T('decided', { n: cur.decided.length })}</summary><ul class="plain">${cur.decided.map((d) => `<li><strong>${esc(d.code)}</strong> (${Number(d.count) || 0}): ${esc(d.answer)} <span class="muted">(${esc(d.source)}, ${esc(d.date)})</span></li>`).join('')}</ul></details>` : '';

  // The pillars: name, honest state, what it measures. The colour of a problem stays (red error, amber warning).
  const fOf = (n) => (cur.findings || []).filter((f) => String(f.pillar) === String(n));
  const items = Object.entries(cur.pillars).map(([n, p]) => {
    const st = STATES.includes(p.state) ? p.state : stateOf(p, fOf(n));
    const col = colourOf(p.colour);
    const name = Object.hasOwn(DICT.en, `pillar.${n}.name`) ? tr(`pillar.${n}.name`) : p.name || PILLARS[n] || n;
    const notes = (p.notes || []).map((x) => `<li>${esc(x)}</li>`).join('');
    return { st, html: `<article class="pil"><header><span class="dot ${st} ${col}"></span><h3>${esc(name)}</h3></header><p class="st">${T(`state.${st}`)}</p>`
      + `${Object.hasOwn(DICT.en, `pillar.${n}.measures`) ? `<p class="measures">${T(`pillar.${n}.measures`)}</p>` : ''}`
      + `${st === 'problem' ? `<p class="ew">${T('errwarn', { e: Number(p.errors) || 0, w: Number(p.warnings) || 0 })}</p>` : ''}${notes ? `<details><summary>${T('notes')}</summary><ul>${notes}</ul></details>` : ''}</article>` };
  });
  const n = (s) => items.filter((x) => x.st === s).length;
  // Problems, thin and unmeasured pillars first; the healthy ones fold away (a clean view first).
  const ORDER = { problem: 0, thin: 1, unmeasured: 2, healthy: 3 };
  const first = items.filter((x) => x.st !== 'healthy').sort((a, b) => ORDER[a.st] - ORDER[b.st]);
  const healthy = items.filter((x) => x.st === 'healthy');
  const legend = `<details class="legend"><summary>${T('legend')}</summary><dl>${STATES.map((s) => `<dt><span class="dot ${s} ${s === 'problem' ? 'red' : ''}"></span>${T(`state.${s}`)}</dt><dd>${T(`state.${s}.d`)}</dd>`).join('')}</dl></details>`;

  const histHead = hist.map((c) => `<th scope="col">${day(c.at)}</th>`).join('');
  const histRows = Object.keys(cur.pillars).map((k) => `<tr><th scope="row">${esc(k)}. ${esc(Object.hasOwn(DICT.en, `pillar.${k}.name`) ? tr(`pillar.${k}.name`) : cur.pillars[k].name || k)}</th>`
    + hist.map((c) => {
      const p = c.pillars[k];
      const st = p ? (STATES.includes(p.state) ? p.state : stateOf(p, [])) : 'unmeasured';
      return `<td title="${esc(tr(`state.${st}`))}"><span class="dot ${st} ${colourOf(p?.colour)}"></span><span class="sr">${T(`state.${st}`)}</span></td>`;
    }).join('') + '</tr>').join('\n');
  const change = prev ? diff(prev, cur).lines : [tr('first')];
  const changeHtml = change.map((l) => `<li class="${l.startsWith('+') ? 'up' : l.startsWith('-') ? 'down' : ''}">${esc(l.replace(site, ''))}</li>`).join('\n');
  const council = cur.council?.status === 'run'
    ? `<p class="note ok">${T('checked', { day: String(cur.council.at).slice(0, 10), detail: cur.council.detail })}</p>`
    : `<p class="note warn">${T('withheld', { status: cur.council?.status || 'not run', detail: cur.council?.detail ? ` (${cur.council.detail})` : '' })}</p>`;
  const runNote = rn?.bad.length ? `<p class="note warn">${T('runbad', { day: String(rn.at).slice(0, 10), steps: rn.bad.map((b) => `${b.step} ${tr(`step.${b.status}`)}${b.error ? ` (${b.error})` : ''}`).join('; ') })}</p>` : '';
  const sources = Object.entries(cur.sources || {}).map(([k, s]) => `<li>${esc(k)}: ${s.ok ? T('src.read', { day: String(s.at || '').slice(0, 10) || tr('src.date') }) : T('src.not', { error: s.error })}</li>`).join('');
  const host = site.replace(/^https?:\/\//, '');

  return `<!DOCTYPE html>
<html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${T('title', { site })}</title>
<style>
${CSS}
</style></head><body><main>
<div class="top"><p class="over">SEO health</p><h1>${esc(host)}</h1>
<p class="sub">${T('sub', { day: String(cur.at).slice(0, 10), n: mine.length })}</p></div>
${council}${runNote}
<div class="blocks">
${block('done', fx?.status === 'ready' ? fx.items.length : 0, 'done.hint', doneHtml)}
${block('decide', decide.length + factRows.length, 'decide.hint', (online ? '<p id="answers-note" class="muted" role="status"></p>' : '') + rows(decide) + (factRows.length ? `<ul class="list">${factRows.join('')}</ul>` : ''))}
${block('todo', todo.length, 'todo.hint', rows(todo))}
</div>
${decidedHtml ? `<div class="sec">${decidedHtml}</div>` : ''}
<section id="pillars" class="sec"><h2>${T('pillars.title')}</h2>
<p class="counts">${T('pillars.counts', { p: n('problem'), t: n('thin'), h: n('healthy'), u: n('unmeasured') })}</p>
${legend}
<div class="grid">
${first.map((x) => x.html).join('\n')}
</div>${healthy.length ? `<details class="dec"><summary>${T('healthy.fold', { n: healthy.length })}</summary><div class="grid">${healthy.map((x) => x.html).join('\n')}</div></details>` : ''}</section>
<section class="sec"><h2>${T('since')}${prev ? ` (${day(prev.at)})` : ''}</h2><ul class="plain">${changeHtml}</ul></section>
<section class="sec"><h2>${T('history')}</h2>
<div class="scroll"><table><thead><tr><th scope="col">${T('page')}</th>${histHead}</tr></thead><tbody>
${histRows}
</tbody></table></div></section>
<details class="sec"><summary><h2 style="display:inline">${T('sources')}</h2></summary><ul class="plain">${sources}</ul></details>
</main>${online ? `\n<script type="application/json" id="offers">${JSON.stringify({ offers: online.offers || [], labels: { sent: tr('answer.sent', { answer: '{answer}' }), offline: tr('answer.offline'), failed: tr('answer.failed') } }).replace(/</g, '\\u003c')}</script>\n<script>${SCRIPT}</script>\n` : ''}</body></html>
`;
}
