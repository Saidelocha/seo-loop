// Fetch helper with the limits a public audit tool needs: http(s) only, redirects followed by hand, same-site or
// public-hosts-only enforcement, a real byte cap (the stream is cut, not read to the end), a timeout. Never throws.
// Every failure has status 0 and an `error` code, so a caller can never mistake a refused response for an empty page.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const strip = (h) => h.replace(/^www\./, '');

// Same site = same host (a leading "www." is ignored), same port, http or https. Anything else is "off origin".
export function sameSite(url, origin) {
  try {
    const u = new URL(url);
    const o = new URL(origin);
    return /^https?:$/.test(u.protocol) && strip(u.hostname) === strip(o.hostname) && u.port === o.port;
  } catch {
    return false;
  }
}

// Hosts a fetch of a THIRD-PARTY page must never touch: loopback, private ranges, link-local (cloud metadata), internal
// names, single-label names, and any IPv6 literal outside global unicast. The URL parser has already turned 2130706433
// or 0x7f.1 into 127.0.0.1 by the time we look.
export function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h.includes(':')) return !(/^[23]/.test(h) && !/^(2002:|2001:0*:|2001:db8)/.test(h)); // only 2000::/3, minus 6to4, Teredo, documentation
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
  }
  if (!h.includes('.')) return true; // "intranet", "metadata": single-label names resolve inside the network
  return /\.(localhost|local|internal|lan|corp|home|intranet|private|test|invalid|example)$/.test(h) || h.endsWith('.home.arpa') || h.endsWith('.in-addr.arpa');
}

// A public NAME can still resolve to a private address (localtest.me does), or answer "public" to a first lookup and
// "127.0.0.1" to the next one (DNS rebinding). So the name is not checked before the request: it is resolved ONCE, by
// the connection itself, through this lookup, which refuses the whole answer if any address is private. The socket
// then connects to an address that was checked, and TLS still verifies the certificate against the name.
// A failed or empty lookup is a refusal. `resolve` is replaceable for tests: (hostname) => [{ address, family }].
const ERR = (code, msg) => Object.assign(new Error(msg), { code });
export function guardedLookup(resolve = (h) => lookup(h, { all: true, verbatim: true })) {
  return (hostname, options, cb) => {
    if (typeof options === 'function') (cb = options), (options = {});
    const opts = typeof options === 'number' ? { family: options } : options || {};
    Promise.resolve()
      .then(() => resolve(hostname))
      .then((answer) => {
        const all = (Array.isArray(answer) ? answer : []).filter((a) => a && typeof a.address === 'string' && (a.family === 4 || a.family === 6));
        if (!all.length) throw ERR('ENOTFOUND', `no address for ${hostname}`);
        if (all.some((a) => isPrivateHost(a.address))) throw ERR('PRIVATE_HOST', `${hostname} resolves to a private address`);
        const list = opts.family === 4 || opts.family === 6 ? all.filter((a) => a.family === opts.family) : all;
        if (!list.length) throw ERR('ENOTFOUND', `no IPv${opts.family} address for ${hostname}`);
        return list;
      })
      .then(
        (list) => (opts.all ? cb(null, list.map(({ address, family }) => ({ address, family }))) : cb(null, list[0].address, list[0].family)),
        (e) => cb(e),
      );
  };
}

