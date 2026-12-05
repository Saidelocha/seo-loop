// Example custom check module. Config: "checks": ["seo/checks/contact-page-shows-contact.mjs"].
// Use a module only for logic a config rule cannot express; this one reads page text.
// It runs on YOUR machine: read any check module before the first run, including ones an AI wrote for you.

// Runs once per page. Return a list of { severity: "error" | "warn" | "info", code, msg }.
export default function check({ loc, a }) {
  const out = [];
  if (new URL(loc).pathname === '/contact' && !a.words.some((w) => w.includes('@') || w === 'contact' || w === 'email')) {
    out.push({ severity: 'warn', code: 'CONTACT_PAGE_NO_CONTACT', msg: 'the contact page shows no e-mail address or contact wording' });
  }
  return out;
}

// Optional: runs once over every audited page.
export function site({ pages }) {
  return pages.length < 3 ? [{ severity: 'info', code: 'TINY_SITE', url: '', msg: 'fewer than 3 pages in the sitemap' }] : [];
}
