// What the reader keeps of a page (18 Oct 2026): all of its main block, not the first 6,000 characters; a main block
// even when a few small <article>s come first; the article a page carries only in its JSON-LD; a page whose headers
// are larger than fetch takes (ltx.io); and every connection made only to the address that was checked.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import dnsCallback from 'node:dns';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import { freshDb } from './helpers.js';
import { connectGet, pinnedGet, pageText, safeFetch, transport, PAGE_TEXT_MAX } from '../src/research/fetch.js';
import { insertEvidence, recheckEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';

const filler = (n) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i} about the phone, its display and its colours.</p>`).join('');

test('the whole main block is kept: a table far down a long page is in the text', () => {
  const html = `<html><body><nav>Store Mac iPad iPhone iOS 27</nav><main>${filler(400)}<table><tr><td>Video playback</td><td>Up to 34 hours</td></tr></table></main><footer>Privacy Policy</footer></body></html>`;
  const text = pageText(html);
  assert.ok(text.length > 6000);
  assert.match(text, /Up to 34 hours/);
  assert.doesNotMatch(text, /iOS 27|Privacy Policy/, 'menus and footers are not what a page is cited for');
});

test('a page whose small <article>s come first still yields its main block; with no main block, its whole body', () => {
  const hf = `<html><body><main><h1>LTX-2.5</h1>${filler(60)}<p>Free to use under $10M annual revenue.</p><article>Discussion 1</article><article>Discussion 2</article></main></body></html>`;
  assert.match(pageText(hf), /under \$10M annual revenue/);
  const plain = `<html><body><div>${filler(5)}</div><div>Generates a 10-second clip in 6.8 seconds.</div></body></html>`;
  assert.match(pageText(plain), /6\.8 seconds/);
  assert.ok(pageText('<html><body><script>var x = "6.8";</script><svg><text>chart</text></svg>Hello</body></html>').trim() === 'Hello');
});

test('comments: an unclosed one keeps what follows; a "<!--" inside a script hides nothing of the page', () => {
  assert.match(pageText('<html><body><main><p>Battery: up to 34 hours.</p><!-- cut mid-comment <p>Price ₹1,64,900</p></main></body></html>'), /Price ₹1,64,900/);
  const scripted = '<html><body><script>var marker = "<!--";</script><main><p>Up to 34 hours of video playback.</p></main><script>var end = "-->";</script></body></html>';
  assert.match(pageText(scripted), /Up to 34 hours of video playback/);
  assert.doesNotMatch(pageText('<html><body><main>Shown <!-- hidden note --> text</main></body></html>'), /hidden note/);
});

test('the article a page carries only in its JSON-LD is added; text the page shows is not repeated', () => {
  const ld = { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: 'Introducing Ray-Ban Meta audio glasses', image: 'https://cdn.example.com/a.jpg', articleBody: 'The new 6-mic array cuts more than 90% of background noise, with up to nine hours of battery life.' };
  const html = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><main><h1>Introducing Ray-Ban Meta audio glasses</h1><p>Meta Newsroom menu</p></main></body></html>`;
  const text = pageText(html);
  assert.match(text, /cuts more than 90% of background noise/);
  assert.doesNotMatch(text, /cdn\.example\.com/, 'addresses are not words a page says');
  assert.equal(text.match(/Introducing Ray-Ban Meta audio glasses/g).length, 1);
  assert.ok(pageText(`<html><body><main>${'word '.repeat(30000)}</main></body></html>`).length <= PAGE_TEXT_MAX);
});

test('every research fetch goes through the checked connection, never plain fetch (which looks the name up again)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('plain fetch must not be used for an untrusted address');
  });
  const asked = [];
  t.mock.method(transport, 'get', async (url) => {
    asked.push(url);
    return new Response('<html><body><main>LTX-2.5 makes a 10-second clip in 6.8 seconds.</main></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  });
  const res = await safeFetch('https://93.184.216.34/model');
  assert.deepEqual(asked, ['https://93.184.216.34/model']);
  assert.equal(res.status, 200);
  assert.match(res.text, /6\.8 seconds/);
});

test('DNS rebinding: a name that is public when checked but local at the connection is refused before connecting', async (t) => {
  // The check sees a public address; the connection's own lookup is answered with this PC (or the home router). The
  // real transport is used (test/env.mjs stands in a refusing one): it is refused at the lookup, before any connection.
  t.mock.method(transport, 'get', pinnedGet);
  t.mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  let answer = null;
  t.mock.method(dnsCallback, 'lookup', (host, options, callback) => callback(null, [{ address: answer, family: answer.includes(':') ? 6 : 4 }]));
  for (const local of ['127.0.0.1', '192.168.1.1', '::1']) {
    answer = local;
    await assert.rejects(safeFetch('http://rebind.example/admin'), (err) => err.code === 'blocked_address', local);
  }
});

test('pinnedGet: 20 KB of headers and a gzip body are read; a name that points to this machine is refused', async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', `default-src 'self' ${'https://a.example.com '.repeat(900)}`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.end(zlib.gzipSync('<html><body><main>Self-hosted: 6.8 seconds.</main></body></html>'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const res = await connectGet(`http://127.0.0.1:${port}/`, { lookup: dnsCallback.lookup });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(await res.text(), /6\.8 seconds/);
  await assert.rejects(pinnedGet('http://localhost/'), (err) => err.code === 'blocked_address', 'a name for this PC is refused at the lookup');
});

