// The capture browser's only way out (15 Oct security review): an HTTP proxy inside the app. Every
// connection the captured page makes (the page, its frames, workers and WebSockets) comes here. A
// host is looked up once per capture; any answer on this PC or a private network refuses it, only
// ports 80 and 443 are allowed, and the proxy connects to the very address it checked. The browser
// never looks names up itself, so a page cannot point one at the router between check and use.
// HTTPS stays end to end: the proxy only passes the encrypted bytes along.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import { isPrivateAddress } from '../research/fetch.js';

const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;
const CONNECT_TIMEOUT_MS = 20_000;
const FORBIDDEN = 'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';

const bare = (host) => String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

/** What to do with a host: 'block' (empty, a one-word name, a local name) or 'lookup' (check its address). */
export function hostVerdict(host) {
  const h = bare(host);
  if (!h) return 'block';
  if (net.isIP(h)) return 'lookup';
  return !h.includes('.') || LOCAL_NAME.test(h) ? 'block' : 'lookup';
}

/** "host:port" or "[v6]:port" of a CONNECT request, or null. */
function target(text) {
  const m = /^\[([^\]]+)\]:(\d{1,5})$/.exec(text) ?? /^([^:\s]+):(\d{1,5})$/.exec(text);
  return m ? { host: m[1], port: Number(m[2]) } : null;
}

/**
 * Start the proxy on a free port of 127.0.0.1. Returns { port, refused(), close() }. `lookup`,
 * `isPrivate` and `ports` are for tests (a server on this PC standing in for a public one).
 */
export async function startCaptureProxy({ lookup = (h) => dns.lookup(h, { all: true, verbatim: true }), isPrivate = isPrivateAddress, ports = [80, 443] } = {}) {
  const answers = new Map();
  let refused = 0;
  // One answer per host for the whole capture (a refusal too).
  const check = (host) => {
    const h = bare(host);
    if (!answers.has(h)) {
      const answer = (async () => {
        if (hostVerdict(h) === 'block') throw new Error('a local name');
        const family = net.isIP(h);
        const found = family ? [{ address: h, family }] : await lookup(h);
        if (!found?.length || found.some((a) => isPrivate(a.address))) throw new Error('a private address');
        return found[0];
      })();
      answer.catch(() => {}); // each caller handles the refusal; this keeps an unused one quiet
      answers.set(h, answer);
    }
    return answers.get(h);
  };

  const server = http.createServer((req, res) => {
    let u = null;
    try {
      u = new URL(req.url);
    } catch {
      u = null;
    }
    const port = u ? Number(u.port || 80) : 0;
    const refuse = () => {
      refused += 1;
      res.writeHead(403, { 'Content-Length': 0, Connection: 'close' });
      res.end();
    };
    if (!u || u.protocol !== 'http:' || !ports.includes(port)) return refuse();
    return check(u.hostname).then((addr) => {
      const { 'proxy-connection': _pc, 'proxy-authorization': _pa, ...headers } = req.headers;
      const up = http.request({ host: addr.address, family: addr.family, port, method: req.method, path: `${u.pathname}${u.search}`, headers: { ...headers, host: u.host }, timeout: CONNECT_TIMEOUT_MS }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on('timeout', () => up.destroy());
      up.on('error', () => res.destroy());
      req.pipe(up);
    }, refuse);
  });

  server.on('connect', (req, socket, head) => {
    socket.on('error', () => {});
    const t = target(req.url);
    const refuse = () => {
      refused += 1;
      socket.end(FORBIDDEN);
    };
    if (!t || !ports.includes(t.port)) return refuse();
    return check(t.host).then((addr) => {
      const up = net.connect({ host: addr.address, port: t.port, family: addr.family });
      up.setTimeout(CONNECT_TIMEOUT_MS, () => up.destroy());
      up.on('connect', () => {
        up.setTimeout(0);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on('error', () => socket.destroy());
      socket.on('close', () => up.destroy());
    }, refuse);
  });

  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.on('clientError', (err, s) => s.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    refused: () => refused,
    close: () => new Promise((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}
