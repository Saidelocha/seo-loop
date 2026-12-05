// The one script of the online page (answers to decisions). Kept as text so the page stays a single inline script: no
// outside file. It reads the offers from the JSON block, writes {id, answer, at} to answers/<docId> in the artifact's
// database, and switches itself off when there is no database. Values read back are only compared, never put in markup.
export const SCRIPT = `(async () => {
  const data = JSON.parse(document.getElementById('offers').textContent);
  const L = data.labels || {};
  const note = document.getElementById('answers-note');
  const btns = [...document.querySelectorAll('button[data-doc]')];
  const say = (m) => { if (note) note.textContent = m; };
  let db = null;
  try { db = await claude.use('db'); } catch (e) { db = null; }
  if (!db) { btns.forEach((b) => { b.disabled = true; }); say(L.offline || ''); return; }
  const mark = (docId, answer) => btns.forEach((b) => {
    if (b.dataset.doc !== docId) return;
    const on = b.dataset.answer === answer;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('on', on);
  });
  const rows = (s) => (Array.isArray(s) ? s : (s && s.docs) || []);
  const area = (doc) => [...document.querySelectorAll('textarea[data-fact]')].find((a) => a.dataset.fact === doc) || null;
  const show = (s) => rows(s).forEach((d) => {
    const v = typeof d.data === 'function' ? d.data() : d.data;
    if (!v || typeof v.answer !== 'string') return;
    mark(d.id, v.answer);
    const a = area(d.id);
    if (a && v.answer === 'text' && typeof v.text === 'string' && !a.value) a.value = v.text;
  });
  try { const c = db.collection('answers'); if (c.onSnapshot) c.onSnapshot(show); else show(await c.get()); } catch (e) { say(L.failed || ''); }
  btns.forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.id;
    if (!data.offers.some((o) => o.id === id && o.docId === b.dataset.doc)) return;
    const extra = {};
    if (b.dataset.answer === 'text') {
      const a = area(b.dataset.doc);
      const v = a ? a.value.replace(/\\s+/g, ' ').trim() : '';
      if (!v) return;
      extra.text = v.slice(0, 500);
    }
    b.disabled = true;
    try {
      await db.doc('answers/' + b.dataset.doc).set({ id: id, answer: b.dataset.answer, at: new Date().toISOString(), ...extra });
      mark(b.dataset.doc, b.dataset.answer);
      say((L.sent || '').replace('{answer}', b.dataset.answer));
    } catch (e) { say(L.failed || ''); }
    b.disabled = false;
  }));
})();`;
