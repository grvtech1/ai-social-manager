// The laptop does not fall asleep by itself while a post is sent or a video is made, and may again right after. The helper process and the
// clock are faked: nothing is started on this computer.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { freshDb } from './helpers.js';
import { createKeepAwake, AWAKE_JOB_TYPES } from '../src/core/keep-awake.js';
import { createWorker } from '../src/jobs/worker.js';
import { createWorkerWithPublishLane } from '../src/jobs/publish-lane.js';
import { enqueue, getJob } from '../src/jobs/queue.js';

const QUIET = { info() {}, warn() {}, error() {} };

/** A stand-in for spawn: keeps every started helper, with whether its input was closed and whether it was killed. */
function helpers() {
  const started = [];
  const spawnImpl = (command, args, options) => {
    const child = Object.assign(new EventEmitter(), { command, args, options, closed: 0, killed: 0 });
    child.stdin = Object.assign(new EventEmitter(), { end: () => { child.closed += 1; } });
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed += 1; };
    started.push(child);
    return child;
  };
  return { started, spawnImpl };
}
function keeper(more = {}) {
  const { started, spawnImpl } = helpers();
  const warned = [];
  const hold = createKeepAwake({ log: { ...QUIET, warn: (message, data) => warned.push({ message, ...data }) }, platform: 'win32', spawnImpl, ...more });
  return { hold, started, warned };
}

test('only a job that sends a post or makes a video holds the laptop awake', () => {
  const { hold, started } = keeper();
  for (const type of ['publish.post', 'imagepost.publish', 'imagepost.publish_facebook', 'content.render', 'reels.render', 'engine.reels', 'riso.render', 'editor.delivery', 'takes.join']) {
    assert.equal(typeof hold(type), 'function', type);
  }
  const held = started.length;
  // only asking a server is not work on this laptop: it may sleep between two polls
  for (const type of ['research.run', 'publish.verify', 'publish.reconcile', 'community.fetch', 'ops.backup', 'content.script', 'noop',
    'cloud.poll', 'voice.dispatch', 'voice.poll', 'riso.voice.dispatch', 'riso.voice.poll', 'riso.voice.collect', 'aiclips.poll', 'veo.poll']) assert.equal(hold(type), null, type);
  assert.equal(started.length, held, 'nothing was started for them');
  assert.equal(new Set(AWAKE_JOB_TYPES).size, AWAKE_JOB_TYPES.length);
});

test('long voice, riso and clip work on this laptop is held too', () => {
  const { hold } = keeper();
  for (const type of ['takes.transcribe', 'takes.face', 'screen.analyze', 'editor.range-draft', 'editor.window-preview', 'riso.timeline', 'riso.stills', 'riso.from_content', 'riso.pick', 'riso.gate']) {
    assert.equal(typeof hold(type), 'function', type);
  }
});

test('the helper asks Windows to stay awake and then only waits for its input to close: no setting, no admin right', () => {
  const { hold, started } = keeper();
  hold('publish.post');
  const [child] = started;
  assert.equal(child.command, 'powershell.exe');
  assert.equal(child.options.windowsHide, true);
  const script = Buffer.from(child.args[child.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  assert.match(script, /SetThreadExecutionState\(\[uint32\]2147483649\)/, 'ES_CONTINUOUS | ES_SYSTEM_REQUIRED');
  assert.match(script.trim().split('\n').at(-1), /\[Console\]::In\.ReadToEnd\(\)/, 'it ends when the app closes its input, or dies');
  assert.doesNotMatch(`${script} ${child.args.join(' ')}`, /powercfg|RunAs|Set-ItemProperty|Start-Process/i);
});

test('the job over: the helper\'s input is closed at once, and one that does not end is ended', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hold, started, warned } = keeper();
  const release = hold('content.render');
  assert.equal(started[0].closed, 0, 'held while the job runs');
  release();
  release();
  assert.equal(started[0].closed, 1);
  t.mock.timers.tick(10_000);
  assert.equal(started[0].killed, 1);

  const again = hold('content.render');
  again();
  started[1].emit('exit', 0);
  t.mock.timers.tick(10_000);
  assert.equal(started[1].killed, 0, 'it had ended by itself');
  assert.deepEqual(warned, []);
});

test('a helper that cannot start: one line in the log, and the job goes on', () => {
  const refused = keeper({ spawnImpl: () => { throw new Error('spawn EPERM'); } });
  assert.equal(refused.hold('publish.post'), null);
  assert.equal(refused.warned.length, 1);
  assert.match(refused.warned[0].why, /EPERM/);

  const { hold, started, warned } = keeper();
  const release = hold('publish.post');
  started[0].emit('error', new Error('spawn powershell.exe ENOENT'));
  started[0].emit('exit', -4058);
  assert.equal(warned.length, 1);
  release();

  hold('publish.post');
  started[1].stderr.emit('data', 'Add-Type : not allowed here');
  started[1].emit('exit', 1);
  assert.equal(warned.length, 2);
  assert.match(warned[1].why, /code 1.*not allowed here/);
  assert.match(warned[1].message, /the job goes on/);
});

