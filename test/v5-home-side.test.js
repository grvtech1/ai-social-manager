// App v5 Home: the side column and the posting line. Only what the app really knows: no made-up number, and "on" only when all of it runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { workingOn, lastDays, withJobs } from '../public/v5/features/home/side.model.js';
import { postingState, signInState } from '../public/v5/features/home/status.model.js';
import { workingView } from '../public/v5/features/home/side.view.js';
import { home as W } from '../public/v5/strings/en.home.js';
import { readOps } from '../public/v5/features/settings/safety.model.js';

const now = Date.parse('2026-12-23T10:00:00Z');
const job = (id, type, status = 'running') => ({ id: `${id}-${type}`, type, status, payload: { contentId: id } });
const videos = (...jobs) => buildVideos({ items: [...new Set(jobs.map((j) => j.payload.contentId))].map((id) => ({ id, title: `Clip ${id}`, state: 'scripted' })), jobs });
const row = (id, platform, views, days, over = {}) => ({ contentId: id, title: `Clip ${id}`, platform, publishedAt: new Date(now - days * 86_400_000).toISOString(), raw: { views }, latest: null, ...over });

test('working on: one row per video being made, with what is running; waiting and paused say so; a planned post is not work', () => {
  const list = workingOn(videos(
    job('a', 'content.script'), job('b', 'voice.candidates.join'), job('c', 'content.render'), job('c', 'content.qc', 'queued'), job('d', 'content.render', 'queued'),
    job('e', 'content.render', 'paused'), job('f', 'publish.youtube', 'queued'), job('g', 'content.qc'), job('h', 'content.storyboard'),
  ));
  assert.deepEqual(list.map((r) => `${r.id} ${r.doing}`), ['a script', 'b voice', 'c video', 'd queued', 'e paused', 'g check', 'h plan']);
  assert.deepEqual(workingOn([]), []);
});

// The payloads the app really queues (src/jobs, src/cloud, src/content/full-ai.js): a run or a batch has no video id.
const active = (type, payload = {}, status = 'running') => ({ id: `job-${type}`, type, status, contentId: payload.contentId ?? null });

test('working on: the real step of a recording is named, not "Working on it"', () => {
  const said = (type) => { const list = workingOn(videos(job('a', type))); return String(workingView(list)).match(/<span>([^<]*)<\/span>/)[1]; };
  assert.deepEqual(['takes.join', 'content.render', 'takes.transcribe', 'content.preview', 'editor.window-preview', 'takes.plan', 'takes.from_recording', 'content.storyboard', 'editor.first-edit'].map(said), [
    'Joining your takes', 'Making the video', 'Writing down what you say', 'Making a quick preview', 'Making a quick preview', 'Choosing your best takes', 'Getting your recording ready', 'Planning the pictures', 'Making the first edit',
  ]);
  assert.match(String(workingView(workingOn([], [active('aiclips.poll')]))), /<span>Making the AI clips</);
});

test('working on: the reel engines and the full AI step of a video are its own work', () => {
  const [a, b] = ['a', 'b'].map((id) => videos(job(id, 'publish.post'))[0]);
  const list = workingOn([a, b], [active('engine.reels', { projectDir: 'x', specFile: 'y', contentId: 'a' }), active('fullai.next', { contentId: 'b', step: 'voice_done' })]);
  assert.deepEqual(list.map((r) => `${r.id} ${r.doing}`), ['a video', 'b other']);
});

test('working on: a making job without a video is one general row, so "Nothing right now" is never said while one is active', () => {
  const general = [
    ['voice.transliterate', { runId: 'r' }], ['voice.dispatch', { runId: 'r' }], ['voice.poll', { runId: 'r' }], ['cloud.dispatch', { batchId: 'b' }], ['cloud.poll', { batchId: 'b' }],
    ['aiclips.dispatch', { runId: 'r' }], ['aiclips.poll', { runId: 'r' }], ['engine.reels', { projectDir: 'x', specFile: 'y' }], ['reels.render', { projectDir: 'x' }],
    ['content.fb_version', { renderId: 'r' }], ['content.covers', { renderId: 'r' }], ['shot.render', {}], ['imagepost.make', { postId: 'p' }],
  ];
  for (const [type, payload] of general) {
    const list = workingOn([], [active(type, payload)]);
    assert.equal(list.length, 1, type);
    assert.equal(list[0].id, '');
    const said = String(workingView(list)).replace(/<[^>]*>/g, ' ');
    assert.ok(said.includes(W.working.title) && !/undefined/.test(said), type);
  }
  assert.deepEqual(workingOn([], [active('voice.dispatch'), active('voice.poll', {}, 'queued'), active('cloud.poll', {}, 'queued')]).map((r) => `${r.what} ${r.doing}`), ['voice voice', 'video video'], 'one row for each kind of work');
  assert.equal(workingOn([], [active('cloud.dispatch', {}, 'queued')])[0].doing, 'queued');
  assert.equal(workingOn([], [active('content.render', { contentId: 'gone' })]).length, 1, 'a video that is not in the list');
  for (const type of ['publish.post', 'publish.verify', 'analytics.collect', 'imagepost.publish', 'community.fetch', 'ops.backup', 'riso.cleanup']) assert.deepEqual(workingOn([], [active(type)]), [], type);
});

test('working on: the row of a video leads to Check, where he reads how far it is; work that names no video leads nowhere', () => {
  assert.match(String(workingView(workingOn(videos(job('a', 'takes.join'))))), /<li><a href="#\/review\/a" data-focus="work:a"><b>Clip a<\/b><span>Joining your takes<\/span><\/a><\/li>/);
  assert.doesNotMatch(String(workingView(workingOn([], [active('voice.poll')]))), /<a /);
});

