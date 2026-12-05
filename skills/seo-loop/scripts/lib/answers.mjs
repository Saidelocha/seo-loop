// Phase 3 of brief 0.6: the owner answers a decision on the page (keep / go); the next run files the answer in decisions.json.
// Everything read back from the page is data: an answer counts only for an offered id, with one of two words and a real date.
import { createHash } from 'node:crypto';
import { safe } from './html.mjs';
import { measureOf } from './actions.mjs';

export const OPTIONS = ['keep', 'go'];
export const docIdOf = (id) => `d${createHash('sha256').update(String(id)).digest('hex').slice(0, 10)}`;
const ids = (f) => [f.key, f.judgeId, f.code].filter(Boolean);

// One offer per action the owner must decide. measure = fingerprint of what is on offer (findings carry their message
// here; the saved card does not), so the answer comes back into question only if the measurement changes.
export function offersOf(actions, findings = []) {
  return actions.filter((a) => a.who === 'decide').map((a) => {
    const scope = a.kind === 'finding' ? findings.filter((f) => (f.severity === 'error' || f.severity === 'warn') && ids(f).includes(a.id)) : [];
    return { id: a.id, docId: docIdOf(a.id), kind: a.kind, code: a.code, title: safe(a.why || a.msg || a.code, 300), ...(scope.length ? { measure: measureOf(scope) } : {}), options: [...OPTIONS] };
  });
}

// answers: [{ id, answer, at }] read from the page's database. Returns the new register and what was applied or ignored.
export function applyAnswers(register, offers, answers, { now = Date.now() } = {}) {
  const byId = new Map(offers.map((o) => [o.id, o]));
  const applied = [];
  const ignored = [];
  const best = new Map();
  (Array.isArray(answers) ? answers : []).forEach((x, i) => {
    const o = x && typeof x === 'object' ? byId.get(x.id) : null;
    const t = typeof x?.at === 'string' ? Date.parse(x.at) : NaN;
    if (!o) return void ignored.push(`answer ${i + 1}: not an offered question`);
    if (!OPTIONS.includes(x.answer)) return void ignored.push(`answer ${i + 1} (${safe(o.id, 60)}): the answer is "keep" or "go"`);
    if (!Number.isFinite(t) || t > now + 86400000) return void ignored.push(`answer ${i + 1} (${safe(o.id, 60)}): no usable date`);
    if (!best.has(o.id) || t > best.get(o.id).t) best.set(o.id, { t, o, answer: x.answer, date: new Date(t).toISOString().slice(0, 10) });
  });
  let decisions = [...(register?.decisions || [])];
  for (const { o, answer, date } of best.values()) {
    const old = decisions.find((e) => e.id === o.id);
    if (old && (old.date > date || (old.date === date && old.answer === answer && old.source === 'page'))) {
      if (old.date > date) ignored.push(`${safe(o.id, 60)}: an entry of ${old.date} is newer`);
      continue;
    }
    decisions = [...decisions.filter((e) => e.id !== o.id), { id: o.id, answer, date, source: 'page', ...(o.measure ? { measure: o.measure } : {}) }];
    applied.push({ id: o.id, answer, date });
  }
  return { register: { version: 1, ...register, decisions }, applied, ignored };
}
