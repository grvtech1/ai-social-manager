// The one-job server of the effects render: nothing is answered without the token, for another file or to another host.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startPartServer } from '../src/media/footage-render-server.js';

const SIZE = 16;
const frame = (value) => Buffer.alloc(SIZE, value);

function ask(port, path, { method = 'GET', host = `127.0.0.1:${port}`, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host, ...(body ? { 'content-length': body.length } : {}) }, agent: false }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

test('footage render server: only the token, the listed files, the frame in hand and one fixed body size', async () => {
  const got = [];
  const server = await startPartServer({
    size: SIZE,
    input: (key, n) => (key === 'a' && n === 7 ? frame(9) : null),
    output: async (k, body) => { got.push([k, Buffer.from(body)]); },
    expected: () => 0,
  });
  try {
    const { port, token } = server;
    const at = `/${token}/`;
    assert.equal(server.url, `http://127.0.0.1:${port}${at}`);
    assert.equal((await ask(port, at)).status, 200);
    assert.equal((await ask(port, `${at}page.js`)).status, 200);
    assert.equal((await ask(port, `${at}fx/runtime/index.js`)).status, 200);
    assert.deepEqual((await ask(port, `${at}in/a/7`)).body, frame(9));

    assert.equal((await ask(port, '/')).status, 404, 'no token');
    assert.equal((await ask(port, '/page.js')).status, 404, 'no token');
    assert.equal((await ask(port, `/${'0'.repeat(token.length)}/`)).status, 404, 'another token');
    for (const other of ['in/a/8', 'in/b/7', 'in/a/../a/7', 'fx/index.js', 'fx/runtime/../index.js', 'fx/runtime/%2e%2e/version.js', '../package.json', 'fx/version.js', 'page.js?x=1']) {
      assert.equal((await ask(port, at + other)).status, 404, other);
    }
    assert.equal((await ask(port, at, { host: `localhost:${port}` })).status, 421);
    assert.equal((await ask(port, at, { method: 'PUT' })).status, 405);
    assert.equal((await ask(port, `${at}in/a/7`, { method: 'POST', body: frame(1) })).status, 405);

    assert.equal((await ask(port, `${at}out/0`, { method: 'POST', body: Buffer.alloc(SIZE - 1) })).status, 413, 'short');
    assert.equal((await ask(port, `${at}out/0`, { method: 'POST', body: Buffer.alloc(SIZE + 1) })).status, 413, 'long');
    assert.equal((await ask(port, `${at}out/1`, { method: 'POST', body: frame(2) })).status, 409, 'another frame');
    assert.equal(got.length, 0);
    assert.equal((await ask(port, `${at}out/0`, { method: 'POST', body: frame(3) })).status, 204);
    assert.deepEqual(got, [[0, frame(3)]]);
  } finally {
    await server.close();
  }
});

test('footage render server: the frame before the one being drawn may still arrive, no other', async () => {
  const got = [];
  let drawing = 4;
  const server = await startPartServer({ size: SIZE, input: () => null, output: async (k) => { got.push(k); }, expected: () => drawing });
  try {
    const post = async (k) => (await ask(server.port, `/${server.token}/out/${k}`, { method: 'POST', body: frame(1) })).status;
    assert.deepEqual([await post(2), await post(5)], [409, 409]);
    assert.deepEqual([await post(3), await post(4)], [204, 204]);
    drawing = undefined; // no part is being drawn
    assert.equal(await post(4), 409);
    assert.deepEqual(got, [3, 4]);
  } finally {
    await server.close();
  }
});