test('the lists read the jobs of now: one that has just begun counts at once, one that has just ended until the videos are read again', () => {
  const [old] = videos(job('a', 'takes.join'));
  const now = (...jobs) => withJobs([old], jobs)[0].jobs.map((j) => `${j.type} ${j.status}`);
  assert.deepEqual(now({ ...active('content.render', { contentId: 'a' }, 'queued') }), ['takes.join running', 'content.render queued']);
  assert.deepEqual(now({ id: old.jobs[0].id, type: 'takes.join', status: 'paused', contentId: 'a' }), ['takes.join paused'], 'the same job, as it is now');
  assert.deepEqual(now(active('content.render', { contentId: 'b' })), ['takes.join running'], 'the job of another video');
  assert.equal(withJobs([old], undefined)[0], old, 'the poller has no answer yet');
});

test('working on: when the app cannot be read, an empty list is not "nothing"', () => {
  assert.ok(String(workingView([], '', { offline: true })).includes(W.working.unknown));
  // Polish round (27 Dec): "Nothing right now." is gone. Nothing running and nothing wrong draws no sheet.
  assert.equal(String(workingView([])), '');
  assert.match(String(workingView([], 'Background work is not running.')), /Background work is not running\./);
});

test('last 7 days: the views of the posts of the week, the best video over its platforms, older posts left out', () => {
  const got = lastDays([row('a', 'youtube', 100, 1), row('a', 'instagram', 250, 1), row('b', 'instagram', 300, 3), row('old', 'youtube', 9999, 8)], now);
  assert.deepEqual({ ...got, best: { ...got.best } }, { posts: 3, measured: 3, views: 650, best: { id: 'a', title: 'Clip a', views: 350 } });
});

test('last 7 days: a post without a number is counted as one without a number, never as 0 views; no posts is no posts', () => {
  const got = lastDays([row('a', 'youtube', null, 1), row('b', 'youtube', 40, 2)], now);
  assert.deepEqual([got.posts, got.measured, got.views, got.best.id], [2, 1, 40, 'b']);
  const none = lastDays([row('a', 'youtube', null, 1)], now);
  assert.deepEqual([none.posts, none.measured, none.best], [1, 0, null]);
  assert.deepEqual({ ...lastDays([], now) }, { posts: 0, measured: 0, views: 0, best: null });
  assert.equal(lastDays([row('a', 'youtube', 0, 1)], now).best, null, 'nothing is best with no views');
});

const ops = ({ stop = false, paused = {}, worker = { running: true, health: { ok: true } } } = {}) => readOps({
  ops: { emergencyStop: stop, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } }, worker,
});
const at = (o, mode = 'publish_approved', phase = 'ready', over = {}) => postingState({ phase, ops: o }, { mode, signIn: 'ok', offline: false, ...over });

test('posting is on only in a mode that posts by itself, with nothing stopped, paused or broken', () => {
  assert.equal(at(ops()), 'on');
  assert.equal(at(ops(), 'auto'), 'on');
  assert.equal(at(ops(), 'export_only'), 'manual');
  assert.equal(at(ops({ paused: { publishing: true } })), 'paused');
  assert.equal(at(ops({ paused: { worker: true } })), 'paused');
  assert.equal(at(ops({ paused: { scheduler: true, paidGeneration: true } })), 'on', 'these hold no posts');
  assert.equal(at(ops({ worker: { running: false } })), 'check');
  assert.equal(at(ops({ worker: { running: true, health: { ok: false } } })), 'check');
  assert.equal(at(ops({ worker: null })), 'check', 'the app did not say it runs');
});

test('a stop is said whatever the mode; what could not be read is unknown, never on', () => {
  for (const mode of ['publish_approved', 'export_only', undefined, null]) assert.equal(at(ops({ stop: true }), mode, 'ready', { signIn: undefined, offline: true }), 'stopped');
  assert.equal(at(null, 'publish_approved', 'failed'), 'unknown');
  assert.equal(at(ops(), null), 'unknown');
  assert.equal(at(null, 'publish_approved', 'loading'), 'loading');
  assert.equal(postingState({ phase: 'ready', ops: ops() }, { signIn: 'ok' }), 'loading');
});

test('the green line goes away when the app stops answering, and when a sign-in is missing, ended or not known', () => {
  const with_ = (over) => at(ops(), 'publish_approved', 'ready', over);
  assert.equal(with_({ offline: true }), 'unknown');
  assert.equal(with_({ signIn: 'bad' }), 'signin');
  assert.equal(with_({ signIn: null }), 'unknown');
  assert.equal(with_({ signIn: undefined }), 'loading');
  assert.equal(at(ops(), 'export_only', 'ready', { signIn: 'bad' }), 'manual', 'nothing posts by itself there');
});

test('sign-ins: every platform posts go to needs one that has not ended (the setup check has no row for a platform that is not connected)', () => {
  const token = (platform, level) => ({ id: `token-${platform}`, level, message: '', fix: '' });
  const both = ['youtube', 'instagram'];
  assert.equal(signInState({ checks: [token('youtube', 'ok'), token('instagram', 'warn')] }, both), 'ok', 'ending soon still works');
  assert.equal(signInState({ checks: [token('youtube', 'ok'), token('instagram', 'block')] }, both), 'bad');
  assert.equal(signInState({ checks: [token('youtube', 'ok')] }, both), 'bad');
  assert.equal(signInState({ checks: [token('youtube', 'ok')] }, ['youtube']), 'ok');
  assert.equal(signInState(undefined, both), undefined);
  for (const [answer, platforms] of [[null, both], [{}, both], [{ checks: [] }, undefined]]) assert.equal(signInState(answer, platforms), null);
});
