// Phase 3 of brief 0.6: the owner answers a decision on the page (keep / go); the next run files the answer in decisions.json.
// Everything read back from the page is data: an answer counts only for an offered id, with one of two words and a real date.
import { createHash } from 'node:crypto';
import { safe } from './html.mjs';
import { measureOf, keyOf } from './actions.mjs';

export const OPTIONS = ['keep', 'go'];
export const FACT_MAX = 500;
export const docIdOf = (id) => `d${createHash('sha256').update(String(id)).digest('hex').slice(0, 10)}`;
const ids = (f) => [keyOf(f), f.judgeId, f.code].filter(Boolean);

// One offer per action the owner must decide. measure = fingerprint of what is on offer (findings carry their message
// here; the saved card does not), so the answer comes back into question only if the measurement changes.
export function offersOf(actions, findings = []) {
  return actions.filter((a) => a.who === 'decide').map((a) => {
    const scope = a.kind === 'finding' ? findings.filter((f) => (f.severity === 'error' || f.severity === 'warn') && ids(f).includes(a.id)) : [];
    return { id: a.id, docId: docIdOf(a.id), kind: a.kind, code: a.code, title: safe(a.why || a.msg || a.code, 300), ...(scope.length ? { measure: measureOf(scope) } : a.qm ? { measure: a.qm } : {}), options: [...OPTIONS] };
  });
}

// A fact the owner must give before a draft can use it (drafts.mjs "needs"): one text box on the page, never a guess.
export const factOffers = (drafts) => drafts.filter((d) => d.status === 'draft').flatMap((d) => d.needs.filter((n) => !n.answered).map((n) => ({ id: `fact:${n.id}`, docId: docIdOf(`fact:${n.id}`), kind: 'fact', code: 'FACT', title: safe(`${n.question} (for the draft ${d.id})`, 300), question: safe(n.question, 300), options: ['text'] })));

// answers: [{ id, answer, at }] (a fact answer also has "text") read from the page's database. Returns the new register and what was applied or ignored.
export function applyAnswers(register, offers, answers, { now = Date.now(), facts = { version: 1, facts: [] } } = {}) {
  const byId = new Map(offers.map((o) => [o.id, o]));
  const applied = [];
  const ignored = [];
  const best = new Map();
  (Array.isArray(answers) ? answers : []).forEach((x, i) => {
    const o = x && typeof x === 'object' ? byId.get(x.id) : null;
    const t = typeof x?.at === 'string' ? Date.parse(x.at) : NaN;
    if (!o) return void ignored.push(`answer ${i + 1}: not an offered question`);
    const isFact = o.kind === 'fact';
    const text = isFact && typeof x.text === 'string' ? safe(x.text.replace(/[\u200B-\u200F\u2060\uFEFF]/g, ''), FACT_MAX + 1) : '';
    if (isFact && (x.answer !== 'text' || !text || text.length > FACT_MAX)) return void ignored.push(`answer ${i + 1} (${safe(o.id, 60)}): a fact is a text of 1 to ${FACT_MAX} characters`);
    if (!isFact && !OPTIONS.includes(x.answer)) return void ignored.push(`answer ${i + 1} (${safe(o.id, 60)}): the answer is "keep" or "go"`);
    if (!Number.isFinite(t) || t > now + 86400000) return void ignored.push(`answer ${i + 1} (${safe(o.id, 60)}): no usable date`);
    if (!best.has(o.id) || t > best.get(o.id).t) best.set(o.id, { t, o, answer: x.answer, text, date: new Date(t).toISOString().slice(0, 10) });
  });
  let decisions = [...(register?.decisions || [])];
  let known = [...(facts?.facts || [])];
  for (const { o, answer, date, text } of best.values()) {
    if (o.kind === 'fact') {
      const fid = o.id.slice(5);
      const was = known.find((f) => f.id === fid);
      if (was && (was.date > date || (was.date === date && was.text === text))) continue;
      known = [...known.filter((f) => f.id !== fid), { id: fid, text, question: o.question || null, date, source: 'page' }];
      applied.push({ id: o.id, answer: 'text', date });
      continue;
    }
    const old = decisions.find((e) => e.id === o.id);
    if (old && (old.date > date || (old.date === date && old.answer === answer && old.source === 'page'))) {
      if (old.date > date) ignored.push(`${safe(o.id, 60)}: an entry of ${old.date} is newer`);
      continue;
    }
    decisions = [...decisions.filter((e) => e.id !== o.id), { id: o.id, answer, date, source: 'page', ...(o.measure ? { measure: o.measure } : {}) }];
    applied.push({ id: o.id, answer, date });
  }
  return { register: { version: 1, ...register, decisions }, facts: { version: 1, ...facts, facts: known }, applied, ignored };
}
