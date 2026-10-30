// Slice 8 (M2): /moves/* static route security.
// The route may only serve .js files from src/moves/lib or src/moves/shared.
// Traversal attempts, non-js extensions, and other directories are rejected with 404.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createRouter, ok, fail, send } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { paths } from '../src/config.js';

// Build a minimal HTTP server wired only to the moves routes — no auth guard, no CSRF.
function makeServer() {
  const router = createRouter();
  // registerMoves needs libDir and sharedDir; pass real paths so realpath can validate them.
  registerMoves(router, { libDir: path.join(paths.root, 'src/moves/lib'), sharedDir: path.join(paths.root, 'src/moves/shared') });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      send(res, 404, 'not found', { 'Content-Type': 'text/plain' });
    } catch (err) {
      fail(res, err);
    }
  });
  return server;
}

async function get(server, pathname) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('/moves/* route: set up the server', async (t) => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  // A valid lib file is served with the right content type when it exists.
  // We create a temp file inside src/moves/lib for the duration of this test.
  const libDir = path.join(paths.root, 'src/moves/lib');
  const sharedDir = path.join(paths.root, 'src/moves/shared');
  fs.mkdirSync(libDir, { recursive: true });
  fs.mkdirSync(sharedDir, { recursive: true });
  const tmpFile = path.join(libDir, '_test-fixture.js');
  fs.writeFileSync(tmpFile, "export const x = 1;\n");
  t.after(() => { try { fs.unlinkSync(tmpFile); } catch {} });

  const r = await get(server, '/moves/lib/_test-fixture.js');
  assert.equal(r.status, 200, 'existing lib .js file should be 200');
  assert.match(r.headers['content-type'], /javascript/, 'content-type should be JS');
  assert.equal(r.body, "export const x = 1;\n");
});

test('/moves/* route: directory traversal is rejected', async (t) => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  for (const bad of [
    '/moves/lib/../src/server.js',
    '/moves/lib/..%2Fsrc%2Fserver.js',
    '/moves/shared/../../package.json',
  ]) {
    const r = await get(server, bad);
    assert.ok([404, 400].includes(r.status), `traversal attempt "${bad}" should be rejected, got ${r.status}`);
  }
});

test('/moves/* route: non-.js extensions are rejected', async (t) => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  for (const bad of [
    '/moves/lib/something.html',
    '/moves/lib/something.json',
    '/moves/lib/something.css',
    '/moves/shared/something.ts',
  ]) {
    const r = await get(server, bad);
    assert.equal(r.status, 404, `non-.js file "${bad}" should be 404, got ${r.status}`);
  }
});

test('/moves/* route: directories other than lib and shared are rejected', async (t) => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  for (const bad of [
    '/moves/director/rules.js',
    '/moves/registry.js',
    '/moves/../src/config.js',
    '/moves/cache/something.js',
  ]) {
    const r = await get(server, bad);
    assert.ok([404, 400].includes(r.status), `disallowed path "${bad}" should be rejected, got ${r.status}`);
  }
});

test('/moves/* route: a missing allowed file returns 404, not a 500', async (t) => {
  const server = makeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

  const r = await get(server, '/moves/lib/does-not-exist-ever.js');
  assert.equal(r.status, 404);
});