test('a helper that comes without its pipes (Windows out of file handles): nothing is held, one line, and its later error is caught', () => {
  const made = [];
  let ended = 0;
  // what Node gives back then: a child with no stdin and no stderr, whose `error` comes afterwards
  const bare = keeper({ spawnImpl: () => { const child = new EventEmitter(); made.push(child); return child; } });
  assert.equal(bare.hold('publish.post'), null);
  assert.doesNotThrow(() => made[0].emit('error', new Error('spawn powershell.exe EMFILE')), 'an unheard error would end the app');
  assert.equal(bare.warned.length, 1);
  assert.match(bare.warned[0].message, /the job goes on/);

  // with an input but no error stream: the input is closed, so that helper does not wait for ever
  const half = keeper({ spawnImpl: () => Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { end: () => { ended += 1; } }) }) });
  assert.equal(half.hold('publish.post'), null);
  assert.equal(ended, 1);
  assert.equal(half.warned.length, 1);
});

test('the test suite starts no real PowerShell, also in a test that runs the whole app', () => {
  assert.equal(process.env.ASM_NO_KEEP_AWAKE, '1', 'test/env.mjs sets it');
  assert.equal(createKeepAwake({ log: QUIET, platform: 'win32' })('publish.post'), null);
});

test('off Windows nothing is started', () => {
  const { hold, started } = keeper({ platform: 'linux' });
  assert.equal(hold('publish.post'), null);
  assert.equal(started.length, 0);
});

async function until(check) {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
}
const recorder = () => {
  const events = [];
  return { events, keepAwake: (type) => { events.push(`hold ${type}`); return () => events.push(`let go ${type}`); } };
};

test('the worker holds for the length of the job, and lets go also when the job fails', async () => {
  const db = freshDb('awake-worker');
  const { events, keepAwake } = recorder();
  const handlers = { 'content.render': async () => { events.push('run'); }, 'reels.render': async () => { events.push('run'); throw new Error('broke'); } };
  const good = enqueue(db, { type: 'content.render' });
  const bad = enqueue(db, { type: 'reels.render', maxAttempts: 1 });
  const worker = createWorker({ db, handlers, log: QUIET, keepAwake, wait: () => new Promise((r) => setTimeout(r, 5)) });
  worker.start();
  await until(() => getJob(db, good.id).status === 'succeeded' && getJob(db, bad.id).status === 'failed');
  await worker.stop();
  assert.deepEqual(events, ['hold content.render', 'run', 'let go content.render', 'hold reels.render', 'run', 'let go reels.render']);
});

test('a job that does not end at its time limit no longer keeps the laptop awake', async () => {
  const db = freshDb('awake-limit');
  const { events, keepAwake } = recorder();
  let end;
  const handlers = { 'content.render': () => new Promise((resolve) => { end = resolve; }) }; // hears no stop signal
  enqueue(db, { type: 'content.render', maxAttempts: 1 });
  const worker = createWorker({ db, handlers, log: QUIET, keepAwake, maxRunMs: () => 20, wait: () => new Promise((r) => setTimeout(r, 5)) });
  worker.start();
  await until(() => events.includes('let go content.render'));
  const before = [...events];
  end();
  await worker.stop();
  assert.deepEqual(before, ['hold content.render', 'let go content.render'], 'let go while the job still hung');
});

test('the publishing lane holds too', async () => {
  const db = freshDb('awake-lane');
  const { events, keepAwake } = recorder();
  const job = enqueue(db, { type: 'publish.post', payload: { postId: 'post_x' } });
  const worker = createWorkerWithPublishLane({ db, handlers: { 'publish.post': async () => {} }, log: QUIET, keepAwake });
  worker.start();
  await until(() => getJob(db, job.id).status === 'succeeded');
  await worker.stop(100);
  assert.deepEqual(events, ['hold publish.post', 'let go publish.post']);
});

test('the app gives its workers the real keeper, and every job type it names exists', () => {
  const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
  assert.match(read('../src/server.js'), /createWorkerWithPublishLane\(\{[^}]*keepAwake: createKeepAwake\(\{ log: /);
  const handlers = `${read('../src/jobs/handlers.js')}${read('../src/cloud/veo/runtime.js')}`;
  for (const type of AWAKE_JOB_TYPES) assert.ok(handlers.includes(`'${type}':`), `${type} has a handler`);
});
