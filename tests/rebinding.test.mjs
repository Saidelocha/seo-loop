// DNS rebinding: a third-party name that answers "public" to one lookup and "127.0.0.1" to the next must never reach a
// private address. The name is resolved once, by the connection, and the answer is checked there.
// The two request tests bind 127.0.0.1 (a sandbox may forbid it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { guardedLookup, guardedRequest, safeGet } from '../skills/seo-loop/scripts/lib/http.mjs';

const call = (lk, host, opts) => new Promise((res) => lk(host, opts, (err, a, f) => res({ err, a, f })));
const PUB = { address: '93.184.215.14', family: 4 };
const PUB6 = { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 };

test('guardedLookup: public answers pass, in both callback shapes, by family', async () => {
  const lk = guardedLookup(async () => [PUB, PUB6]);
  assert.deepEqual(await call(lk, 'site.com', {}), { err: null, a: PUB.address, f: 4 });
  assert.deepEqual((await call(lk, 'site.com', { all: true })).a, [PUB, PUB6]);
  assert.equal((await call(lk, 'site.com', { family: 6 })).a, PUB6.address);
  assert.equal((await call(lk, 'site.com', 6)).a, PUB6.address);
});

test('guardedLookup: one private address refuses the whole answer; nothing resolved is a refusal', async () => {
  for (const bad of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1']) {
    const r = await call(guardedLookup(async () => [PUB, { address: bad, family: bad.includes(':') ? 6 : 4 }]), 'site.com', { all: true });
    assert.equal(r.err?.code, 'PRIVATE_HOST', bad);
  }
  assert.equal((await call(guardedLookup(async () => []), 'site.com', {})).err?.code, 'ENOTFOUND');
  assert.equal((await call(guardedLookup(async () => { throw Object.assign(new Error('x'), { code: 'ESERVFAIL' }); }), 'site.com', {})).err?.code, 'ESERVFAIL');
  assert.equal((await call(guardedLookup(async () => [PUB]), 'site.com', { family: 6 })).err?.code, 'ENOTFOUND');
});

test('guardedLookup: every lookup is checked, so a second answer that turns private is refused', async () => {
  let n = 0;
  const lk = guardedLookup(async () => (n++ === 0 ? [PUB] : [{ address: '127.0.0.1', family: 4 }]));
  assert.equal((await call(lk, 'rebind.attacker.com', {})).err, null);
  assert.equal((await call(lk, 'rebind.attacker.com', {})).err?.code, 'PRIVATE_HOST');
});

let server, port;
const hits = [];
before(async () => {
  server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/gz') return res.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/html' }), res.end(zlib.gzipSync('<p>gzipped</p>'));
    if (req.url === '/br') return res.writeHead(200, { 'content-encoding': 'br' }), res.end(zlib.brotliCompressSync('<p>brotli</p>'));
    if (req.url === '/moved') return res.writeHead(301, { location: '/gz' }), res.end();
    res.writeHead(200, { 'x-robots-tag': 'noindex' });
    res.end('secret of the local machine');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => server?.close());

test('safeGet publicOnly: a public name that resolves to 127.0.0.1 at connect time never reaches the local server', async () => {
  const before = hits.length;
  const r = await safeGet(`http://rebind.attacker.com:${port}/`, { publicOnly: true, resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
  assert.equal(r.status, 0);
  assert.equal(r.error, 'PRIVATE_HOST', 'refused by the lookup the socket used, not by DNS failing');
  assert.equal(r.text, '');
  assert.equal(hits.length, before, 'no request reached the local server');
  // Without publicOnly the same helper still reads a local address (the owner's own site may be local).
  const own = await safeGet(`http://127.0.0.1:${port}/`, { origin: `http://127.0.0.1:${port}` });
  assert.equal(own.text, 'secret of the local machine');
});

test('guardedRequest: status, headers, gzip and brotli decoded, redirects left to the caller', async () => {
  const plain = (h, o, cb) => (typeof o === 'function' ? o : cb)(null, ...(o?.all ? [[{ address: '127.0.0.1', family: 4 }]] : ['127.0.0.1', 4]));
  const read = async (path) => {
    const res = await guardedRequest(`http://any.name:${port}${path}`, { method: 'GET', headers: {}, signal: AbortSignal.timeout(5000), lookup: plain });
    const chunks = [];
    for await (const c of res.body) chunks.push(c);
    return { res, text: Buffer.concat(chunks).toString('utf8') };
  };
  assert.equal((await read('/gz')).text, '<p>gzipped</p>');
  assert.equal((await read('/br')).text, '<p>brotli</p>');
  const m = await read('/moved');
  assert.equal(m.res.status, 301);
  assert.equal(m.res.headers.get('Location'), '/gz');
  const p = await read('/');
  assert.equal(p.res.headers.get('x-robots-tag'), 'noindex');
  assert.equal(p.res.headers.get('x-missing'), null);
});
