// R3-PORT-4: stopping a RUNNING engine job. The cancel route asks the REAL worker (worker.requestCancel) to stop the job: the job's
// signal aborts at once, the engine runner kills the engine's process tree, and the row becomes "cancelled" only when the handler has
// really ended (so the job stays fenced to its own worker until the tree is gone, and nothing writes to a job that lost its lease).
//
// The first test uses a fake handler that, like the runner, only ends when the signal aborts. The second is the regression test for the
// crash found in the p4 review: the real worker, the real runner, the real cancel route and a fake engine that prints a progress line
// every 300 ms. Before the fix the route dropped the job's lease without aborting its signal; the next progress line was written to
// the job log, the database fence threw inside the engine's stdout listener, and that was an uncaught exception: the app exited.
// No render, no browser, no server. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-engine-reels-cancel-worker.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world } from './engine-reels-world.js';
import { createWorker } from '../src/jobs/worker.js';
import { runEngine } from '../src/reels/engine-runner.js';
import { resolveEngineConfig } from '../src/reels/engine-config.js';

const API = '/api/engine-reels';
const until = async (what, fn, rounds = 400) => {
  for (let i = 0; i < rounds; i += 1) { // bounded: about 8 s at most
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out waiting for ${what}`);
};
const quiet = { info() {}, warn() {}, error() {} };
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

test('cancel a running job: the real worker aborts the signal AT ONCE, keeps the row running until the handler ended, then "cancelled"; the next press runs', async (t) => {
  const w = world(t);
  const runs = [];
  const handlers = {
    'engine.reels': (payload, ctx) => new Promise((resolve, reject) => {
      const run = { id: ctx.job.id, aborted: false };
      runs.push(run);
      // a handler that never ends would keep the worker's 90 minute timer (and this test process) alive: end it after 8 s whatever happens
      const safety = setTimeout(() => reject(new Error('the test ended without a cancel')), 8000);
      // like the runner: it needs a moment after the abort (the tree is being killed) before it settles
      ctx.signal.addEventListener('abort', () => { run.aborted = true; clearTimeout(safety); setTimeout(() => reject(ctx.signal.reason), 150); }, { once: true });
    }),
  };
  w.worker = createWorker({ db: w.db, handlers, log: quiet });
  t.after(async () => { await w.worker.stop(5000); });

  const first = (await w.call('POST', `${API}/preview`, w.body)).json.data.job;
  w.worker.start();
  await until('the first job to start', () => runs.length === 1);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', first.id).status, 'running');

  const c = await w.call('POST', `${API}/jobs/${first.id}/cancel`, {});
  assert.equal(c.status, 200);
  assert.equal(c.json.data.stopping, true);
  assert.equal(runs[0].aborted, true, 'the signal is aborted by the cancel itself, not at the next minute check of the worker');
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', first.id).status, 'running', 'the row is still the job\'s own until the handler has ended');
  await until('the worker to be free', () => w.worker.status().current === null);
  const row = w.db.get('SELECT status, lease_owner, last_error FROM jobs WHERE id = ?', first.id);
  assert.equal(row.status, 'cancelled', 'a cancelled job is not turned into a failed one');
  assert.equal(row.lease_owner, null);
  assert.equal(row.last_error, 'Stopped by you');

  const again = await w.call('POST', `${API}/preview`, w.body);
  assert.equal(again.status, 202);
  await until('the second job to start', () => runs.length === 2);
  assert.equal(runs[1].id, again.json.data.job.id);
  assert.notEqual(runs[1].id, first.id);

  // pressing Stop twice is harmless; leave nothing running
  assert.equal((await w.call('POST', `${API}/jobs/${runs[1].id}/cancel`, {})).status, 200);
  assert.equal((await w.call('POST', `${API}/jobs/${runs[1].id}/cancel`, {})).status, 200);
  await until('the worker to be free', () => w.worker.status().current === null);
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', runs[1].id).status, 'cancelled');
  assert.equal((await w.call('POST', `${API}/jobs/${runs[1].id}/cancel`, {})).status, 409, 'a finished job cannot be stopped again');
});

test('cancel a running job while the REAL runner reads progress lines every 300 ms: no uncaught exception (the app must not exit), the engine process is gone', async (t) => {
  const w = world(t);
  const crashes = [];
  const onCrash = (e) => crashes.push(`${e?.code}: ${e?.message}`);
  process.prependListener('uncaughtException', onCrash);
  t.after(() => process.removeListener('uncaughtException', onCrash));

  const engineDir = path.join(w.base, 'fake-engine');
  fs.mkdirSync(engineDir);
  const pidFile = path.join(w.base, 'engine.pid');
  fs.writeFileSync(path.join(engineDir, 'render.mjs'), [
    "import fs from 'node:fs';",
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
    "console.log('render bijli: 0 cached, 50 to render');",
    'let k = 0;',
    "setInterval(() => { k += 1; console.log(`w${k} [A] 30 frames in 1.0 s = 30 fps`); }, 300);",
  ].join('\n'));
  t.after(() => {
    try {
      process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL');
    } catch { /* gone, or never started */ }
  });

  const config = resolveEngineConfig({ settings: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 1000, cacheMaxMB: 400, lockWaitMinutes: 5 }, tools: { reelEngineScratchDir: w.scratch }, env: {} });
  const handlers = {
    'engine.reels': (payload, ctx) => runEngine({ tool: 'render', specFile: payload.specFile, reelId: 'bijli-abcdef', options: { dryRun: true }, config, timeoutMs: 12_000, signal: ctx.signal, log: ctx.log, engineDir }),
  };
  w.worker = createWorker({ db: w.db, handlers, log: quiet });
  t.after(async () => { await w.worker.stop(5000); });

  const job = (await w.call('POST', `${API}/preview`, w.body)).json.data.job;
  w.worker.start();
  await until('two progress events', () => w.db.get('SELECT COUNT(*) n FROM job_events WHERE job_id = ? AND message LIKE ?', job.id, 'Window%').n >= 1, 600);
  const c = await w.call('POST', `${API}/jobs/${job.id}/cancel`, {});
  assert.equal(c.status, 200, JSON.stringify(c.json));
  await new Promise((r) => setTimeout(r, 1500)); // five more progress lines would arrive in this time
  await until('the worker to be free', () => w.worker.status().current === null, 600);
  assert.deepEqual(crashes, [], 'an uncaught exception in the app would end the process');
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'cancelled');
  assert.equal(alive(Number(fs.readFileSync(pidFile, 'utf8'))), false, 'the engine process is gone when the job has ended');
});
