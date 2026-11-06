// R3-PORT-4: stopping a RUNNING engine job. Nothing in the app stops a running job on request: cancelJob refuses one. The route marks
// the job cancelled (its lease is gone); the worker checks its lease every minute, aborts the job's signal when it is gone, and the
// engine runner kills the engine's process tree on that signal. This test runs the REAL worker with a fake handler that, like the
// runner, only ends when the signal aborts, and shows: the signal does abort within one lease check, the "cancelled" row is not
// overwritten by a "failed", and pressing the button again gets a new job started by the same worker.
// No render, no browser, no server. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-engine-reels-cancel-worker.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './engine-reels-world.js';
import { createWorker } from '../src/jobs/worker.js';

const API = '/api/engine-reels';
const until = async (what, fn, rounds = 400) => {
  for (let i = 0; i < rounds; i += 1) { // bounded: about 8 s at most
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out waiting for ${what}`);
};

test('cancel a running job: the real worker aborts its signal at the next lease check, keeps the row "cancelled", and runs the next press', async (t) => {
  const w = world(t);
  const runs = [];
  const handlers = {
    'engine.reels': (payload, ctx) => new Promise((resolve, reject) => {
      const run = { id: ctx.job.id, aborted: false };
      runs.push(run);
      ctx.signal.addEventListener('abort', () => { run.aborted = true; reject(ctx.signal.reason); }, { once: true });
    }),
  };
  const quiet = { info() {}, warn() {}, error() {} };
  const worker = createWorker({ db: w.db, handlers, log: quiet });
  t.mock.timers.enable({ apis: ['setInterval'] }); // the worker's lease check (every 60 s)
  t.after(async () => { await worker.stop(5000); });

  const first = (await w.call('POST', `${API}/preview`, w.body)).json.data.job;
  worker.start();
  await until('the first job to start', () => runs.length === 1);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', first.id).status, 'running');

  const c = await w.call('POST', `${API}/jobs/${first.id}/cancel`, {});
  assert.equal(c.status, 200);
  assert.equal(c.json.data.stopping, true);
  assert.equal(runs[0].aborted, false, 'the render keeps going until the worker looks at the lease');
  t.mock.timers.tick(60_000);
  await until('the signal to abort', () => runs[0].aborted);
  await until('the worker to be free', () => worker.status().current === null);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', first.id).status, 'cancelled', 'a cancelled job is not turned into a failed one');

  const again = await w.call('POST', `${API}/preview`, w.body);
  assert.equal(again.status, 202);
  await until('the second job to start', () => runs.length === 2);
  assert.equal(runs[1].id, again.json.data.job.id);
  assert.notEqual(runs[1].id, first.id);

  // leave nothing running: stop the second job the same way, then the worker
  assert.equal((await w.call('POST', `${API}/jobs/${runs[1].id}/cancel`, {})).status, 200);
  t.mock.timers.tick(60_000);
  await until('the second signal to abort', () => runs[1].aborted);
  await until('the worker to be free', () => worker.status().current === null);
});
