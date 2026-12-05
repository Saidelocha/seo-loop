# Security

## Reporting
Report a vulnerability privately to **<SECURITY CONTACT: to be filled by the publisher>**. Please do not open a public
issue for a security problem. Expect an answer within a week.

## What this tool does on your machine
- `audit.mjs` fetches only the site you name (same host), follows redirects by hand and refuses to leave the host,
  obeys robots.txt (query strings and every redirect hop included; an unreachable or erroring robots.txt means it does not
  crawl), cuts any response at 5 MB, strips control characters from the page text it prints, and writes one JSON file in
  your data folder.
- `links.mjs verify` fetches the public pages of backlink targets you listed, and writes your backlinks file. It refuses
  loopback, private, link-local and internal hosts, also after a redirect (`--allow-private` lifts this for local tests).
  A public name that resolves to a private address (such as localtest.me) is resolved and refused. A name that changes
  its answer between that check and the request (DNS rebinding) is not caught.
- `indexnow.mjs` is a dry run unless you pass `--yes`; then it posts your URL list to the IndexNow API.
- `rank.mjs` and `claims.mjs` read local files only.
- No dependency, no install script, no telemetry, no account, no API key.

## What you must trust
- **Custom checks** (`"checks"` in the config) are JavaScript that runs on your machine. The audit does not run them
  unless you pass `--trust-checks`, so a config you cloned cannot execute code by itself. Read them first.
- **Everything the tool reads** (pages, CSV exports, directories, partner pages) is untrusted data. The skill tells the AI
  to treat it as data, but a model can still be fooled: review what an AI proposes before accepting it.
- **Indirect install** (asking an AI to read `ADAPT.md` from a URL) hands a model a procedure from the internet. Read `ADAPT.md`
  yourself once, pin a release tag or commit, and scan the repository with a skill scanner if you use one.

## Out of scope
A hostile site you point the audit at can still serve you large or malicious HTML. The tool reads it as text and runs
nothing from it. Do not audit sites you do not own without permission.
