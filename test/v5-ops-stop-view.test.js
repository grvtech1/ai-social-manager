// App v5 (UI3 E1): the Stop on the Jobs card, with a made-up app (test/v5-ops-fixtures.mjs). What this proves: a run on Kaggle that waits for its next look
// has its own Stop and no "Cancel job"; the question comes first and one press sends one request, to the run and not to the job; what the card says comes
// from the app's answer; the same run gets no second Stop while the app tidies up; what cannot be stopped says so; a phone is offered no Stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { jobsView } from '../public/v5/features/settings/ops.view.jobs.js';
import { stopLine } from '../public/v5/features/settings/ops.stop.view.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { opsStop as T } from '../public/v5/strings/en.ops-stop.js';
import { standIn, freshState, refusal, HOSTILE } from './v5-ops-fixtures.mjs';

const at = '2026-12-27T01:00:00.000Z';
const job = (id, type, status, payload = {}) => ({ id, type, status, attempts: 1, max_attempts: 3, run_after: at, updated_at: at, last_error: null, result: null, payload });
const JOBS = [
  job('job_clip1', 'aiclips.poll', 'queued', { runId: 'run_clip1' }),
  job('job_voice1', 'voice.poll', 'queued', { runId: 'run_voice1' }),
  job('job_cloud1', 'cloud.poll', 'queued', { batchId: 'batch_1' }),
  job('job_reel1', 'engine.reels', 'running', { mode: 'full' }),
  job('job_take1', 'takes.transcribe', 'running', { takeId: 'take_1' }),
  job('job_take2', 'takes.transcribe', 'queued', { takeId: 'take_2' }),
  job('job_paper1', 'riso.render', 'running', { episodeId: 'rep_1' }),
  job('job_post1', 'publish.post', 'queued', { postId: 'post_1' }),
  job('job_odd1', 'aiclips.poll', 'queued', { runId: `../${HOSTILE}` }),
];

async function open({ rules = {}, phone = false, jobs = JOBS } = {}) {
  const app = standIn({ rules, state: freshState({ jobs: structuredClone(jobs) }) });
  const ctl = createOperationsController({ request: app.request, phone: () => phone, timeZone: 'UTC' });
  await ctl.show();
  app.calls.length = 0;
  const page = () => String(jobsView(ctl.state(), { phone, timeZone: 'UTC' }));
  /** The markup of one job: from its Log button back to the start of its row. */
  const rowOf = (id) => page().split('<li class="ops-job"').find((part) => part.includes(`data-key="${id}"`)) ?? '';
  const sent = () => app.calls.filter(([method]) => method !== 'GET').map(([method, path, body]) => [method, path, body]);
  return { app, ctl, page, rowOf, sent };
}
const CLIPS = 'POST /api/ai-clips/run_clip1/cancel';

test('a run on Kaggle has its own Stop and no "Cancel job"; what cannot be stopped says so; only the job that is itself the work keeps "Cancel job"', async () => {
  const { rowOf, page } = await open();
  for (const [id, label] of [['job_clip1', 'Stop the clips'], ['job_voice1', 'Stop the voice'], ['job_reel1', 'Stop the 3D reel'], ['job_post1', 'Do not post this']]) {
    assert.match(rowOf(id), new RegExp(`data-kind="job-stop"[^>]*data-key="${id}"[^>]*>${label}<`), id);
    assert.doesNotMatch(rowOf(id), /job-cancel/, `${id}: cancelling only the job would leave the run going`);
    assert.doesNotMatch(rowOf(id), /cannot be stopped/, id);
  }
  for (const id of ['job_cloud1', 'job_take1']) {
    assert.match(rowOf(id), /This cannot be stopped\. It ends by itself\./, id);
    assert.doesNotMatch(rowOf(id), /job-stop|job-cancel/, id);
  }
  assert.match(rowOf('job_take2'), /data-kind="job-cancel"/, 'work on this laptop that has not begun can be dropped');
  assert.doesNotMatch(rowOf('job_odd1'), /job-stop|job-cancel/, 'an odd run id gets no button');
  assert.doesNotMatch(page(), /<img/, 'and is never markup');
});

