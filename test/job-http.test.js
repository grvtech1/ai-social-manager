import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { withJobContext } from '../src/core/job-context.js';
import { request } from '../src/publishing/http.js';

test('job cancellation interrupts a platform response body and records an uncertain POST outcome', async () => {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('job deadline')), 200);
  try {
    await assert.rejects(withJobContext({ active: true, signal: controller.signal, ownsLease: () => true },
      () => request(`http://127.0.0.1:${server.address().port}`, { method: 'POST' })),
    err => err.details?.uncertain === true);
  } finally { clearTimeout(timer); server.closeAllConnections(); await new Promise(r => server.close(r)); }
});
