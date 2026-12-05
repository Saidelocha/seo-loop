// Tasks for the owner's task manager (brief 0.6, phase 4, optional): every action the owner must do or decide, with a due
// date. The package never calls a task manager: it writes tasks-latest.json and the scheduled task's own connector (or an
// adapter the project owns) files them.
import { safe } from './html.mjs';
import { docIdOf } from './answers.mjs';

export function tasksOf(actions, { now = Date.now(), dueDays = 7 } = {}) {
  const due = new Date(now + (Number.isInteger(dueDays) && dueDays > 0 ? dueDays : 7) * 86400000).toISOString().slice(0, 10);
  return actions.filter((a) => a.who === 'owner' || a.who === 'decide').map((a) => ({
    id: `seo-loop-${docIdOf(a.id)}`, title: safe(`${a.who === 'decide' ? 'Decide' : 'Do'}: ${a.code}`, 100), why: safe(a.why || a.msg, 300), url: a.urls?.[0] || '', who: a.who, due, source: 'seo-loop',
  }));
}
