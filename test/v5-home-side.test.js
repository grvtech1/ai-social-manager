// App v5 Home: the side column and the posting line. Only what the app really knows: no made-up number, and "on" only when all of it runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { workingOn, lastDays } from '../public/v5/features/home/side.model.js';
import { postingState } from '../public/v5/features/home/status.model.js';
import { readOps } from '../public/v5/features/settings/safety.model.js';

const now = Date.parse('2026-12-23T10:00:00Z');
const job = (id, type, status = 'running') => ({ id: `${id}-${type}`, type, status, payload: { contentId: id } });
const videos = (...jobs) => buildVideos({ items: [...new Set(jobs.map((j) => j.payload.contentId))].map((id) => ({ id, title: `Clip ${id}`, state: 'scripted' })), jobs });
const row = (id, platform, views, days, over = {}) => ({ contentId: id, title: `Clip ${id}`, platform, publishedAt: new Date(now - days * 86_400_000).toISOString(), raw: { views }, latest: null, ...over });

test('working on: one row per video being made, with what is running; waiting and paused say so; a planned post is not work', () => {
  const list = workingOn(videos(
    job('a', 'content.script'), job('b', 'voice.generate'), job('c', 'content.render'), job('c', 'content.qc', 'queued'), job('d', 'content.render', 'queued'),
    job('e', 'content.render', 'paused'), job('f', 'publish.youtube', 'queued'), job('g', 'content.qc'), job('h', 'content.storyboard'),
  ));
  assert.deepEqual(list.map((r) => `${r.id} ${r.doing}`), ['a script', 'b voice', 'c video', 'd queued', 'e paused', 'g check', 'h other']);
  assert.deepEqual(workingOn([]), []);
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
const at = (o, mode = 'publish_approved', phase = 'ready') => postingState({ phase, ops: o }, mode);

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
  for (const mode of ['publish_approved', 'export_only', undefined, null]) assert.equal(postingState({ phase: 'ready', ops: ops({ stop: true }) }, mode), 'stopped');
  assert.equal(at(null, 'publish_approved', 'failed'), 'unknown');
  assert.equal(at(ops(), null), 'unknown');
  assert.equal(at(null, 'publish_approved', 'loading'), 'loading');
  assert.equal(postingState({ phase: 'ready', ops: ops() }, undefined), 'loading');
});