test('a paper reel that is being made says where it is stopped: its own page when this look has it, else the look that does', () => {
  const line = String(stopLine({ id: 'job_a1', type: 'riso.render', phase: 'running', target: 'rep_1' }));
  const words = Object.hasOwn(ROUTES, 'riso') ? `<a href="#/riso/rep_1">${T.screens.riso}</a>` : T.screens.risoOlder;
  assert.equal(line, `<p class="ops-stop">${words}</p>`);
  assert.equal(stopLine({ id: 'job_a1', type: 'riso.render', phase: 'succeeded', target: 'rep_1' }), '', 'a job that has ended says nothing');
});

test('the question comes first; one yes sends one request to the run; the row then says it was stopped, also when its next job has another id', async () => {
  const { app, ctl, page, rowOf, sent } = await open({ rules: { [CLIPS]: { answer: (_body, s) => {
    s.jobs = s.jobs.map((j) => (j.id === 'job_clip1' ? { ...j, id: 'job_clip2' } : j)); // the app looks at the run again at once, to delete its files
    return { id: 'run_clip1', status: 'cancelled', cancellable: false };
  } } } });
  ctl.ask('job-stop', 'job_clip1');
  assert.deepEqual(sent(), [], 'asking sends nothing');
  assert.match(page(), /Stop making these AI clips\?/);
  assert.match(page(), /GPU minutes it has used stay used/);
  await Promise.all([ctl.confirmYes(), ctl.confirmYes()]);
  assert.deepEqual(sent(), [['POST', '/api/ai-clips/run_clip1/cancel', {}]], 'a double press is one request');
  assert.ok(app.calls.some(([m, p]) => m === 'GET' && p === '/api/jobs'), 'the list is read again');
  assert.equal(ctl.state().notes.jobs.text, T.runs.clips.said);
  assert.match(rowOf('job_clip2'), /You stopped this/);
  assert.doesNotMatch(rowOf('job_clip2'), /job-stop|job-cancel/, 'no second Stop for the same run');
  assert.match(rowOf('job_voice1'), /job-stop/, 'the other runs keep theirs');
});

test('a run that has ended meanwhile, an answer that does not say "stopped", and a lost answer are said as what they are', async () => {
  const ended = await open({ rules: { [CLIPS]: { throw: refusal('conflict', 409) } } });
  ended.ctl.ask('job-stop', 'job_clip1');
  await ended.ctl.confirmYes();
  assert.equal(ended.ctl.state().notes.jobs.text, T.nothingLeft);
  const vague = await open({ rules: { [CLIPS]: { answer: { id: 'run_clip1', status: 'running' } } } });
  vague.ctl.ask('job-stop', 'job_clip1');
  await vague.ctl.confirmYes();
  assert.equal(vague.ctl.state().notes.jobs.text, T.unclear);
  assert.match(vague.rowOf('job_clip1'), /job-stop/, 'its Stop stays, because nothing said that it stopped');
  const lost = await open({ rules: { [CLIPS]: { throw: refusal('offline', 0) } } });
  lost.ctl.ask('job-stop', 'job_clip1');
  await lost.ctl.confirmYes();
  assert.match(lost.ctl.state().notes.jobs.text, /may or may not have done this/);
});

test('a post that the app does not take out is not called ended: it may be on its way', async () => {
  const { ctl } = await open({ rules: { 'POST /api/posts/post_1/cancel': { throw: refusal('conflict', 409) } } });
  ctl.ask('job-stop', 'job_post1');
  await ctl.confirmYes();
  assert.equal(ctl.state().notes.jobs.text, T.runs.post.refused);
});

test('a phone is offered no Stop and sends none', async () => {
  const { ctl, page, sent } = await open({ phone: true });
  assert.doesNotMatch(page(), /job-stop|job-cancel/);
  assert.match(page(), /This cannot be stopped/, 'what cannot be stopped is still said');
  ctl.ask('job-stop', 'job_clip1');
  await ctl.confirmYes();
  assert.deepEqual(sent(), []);
});