test('pinnedGet: a broken gzip body fails the read and closes the connection (no socket left open)', async (t) => {
  let closed;
  const serverSawClose = new Promise((resolve) => { closed = resolve; });
  const server = http.createServer((req, res) => {
    res.on('close', closed);
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
    res.write('this is not gzip at all');
    // The response is never ended: only the client can close this connection.
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const res = await connectGet(`http://127.0.0.1:${server.address().port}/`, { lookup: dnsCallback.lookup });
  await assert.rejects(res.text());
  const timeout = new Promise((resolve, reject) => setTimeout(() => reject(new Error('the connection was left open')), 3000).unref());
  await Promise.race([serverSawClose, timeout]);
});

// Security review, 18 Oct 2026: a hostile page must never hold the app's one worker or its event loop.
test('pinnedGet: a 101 answer fails at once instead of waiting for ever; a 204 answer leaves no socket open', async (t) => {
  const CRLF = '\r\n';
  const raw = net.createServer((s) => {
    s.on('error', () => {});
    s.once('data', () => s.write(`HTTP/1.1 101 Switching Protocols${CRLF}Connection: upgrade${CRLF}Upgrade: websocket${CRLF}X-Big: ${'a'.repeat(20000)}${CRLF}${CRLF}`));
  });
  await new Promise((resolve) => raw.listen(0, '127.0.0.1', resolve));
  t.after(() => raw.close());
  const settled = connectGet(`http://127.0.0.1:${raw.address().port}/`, { lookup: dnsCallback.lookup }).then(() => 'resolved', (err) => err.code);
  const late = new Promise((resolve) => setTimeout(() => resolve('still waiting'), 3000).unref());
  assert.equal(await Promise.race([settled, late]), 'fetch_failed');

  let closed;
  const serverSawClose = new Promise((resolve) => { closed = resolve; });
  const held = http.createServer((req, res) => {
    req.socket.on('close', closed);
    res.writeHead(204, { Connection: 'keep-alive' });
    res.end();
  });
  held.keepAliveTimeout = 60_000;
  await new Promise((resolve) => held.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    held.closeAllConnections();
    held.close();
  });
  const res = await connectGet(`http://127.0.0.1:${held.address().port}/`, { lookup: dnsCallback.lookup });
  assert.equal(res.status, 204);
  const timeout = new Promise((resolve, reject) => setTimeout(() => reject(new Error('the 204 connection was left open')), 3000).unref());
  await Promise.race([serverSawClose, timeout]);
});

test('a page of two million "<script" is read in one pass (it held the app for 70 s)', () => {
  const started = performance.now();
  pageText(`${'<script'.repeat(285_714)}>`);
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});

test('a source first read at its re-check (its feed gave only a title) keeps the page text it was read with', async (t) => {
  const db = freshDb();
  const item = { url: 'https://93.184.216.34/news', title: 'OpenAI launches Dots', publisher: 'TechCrunch', trust_tier: 'reputable' };
  const ev = insertEvidence(db, item, heuristicExtract(item));
  t.mock.method(transport, 'get', async () => new Response('<html><body><main>OpenAI on Monday launched Dots for ChatGPT Pro users.</main></body></html>', { status: 200 }));
  const report = await recheckEvidence(db, [ev.id]);
  assert.equal(report.ok.length, 1);
  const row = db.get('SELECT excerpt, content_hash FROM evidence WHERE id = ?', ev.id);
  assert.match(row.excerpt, /launched Dots for ChatGPT Pro users/);
  assert.ok(row.content_hash);
});

// Security review of the pinning (18 Oct 2026, LOW items): safe on its own, the TLS name never from a header, a stalled
// body reported as the time-out it is.
test('pinnedGet on its own refuses private literals, other ports and other schemes; a caller\'s Host header is dropped', async (t) => {
  await assert.rejects(pinnedGet('http://127.0.0.1/'), (err) => err.code === 'blocked_address');
  await assert.rejects(pinnedGet('http://[::1]/'), (err) => err.code === 'blocked_address');
  await assert.rejects(pinnedGet('http://93.184.216.34:8787/'), (err) => err.code === 'blocked_port');
  await assert.rejects(pinnedGet('file:///C:/Windows/win.ini'), (err) => err.code === 'bad_url');
  let seen = null;
  const server = http.createServer((req, res) => {
    seen = req.headers.host;
    res.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const res = await connectGet(`http://127.0.0.1:${port}/`, { lookup: dnsCallback.lookup, headers: { Host: 'evil.example', 'X-Kept': '1' } });
  assert.equal(await res.text(), 'ok');
  assert.equal(seen, `127.0.0.1:${port}`, 'the request names the URL\'s own host');
  await assert.rejects(connectGet(`http://127.0.0.1:${port}/`), /needs the lookup/, 'no connection without a lookup chosen on purpose');
});

test('a body that stalls past the time limit is reported as a time-out', async (t) => {
  t.mock.method(transport, 'get', async (url, { signal }) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<html><body>'));
      signal.addEventListener('abort', () => controller.error(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })));
    },
  }), { status: 200 }));
  await assert.rejects(safeFetch('https://93.184.216.34/slow', { timeoutMs: 300 }), (err) => err.code === 'fetch_failed' && /timed out after 0\.3s/.test(err.message));
});
