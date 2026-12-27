// App v5 (UI3 E1): how each background job is stopped. What this proves: every type of job the app can run (the real keys of createHandlers, and the
// four of Veo) has a decided answer, so a new type cannot be forgotten; "Cancel job" is offered only where the app's own job list really ends the work
// (asked of the real queue); a run on Kaggle, a 3D render and a planned post get the address of their own stop, which exists in the app; an odd id never
// gets into an address. Nothing here starts, stops or reaches anything: the database is a throwaway one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { freshDb } from './helpers.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { cancelJob, enqueue, getJob } from '../src/jobs/queue.js';
import { stopOf, cancelsJob, stopPlan, didStop, RUN_KEYS } from '../public/v5/features/settings/ops.stop.model.js';
import { opsStop as T } from '../public/v5/strings/en.ops-stop.js';

const src = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

/** Every type of job, with what may be done [while it waits, while it runs]. A type that is new in the app has to be added here, and in the Map. */
const LOCAL = ['cancel job', 'ends'];
const ENDS = ['ends', 'ends'];
const EXPECTED = new Map([
  ...['noop', 'research.run', 'research.youtube', 'research.trending', 'research.revisit', 'research.recap', 'ideas.refill', 'ai.compare', 'learning.update',
    'content.stock_autopick', 'content.storyboard', 'content.scene', 'content.script', 'content.preview', 'content.render', 'content.edit_chat', 'content.edit_propose', 'content.fb_version', 'content.qc', 'content.covers',
    'takes.from_recording', 'takes.transcribe', 'takes.face', 'takes.plan', 'takes.join', 'screen.analyze', 'editor.range', 'editor.first-edit', 'editor.range-draft', 'editor.window-preview', 'editor.delivery', 'reels.render', 'shot.render',
    'imagepost.make', 'imagepost.publish', 'imagepost.publish_facebook', 'imagepost.import_check', 'imagepost.autodraft', 'publish.reconcile', 'publish.verify',
    'analytics.collect', 'analytics.tracked_refresh', 'analytics.numbers_reminder', 'brief.daily', 'experiments.analyze', 'report.weekly', 'community.fetch', 'community.send_reply', 'community.keyword_dm',
    'ops.backup', 'ops.prune', 'export.weekly_bundle', 'accounts.refresh', 'planning.autodraft',
    'riso.file', 'riso.timeline', 'riso.stills', 'riso.from_content', 'riso.pick', 'riso.gate', 'riso.cleanup'].map((type) => [type, LOCAL]),
  ['aiclips.dispatch', ['clips', 'clips']], ['aiclips.poll', ['clips', 'clips']],
  ['voice.transliterate', ['voice', 'voice']], ['voice.dispatch', ['voice', 'voice']], ['voice.poll', ['voice', 'voice']], ['voice.candidates.join', ENDS],
  ['riso.voice.dispatch', ['risoVoice', 'risoVoice']], ['riso.voice.poll', ['risoVoice', 'risoVoice']], ['riso.voice.collect', ['risoVoice', 'risoVoice']],
  ['engine.reels', ['reel', 'reel']],
  ['riso.render', ['cancel job', 'riso']],
  ['publish.post', ['post', 'ends']],
  ['cloud.dispatch', ENDS], ['cloud.poll', ENDS], ['fullai.next', ENDS],
  ['veo.submit', ['veo', 'veo']], ['veo.poll', ['veo', 'veo']], ['veo.import', ['veo', 'veo']], ['veo.assemble', ['veo', 'veo']],
]);

const veoTypes = [...src('cloud/veo/runtime.js').matchAll(/^ {4}'(veo\.[a-z_]+)': async/gm)].map((m) => m[1]);
const veoRuntime = { handlers: Object.fromEntries(veoTypes.map((type) => [type, () => null])) };
const appTypes = Object.keys(createHandlers({ db: null, secrets: null, getSettings: () => ({}), veoRuntime }));

const row = (type, phase, over = {}) => ({ id: 'job_a1', type, phase, target: 'run_a1', ...over });
/** What the list offers for a type in a phase, in one word. */
const offer = (type, phase) => {
  if (cancelsJob(type, phase)) return 'cancel job';
  const stop = stopOf(row(type, phase));
  return stop ? stop.run ?? stop.screen ?? stop.way : null;
};

test('every type of job the app can run has a decided way to stop it, waiting and running: a new type fails here until somebody decides', () => {
  assert.equal(veoTypes.length, 4, 'the four Veo types are read from their own file');
  assert.ok(appTypes.length > 70, `the app's own list is read (${appTypes.length})`);
  assert.deepEqual([...appTypes].sort(), [...EXPECTED.keys()].sort(), 'the app and this list name the same types');
  for (const [type, [waits, runs]] of EXPECTED) {
    assert.equal(offer(type, 'queued'), waits, `${type}, waiting`);
    assert.equal(offer(type, 'running'), runs, `${type}, running`);
  }
});

