// The capture browser's only way out (15 Oct security review): a proxy in the app that looks up each
// host once, refuses this PC, the home network and odd ports, and connects to the address it
// checked — so neither a page nor its frames, workers or WebSockets reach the router, and DNS
// rebinding has nothing to rebind.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { startCaptureProxy, hostVerdict } from '../src/media/capture-proxy.js';

/** A plain TCP echo server and an HTTP server on this PC, standing in for "the internet". */
async function servers() {
  const echo = net.createServer((s) => s.pipe(s));
  const web = http.createServer((req, res) => res.end(`hello ${req.method} ${req.url} host=${req.headers.host}`));
  await Promise.all([echo, web].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  return { echo, web, echoPort: echo.address().port, webPort: web.address().port, close: () => Promise.all([echo, web].map((s) => new Promise((r) => s.close(r)))) };
}

/** A CONNECT through the proxy: the status line, and the socket when it was let through. */
function connect(proxyPort, target) {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let got = '';
    s.on('data', function onData(d) {
      got += d;
      if (!got.includes('\r\n\r\n')) return;
      s.off('data', onData);
      resolve({ status: Number(got.split(' ')[1]), socket: s });
    });
    s.on('error', reject);
  });
}

test('hostVerdict: no single-word names, no trailing-dot tricks, no local names', () => {
  for (const h of ['localhost', 'localhost.', 'foo.localhost.', 'router', 'wpad', 'printer.local', 'nas.lan', 'x.home.arpa', 'corp.internal', '']) assert.equal(hostVerdict(h), 'block', h);
  for (const h of ['example.com', 'www.theregister.com.', '8.8.8.8', '2606:4700::1111']) assert.equal(hostVerdict(h), 'lookup', h);
});

test('the proxy refuses this PC and the home network, by name or by address, and odd ports', async () => {
  const names = { 'evil.example': '192.168.1.1', 'rebind.example': '127.0.0.1', 'public.example': '93.184.216.34' };
  const lookup = async (h) => (names[h] ? [{ address: names[h], family: 4 }] : Promise.reject(new Error('ENOTFOUND')));
  const proxy = await startCaptureProxy({ lookup });
  try {
    for (const target of ['127.0.0.1:443', '[::1]:443', 'evil.example:443', 'rebind.example:80', '192.168.1.1.nip.io:443', 'localhost.:443', 'router:80', 'public.example:8443', 'nowhere.example:443']) {
      const r = await connect(proxy.port, target);
      assert.equal(r.status, 403, target);
      r.socket.destroy();
    }
    // Plain http goes through the same check.
    const res = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: proxy.port, path: 'http://evil.example/admin', headers: { host: 'evil.example' } }, resolve));
    assert.equal(res.statusCode, 403);
    res.resume();
    assert.ok(proxy.refused() >= 10, 'refusals are counted (the capture can log them)');
  } finally {
    await proxy.close();
  }
});

test('the proxy connects to the address it checked: a tunnel for https, a forwarded request for http', async () => {
  const s = await servers();
  // Test-only: this PC's servers stand in for public ones, and their ports are allowed.
  const lookup = async (h) => (h === 'site.example' ? [{ address: '127.0.0.1', family: 4 }] : Promise.reject(new Error('ENOTFOUND')));
  const proxy = await startCaptureProxy({ lookup, isPrivate: () => false, ports: [s.echoPort, s.webPort] });
  try {
    const t = await connect(proxy.port, `site.example:${s.echoPort}`);
    assert.equal(t.status, 200);
    const echoed = await new Promise((resolve) => {
      t.socket.once('data', (d) => resolve(String(d)));
      t.socket.write('ping through the tunnel');
    });
    assert.equal(echoed, 'ping through the tunnel');
    t.socket.destroy();
    const body = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: proxy.port, path: `http://site.example:${s.webPort}/page?x=1`, headers: { host: `site.example:${s.webPort}` } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    }));
    assert.equal(body.status, 200);
    assert.equal(body.body, `hello GET /page?x=1 host=site.example:${s.webPort}`);
  } finally {
    await proxy.close();
    await s.close();
  }
});

test('a host is looked up once per capture: a second, different answer cannot rebind it', async () => {
  const s = await servers();
  let calls = 0;
  const lookup = async () => {
    calls += 1;
    return [{ address: calls === 1 ? '127.0.0.1' : '10.0.0.1', family: 4 }];
  };
  const proxy = await startCaptureProxy({ lookup, isPrivate: (a) => a !== '127.0.0.1', ports: [s.echoPort] });
  try {
    for (let i = 0; i < 3; i += 1) {
      const t = await connect(proxy.port, `site.example:${s.echoPort}`);
      assert.equal(t.status, 200, `connection ${i + 1} uses the first answer`);
      t.socket.destroy();
    }
    assert.equal(calls, 1);
  } finally {
    await proxy.close();
    await s.close();
  }
});
