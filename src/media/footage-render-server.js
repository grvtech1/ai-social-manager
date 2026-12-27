// The one-job server of the effects render, on 127.0.0.1 only: the drawing page, the runtime's own files, the input
// frames in hand and drawn frames back. A random token in the path, the Host checked, every file listed by name, every
// drawn frame of one fixed size. Closed with the job. (The approach of src/reels/engine/lib/server.mjs.)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.join(HERE, '..', 'footage-fx');
const SHARED = ['core', 'blocks', 'recipes', 'runtime']; // the browser's half of the engine
const PAGE = '<!doctype html><meta charset="utf-8"><title>loading</title><script type="module" src="page.js"></script>';
const CSP = "default-src 'none'; script-src 'self'; connect-src 'self'";
const scriptsUnder = (dir) => fs.readdirSync(path.join(ENGINE, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? scriptsUnder(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : []));

function listed() {
  const files = new Map([['', { type: 'text/html; charset=utf-8', body: PAGE }]]);
  const script = (file) => ({ type: 'text/javascript; charset=utf-8', body: fs.readFileSync(file) });
  files.set('page.js', script(path.join(HERE, 'footage-render-page.js')));
  for (const name of SHARED.flatMap(scriptsUnder)) files.set(`fx/${name}`, script(path.join(ENGINE, name)));
  return files;
}

/** Exactly `size` bytes of a request's body, or null when it is shorter or longer. */
async function bodyOf(req, size) {
  if (Number(req.headers['content-length']) !== size) return null;
  const body = Buffer.allocUnsafe(size);
  let at = 0;
  for await (const chunk of req) {
    if (at + chunk.length > size) return null;
    at += chunk.copy(body, at);
  }
  return at === size ? body : null;
}

/**
 * `input(key, n)`: the bytes of input `key` for video frame n, or null. `output(k, body)`: part frame k, drawn.
 * `expected()`: the k being drawn now (it and the one before may come). `size`: the bytes of one frame. Resolves to { url, port, token, close() }.
 */
export function startPartServer({ size, input, output, expected }) {
  const files = listed();
  const token = crypto.randomBytes(16).toString('hex');
  const prefix = `/${token}/`;

  const answer = (res, status, body = '', type = 'text/plain') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', connection: status < 400 ? 'keep-alive' : 'close' });
    res.end(body);
  };

  async function handle(req, res, port) {
    if (req.headers.host !== `127.0.0.1:${port}`) return answer(res, 421, 'wrong host');
    if (!req.url.startsWith(prefix)) return answer(res, 404, 'not found');
    const name = req.url.slice(prefix.length);
    const drawn = /^out\/(\d{1,6})$/.exec(name);
    if (drawn) {
      if (req.method !== 'POST') return answer(res, 405, 'POST only');
      const body = await bodyOf(req, size);
      if (!body) return answer(res, 413, 'wrong size');
      const behind = expected() - Number(drawn[1]); // 1: handed back while the page draws the next one
      if (behind !== 0 && behind !== 1) return answer(res, 409, 'not the frame awaited');
      await output(Number(drawn[1]), body);
      return answer(res, 204);
    }
    if (req.method !== 'GET') return answer(res, 405, 'GET only');
    const wanted = /^in\/([a-z]+)\/(\d{1,9})$/.exec(name);
    if (wanted) {
      const data = input(wanted[1], Number(wanted[2]));
      return data ? answer(res, 200, data, 'application/octet-stream') : answer(res, 404, 'not found');
    }
    const file = files.get(name);
    return file ? answer(res, 200, file.body, file.type) : answer(res, 404, 'not found');
  }

  const server = http.createServer((req, res) => {
    handle(req, res, server.address().port).catch(() => (res.headersSent ? res.destroy() : answer(res, 500, 'server error')));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}${prefix}`,
        port,
        token,
        close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
      });
    });
  });
}
