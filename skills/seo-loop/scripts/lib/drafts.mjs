// Drafts the run writes (brief 0.6, phase 4): a text change, an article, a backlink message. A draft is a JSON file in which
// EVERY sentence names its source and quotes it. checkDraft refuses what it cannot trace: it never judges whether a text is
// good, only whether each sentence comes from somewhere the owner or the site gave. Pure function: the caller reads files.
import { scan } from './claimguard.mjs';
import { safe } from './html.mjs';

export const TYPES = ['text', 'article', 'backlink'];
export const KINDS = ['file', 'data', 'fact']; // a project file, a measurement in the data folder, an answer the owner typed on the page
const ID = /^[a-z0-9][a-z0-9-]*$/;
const FIELDS = ['title', 'description', 'lead', 'body'];
const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

const words = (s) => new Set(norm(s).match(/[\p{L}\p{N}]+/gu) || []);
const figures = (s) => new Set(norm(s).match(/\d+(?:[.,]\d+)*/g) || []);
// ctx: { read(kind, ref) -> text | null, facts: Map of need id -> the question it answered, guard, entity (first line of seo/entity.md) }
export function checkDraft(d, { read, facts = new Map(), guard = [], entity = null }) {
  const problems = [];
  const bad = (m) => problems.push(safe(m, 240));
  const id = typeof d?.id === 'string' ? d.id : '?';
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { id, type: '?', status: 'refused', problems: ['not a draft object'], needs: [], lines: 0 };
  if (!ID.test(id)) bad('id: lowercase letters, digits and hyphens');
  if (!TYPES.includes(d.type)) bad(`type is one of ${TYPES.join(', ')}`);
  if (typeof d.target !== 'string' || !d.target || d.target.length > 300) bad('target: the page, query or listing this draft is for');
  if (d.type === 'text' && (!FIELDS.includes(d.field) || typeof d.before !== 'string')) bad(`text draft needs "field" (${FIELDS.join(', ')}) and "before" (the current text)`);
  if (d.type === 'article' && (typeof d.query !== 'string' || !Number.isFinite(d.impressions) || !Array.isArray(d.plan) || !d.plan.length)) bad('article draft needs "query", measured "impressions" and a "plan" (list of headings)');
  if (d.type === 'backlink') {
    if (d.notSent !== true) bad('backlink draft must say "notSent": true (the owner sends it, never the run)');
    if (!/^https:\/\/[^\s@]+$/.test(String(d.listing?.url || '')) || d.listing?.verified !== true) bad('backlink draft needs a verified listing with a public https url (no e-mail address)');
    if (JSON.stringify(d).includes('@')) bad('no e-mail address in a draft: store a public contact page');
    if (entity && !d.lines?.some((l) => norm(l?.text).includes(norm(entity)))) bad('no line carries the canonical description (first line of entity.md) verbatim');
  }
  const needs = [];
  for (const n of Array.isArray(d.needs) ? d.needs : []) {
    if (!n || !ID.test(String(n.id)) || typeof n.question !== 'string' || !n.question.trim()) bad('a need is { id, question }');
    else needs.push({ id: n.id, question: safe(n.question, 300), answered: facts.has(n.id) && (facts.get(n.id) === null || norm(facts.get(n.id)) === norm(n.question)) });
  }
  const lines = Array.isArray(d.lines) ? d.lines : [];
  if (!lines.length) bad('no lines: a draft is lines, each with its source');
  lines.forEach((l, i) => {
    const at = `line ${i + 1}`;
    const text = typeof l?.text === 'string' ? l.text.trim() : '';
    const s = l?.source;
    if (!text || text.length > 600) return bad(`${at}: text of 1 to 600 characters`);
    if (!s || !KINDS.includes(s.kind) || typeof s.ref !== 'string' || typeof s.quote !== 'string' || norm(s.quote).length < 3) return bad(`${at}: no source (kind ${KINDS.join('/')}, ref, quote)`);
    if (s.kind === 'fact' && !needs.some((n) => n.id === s.ref && n.answered)) return bad(`${at}: the fact "${safe(s.ref, 60)}" is not an answered need of this draft`);
    const src = read(s.kind, s.ref);
    if (src === null || src === undefined) return bad(`${at}: source ${s.kind} "${safe(s.ref, 80)}" not found`);
    if (!norm(src).includes(norm(s.quote))) return bad(`${at}: the quote is not in ${s.kind} "${safe(s.ref, 80)}"`);
    // The sentence may only use the quote's own words and figures: a quote is a proof, not a pass.
    const qw = words(s.quote);
    const strange = [...words(text)].filter((w) => w.length > 2 && !qw.has(w));
    if (strange.length) bad(`${at}: words not in the quoted source: ${safe(strange.slice(0, 5).join(', '), 80)}`);
    const qf = figures(s.quote);
    for (const n of figures(text)) if (!qf.has(n)) bad(`${at}: the figure "${n}" is not in the quoted source`);
    for (const c of scan(text, guard)) bad(`${at}: "${c.match}": ${c.msg}`);
  });
  const status = problems.length ? 'refused' : needs.some((n) => !n.answered) ? 'draft' : 'ready';
  return { id, type: d.type, target: safe(d.target, 200), status, problems, needs, lines: lines.length };
}