test('the real queue agrees: where the list says "Cancel job" the app cancels a waiting job, and where the app refuses the list does not offer it', async () => {
  const db = await freshDb();
  try {
    for (const type of appTypes) {
      for (const phase of ['queued', 'paused', 'failed']) {
        const job = enqueue(db, { type, payload: { runId: 'run_a1', n: phase }, idempotencyKey: `t:${type}:${phase}` });
        if (phase !== 'queued') db.run('UPDATE jobs SET status = ? WHERE id = ?', phase, job.id);
        let refused = false;
        try { cancelJob(db, job.id); } catch { refused = true; }
        if (cancelsJob(type, phase)) assert.equal(refused, false, `${type} (${phase}): offered, so the app has to do it`);
        if (refused) {
          assert.equal(cancelsJob(type, phase), false, `${type} (${phase}): refused by the app, so it is not offered`);
          assert.equal(getJob(db, job.id).status, phase);
        }
      }
    }
  } finally { db.close(); }
});

test('a run on Kaggle, a 3D render and a planned post get the address of their own stop, with a checked id, and the app has that address', () => {
  const pathOf = (type, over) => stopPlan(row(type, 'queued', over))?.request;
  assert.deepEqual(pathOf('aiclips.poll'), { method: 'POST', path: '/api/ai-clips/run_a1/cancel', body: {} });
  assert.deepEqual(pathOf('voice.dispatch'), { method: 'POST', path: '/api/voice-runs/run_a1/cancel', body: {} });
  assert.deepEqual(pathOf('riso.voice.poll'), { method: 'POST', path: '/api/riso/voice/run_a1/cancel', body: {} });
  assert.deepEqual(pathOf('engine.reels', { target: null }), { method: 'POST', path: '/api/engine-reels/jobs/job_a1/cancel', body: {} }, 'a 3D render is stopped by its job');
  assert.deepEqual(pathOf('publish.post'), { method: 'POST', path: '/api/posts/run_a1/cancel', body: {} });
  const routes = readdirSync(new URL('../src/web/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => src(`web/${f}`)).join('\n');
  for (const known of ["'/api/ai-clips/:runId/cancel'", "'/api/voice-runs/:id/cancel'", "'/api/riso/voice/:runId/cancel'", '`${API_BASE}/jobs/:id/cancel`', "'/api/posts/:id/cancel'"]) assert.ok(routes.includes(`router.post(${known}`), known);
});

test('without a known run nothing is offered, and nothing is offered for a job that has ended', () => {
  for (const type of ['aiclips.poll', 'voice.poll', 'riso.voice.poll', 'publish.post']) {
    assert.equal(stopOf(row(type, 'queued', { target: null })), null, `${type}: the app did not say which run`);
    assert.equal(stopPlan(row(type, 'queued', { target: null })), null);
  }
  assert.equal(stopOf(row('engine.reels', 'running', { id: null })), null);
  for (const phase of ['succeeded', 'cancelled', 'failed', 'unknown']) for (const type of appTypes) assert.equal(stopOf(row(type, phase)), null, `${type}, ${phase}`);
  for (const type of ['aiclips.poll', 'content.render']) assert.equal(cancelsJob(type, 'running'), false, 'a running job is never "cancelled" from the list');
  for (const odd of [null, undefined, {}, { type: 5 }]) { assert.equal(stopOf(odd), null); assert.equal(stopPlan(odd), null); }
});

test('a parked run can still be stopped, and a type nobody knows yet claims nothing', () => {
  assert.equal(offer('aiclips.poll', 'paused'), 'clips');
  assert.equal(offer('engine.reels', 'paused'), 'reel');
  assert.equal(offer('cloud.poll', 'paused'), null, 'a parked job does not "end by itself", so nothing is said');
  assert.equal(offer('new.thing', 'running'), null);
  assert.equal(offer('new.thing', 'queued'), 'cancel job', 'as before: the app itself refuses what it must not cancel');
  assert.equal(offer('constructor', 'running'), null);
});

test('every question says what it touches, what happens and how to say no; only a stop the app confirms counts as one', () => {
  for (const [type, phase] of [['aiclips.poll', 'queued'], ['voice.poll', 'queued'], ['riso.voice.poll', 'queued'], ['engine.reels', 'running'], ['publish.post', 'queued']]) {
    const plan = stopPlan(row(type, phase));
    for (const part of ['title', 'scope', 'effect', 'confirmLabel', 'cancelLabel']) assert.ok(plan[part]?.length > 6, `${type}: ${part}`);
    assert.deepEqual([plan.part, plan.danger, plan.reread], ['jobs', true, ['jobs']]);
  }
  assert.match(stopPlan(row('aiclips.poll', 'queued')).effect, /GPU minutes/, 'what it has cost stays said');
  for (const run of ['clips', 'voice', 'risoVoice']) {
    assert.equal(didStop(run, { status: 'cancelled' }), true);
    for (const odd of [{ status: 'running' }, {}, null, 'cancelled']) assert.equal(didStop(run, odd), false, run);
  }
  assert.equal(didStop('reel', { stopping: true, job: { status: 'running' } }), true);
  assert.equal(didStop('reel', { stopping: false, job: { status: 'cancelled' } }), true);
  assert.equal(didStop('reel', { stopping: false, job: { status: 'running' } }), false);
  assert.equal(didStop('post', { state: 'cancelled' }), true);
  assert.equal(didStop('post', { state: 'scheduled' }), false);
  assert.equal(didStop('nope', { status: 'cancelled' }), false);
  assert.deepEqual(Object.keys(T.runs).sort(), [...RUN_KEYS].sort(), 'each kind of run has its own words');
});