// The request for a third-party page: node:http(s) with the guarded lookup (fetch cannot take one without a
// dependency), shaped like a fetch Response for what safeGet reads: status, headers.get, an async-iterable body.
// gzip and brotli are decoded here; deflate is not asked for.
export function guardedRequest(url, { method, body, headers, signal, lookup: lk }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === 'https:' ? https : http).request(u, { method, headers: { ...headers, 'accept-encoding': 'gzip, br' }, signal, lookup: lk, agent: false }, (res) => {
      const enc = String(res.headers['content-encoding'] || '').trim().toLowerCase();
      const dec = enc === 'gzip' || enc === 'x-gzip' ? zlib.createGunzip() : enc === 'br' ? zlib.createBrotliDecompress() : null;
      const stream = dec ? res.pipe(dec) : res;
      if (dec) {
        res.on('error', (e) => dec.destroy(e));
        dec.on('close', () => res.destroy());
      }
      const get = (k) => {
        const v = res.headers[k.toLowerCase()];
        return v === undefined ? null : Array.isArray(v) ? v.join(', ') : String(v);
      };
      resolve({ status: res.statusCode, headers: { get }, body: { [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator](), cancel: async () => (stream.destroy(), res.destroy()) } });
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function readCapped(res, maxBytes) {
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > maxBytes) return null; // leaving the loop cancels the stream
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// options: origin (stay on this site), publicOnly (refuse private hosts, at connect time: see guardedLookup; `resolve`
// replaces the DNS lookup in tests), gate (url => boolean, checked before every hop).
// method, body and extra request headers exist for HEAD probes and the optional paid API; redirects are then not followed
// for a POST. `hops` lists every redirect taken ({ url, status }), so a caller can see chains.
export async function safeGet(url, { origin = null, publicOnly = false, gate = null, ua = 'seo-loop', timeoutMs = 25000, maxBytes = 5_000_000, maxHops = 5, method = 'GET', body = undefined, reqHeaders = {}, headersOnly = false, resolve = undefined } = {}) {
  let cur = url;
  const lk = publicOnly ? guardedLookup(resolve) : null;
  const hops = [];
  const fail = (error, headers = {}) => ({ status: 0, httpStatus: 0, url: cur, text: '', headers, hops, error });
  for (let hop = 0; hop <= maxHops; hop++) {
    let u;
    try {
      u = new URL(cur);
    } catch {
      return fail('BAD_URL');
    }
    if (!/^https?:$/.test(u.protocol)) return fail('BAD_PROTOCOL');
    if (origin && !sameSite(cur, origin)) return fail('OFF_ORIGIN');
    if (publicOnly && isPrivateHost(u.hostname)) return fail('PRIVATE_HOST'); // a literal or an internal name; a public name is checked at connect
    if (gate && !gate(cur)) return fail('GATED');
    let res;
    try {
      const headers = { 'user-agent': ua, 'accept-encoding': 'gzip, deflate, br', ...reqHeaders };
      const signal = AbortSignal.timeout(timeoutMs);
      res = lk ? await guardedRequest(cur, { method, body, headers, signal, lookup: lk }) : await fetch(cur, { method, body, headers, redirect: 'manual', signal });
    } catch (e) {
      return fail(String(e.cause?.code || e.code || e.message));
    }
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc && method !== 'POST') {
      hops.push({ url: cur, status: res.status });
      try {
        cur = new URL(loc, cur).href;
      } catch {
        return fail('BAD_REDIRECT');
      }
      continue;
    }
    const h = (k) => res.headers.get(k) || '';
    const headers = { link: h('link'), xRobots: h('x-robots-tag'), hsts: h('strict-transport-security'), encoding: h('content-encoding'), type: h('content-type'), length: h('content-length'), range: h('content-range'), retryAfter: h('retry-after') };
    if (headersOnly) {
      await res.body?.cancel().catch(() => {}); // the size is in the headers: the body is never read
      return { status: res.status, httpStatus: res.status, url: cur, text: '', headers, hops };
    }
    if (method !== 'HEAD' && Number(res.headers.get('content-length') || 0) > maxBytes) return { ...fail('TOO_LARGE', headers), httpStatus: res.status };
    let buf;
    try {
      buf = await readCapped(res, maxBytes);
    } catch (e) {
      return { ...fail(String(e.cause?.code || e.message), headers), httpStatus: res.status };
    }
    if (!buf) return { ...fail('TOO_LARGE', headers), httpStatus: res.status };
    return { status: res.status, httpStatus: res.status, url: cur, text: buf.toString('utf8'), headers, hops };
  }
  return fail('TOO_MANY_REDIRECTS');
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
