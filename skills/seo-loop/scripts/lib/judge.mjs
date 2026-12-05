// The judge rung of the proof ladder (council.md): thresholds, and the questions that need reading, built from the facts
// lib/content.mjs counted. Pure functions, no network: the user's AI asks the judge, then `content.mjs verdict` reads
// the answers back. Every question is phrased so that YES is the healthy answer.
import { createHash } from 'node:crypto';

export const ACCEPT = 0.9;
export const REFUSE = 0.1;
// A judge probability becomes a verdict. Anything that is not a number between 0 and 1 is "unverified", never a pass.
export function verdictOf(p) {
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) return 'unverified';
  if (p >= ACCEPT) return 'accept';
  if (p <= REFUSE) return 'refuse';
  return 'unverified';
}

// An id tied to the content judged, not to its position: an old answers file never lands on a different question.
export const itemId = (check, page, state) => `${check}:${createHash('sha256').update(JSON.stringify([page, state])).digest('hex').slice(0, 12)}`;

// Evidence a verifier fetched (a source passage) must be real text: a string of 20 characters or more.
export const realEvidence = (v) => typeof v === 'string' && v.trim().length >= 20;

const item = (check, pillar, page, question, yes, no, state, evidence) => ({ id: itemId(check, page, state), check, pillar, page, question, yes, no, state, evidence });

export function judgeItems(facts, targets = [], max = 5) {
  const items = [];
  for (const f of facts) {
    for (const c of f.citations.slice(0, max))
      items.push(item('CLAIM_SOURCED', 10, f.url, 'Does the passage in state.sourcePassage state what state.claim says, with the same figures and scope?', 'the source passage states the claim, same figures, same scope', 'the passage does not state it, states something weaker or different, or is missing', { claim: c.claim, source: c.href, sourcePassage: null }, ['claim: the block of page text that holds the link', 'source URL', 'sourcePassage: the passage copied from the source page by the facts verifier, read only; null means not judged']));
    if (f.isArticle)
      for (const n of f.authors.slice(0, 2))
        items.push(item('AUTHOR_IS_NAMED', 10, f.url, 'Is state.author the name of a person or of a named organisation, rather than a placeholder?', 'a person or a named organisation', 'a placeholder such as admin, team, staff, editor, or a role', { author: n }, ['author name as written in the markup or byline (public page text)']));
    const t = targets.find((x) => x.url === f.url);
    if (t && f.lead)
      items.push(item('LEAD_ANSWERS', 11, f.url, 'Do the first two sentences of state.lead directly answer state.query, without needing the rest of the page?', 'a reader who stopped after two sentences would have the answer', 'the lead introduces, sells or delays, and the answer comes later or never', { query: t.query, lead: f.lead }, ['target query (keywords.json)', 'lead paragraph (page text)']));
  }
  return items;
}

// Entity variants found by entityChecks become one judge item each: one organisation spelled two ways, or two?
export function entityItems(issues) {
  return issues
    .filter((i) => i.code === 'ENTITY_NAME_VARIANTS' && Array.isArray(i.names))
    .map((i) => item('ENTITY_SAME', 11, i.url, 'Do all the names in state.names refer to one and the same organisation?', 'one organisation written several ways: use one spelling everywhere', 'different organisations: give each its own @id', { names: i.names }, ['the names exactly as written in the JSON-LD']));
}
