// App v5 Home: "needs you" on Home is the Videos tab "Needs you" (same videos, same number). Approved videos are ready to post, and scripts are
// next ideas: neither is counted as something he owes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { homePlan, nextItems } from '../public/v5/features/home/next.model.js';
import { workingOn } from '../public/v5/features/home/side.model.js';
import { tabOf, videosPage } from '../public/v5/features/videos/videos.model.js';

const item = (id, state, day = 1, over = {}) => ({ id, title: `Clip ${id}`, state, updated_at: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, current_version_id: `ver_${id}`, ...over });
const post = (id, state, over = {}) => ({ id: `p_${id}_${state}`, content_id: id, platform: 'instagram', state, version_id: `ver_${id}`, ...over });
const videosOf = (items, posts = [], jobs = []) => buildVideos({ items, posts, jobs });
const tabCount = (videos, key) => videosPage(videos).tabs.find((t) => t.key === key).count;
const ids = (group) => group.items.map((i) => i.id || i.kind);

const mixed = () => videosOf(
  [item('r1', 'approved', 9), item('r2', 'approved', 8), item('c1', 'review_required', 2), item('c2', 'review_required', 3), item('c3', 'rendered', 4),
    item('bad', 'failed', 5), item('live', 'published', 6), item('s1', 'scripted', 1), item('s2', 'scripted', 2), item('s3', 'scripted', 3), item('no', 'rejected', 4), item('i', 'idea', 7)],
  [post('live', 'published', { platform: 'youtube' }), post('live', 'failed')],
);

test('the number of Home is the number on the Videos tab "Needs you"', () => {
  const videos = mixed();
  const plan = homePlan({ videos });
  assert.equal(plan.needsTotal, tabCount(videos, 'needs'));
  assert.equal(plan.needsTotal, 5, 'two failures and three to check: no approved video and no script');
});

test('the videos of the two are the same: every video of the tab is offered as a need, and no other one', () => {
  const videos = mixed();
  const needs = videos.filter((v) => tabOf(v) === 'needs').map((v) => v.id).sort();
  const kinds = new Set(['fix', 'check', 'failed', 'review']);
  assert.deepEqual(nextItems({ videos, limit: 50 }).filter((i) => kinds.has(i.kind)).map((i) => i.id).sort(), needs);
});

test('the card is in no list; each list holds one kind of thing and counts the rest of it', () => {
  const plan = homePlan({ videos: mixed() });
  assert.equal(plan.first.id, 'r1');
  assert.deepEqual([ids(plan.needs), plan.needs.count], [['live', 'bad'], 5]);
  assert.deepEqual([ids(plan.ready), plan.ready.count], [['r2'], 1]);
  assert.deepEqual([ids(plan.ideas), plan.ideas.count], [['s1', 's2'], 4]);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.needs));
});

test('what needs him is in the order of the Videos tab: the card, when it is a need, is the first row there', () => {
  const needs = mixed().filter((v) => tabOf(v) === 'needs');
  const rows = videosPage(needs, { tab: 'needs' }).groups.flatMap((g) => g.rows).map((r) => r.id);
  assert.deepEqual(nextItems({ videos: needs, limit: 50 }).map((i) => i.id), rows);
  assert.equal(homePlan({ videos: needs }).first.id, rows[0]);
});

test('only scripts: nothing needs him, the oldest script is the next idea', () => {
  const plan = homePlan({ videos: videosOf([item('s1', 'scripted', 1), item('s2', 'scripted', 2)]) });
  assert.equal(plan.needsTotal, 0);
  assert.equal(plan.first.kind, 'record');
  assert.deepEqual([ids(plan.needs), ids(plan.ideas)], [[], ['s2']]);
});

test('a video that is being made is not offered: the Videos page has it under Making', () => {
  const videos = videosOf([item('a', 'review_required', 1, { cloudRender: 'running' }), item('b', 'scripted', 1, { cloudRender: 'queued' })]);
  assert.deepEqual(videos.map(tabOf), ['making', 'making']);
  const plan = homePlan({ videos });
  assert.deepEqual([plan.first, plan.needsTotal, plan.ideas.count], [null, 0, 0]);
});

test('what the app works on is never said to wait for him at the same time, whatever the work is; a need of his stays one', () => {
  const works = (type, state, over) => videosOf([item('a', state, 1, { editable: true, fromRecording: true, ...over })], [], [{ id: 'j', type, status: 'running', payload: { contentId: 'a' } }]);
  for (const state of ['idea', 'scripted', 'rejected']) {
    for (const type of ['takes.transcribe', 'takes.join', 'content.render', 'content.preview', 'editor.window-preview', 'fullai.next', 'engine.reels']) {
      const videos = works(type, state);
      assert.deepEqual([workingOn(videos).length, homePlan({ videos }).first, tabOf(videos[0])], [1, null, 'making'], `${state} ${type}`);
    }
  }
  const kindOf = (videos) => homePlan({ videos }).first?.kind;
  assert.equal(kindOf(works('editor.window-preview', 'review_required')), 'review', 'the finished video is there to check');
  assert.equal(kindOf(works('editor.window-preview', 'failed')), 'failed');
  assert.equal(kindOf(works('shot.render', 'scripted', { planWaits: true })), 'plan');
  assert.equal(kindOf(works('publish.post', 'scripted')), 'record', 'a post is no work on the video');
  const again = homePlan({ videos: works('content.script', 'failed') }); // it could not be made, and its script is being written again
  assert.deepEqual([again.first, again.needsTotal, again.ideas.count], [null, 0, 0], 'in no list, and so in no number');
});

test('Later still goes round all of it, and a stop he put off waits in the list of needs without being called a video', () => {
  const videos = videosOf([item('a', 'approved', 3), item('b', 'review_required', 2), item('c', 'scripted', 1)]);
  const first = homePlan({ videos, stopped: true });
  assert.equal(first.first.kind, 'stopped');
  assert.equal(first.needsTotal, 1);
  const next = homePlan({ videos, stopped: true, later: [first.first.key] });
  assert.equal(next.first.id, 'a');
  assert.deepEqual([ids(next.needs), next.needs.count, next.needsTotal], [['b', 'stopped'], 2, 1]);
  const last = homePlan({ videos, later: [next.first.key, next.needs.items[0].key] });
  assert.equal(last.first.id, 'c');
  assert.deepEqual([ids(last.needs), ids(last.ready), ids(last.ideas)], [['b'], ['a'], []]);
});

test('a stop he put off keeps its row, however many videos wait', () => {
  const videos = videosOf([item('b', 'review_required', 2), item('c', 'review_required', 3), item('d', 'review_required', 4)]);
  const first = homePlan({ videos, stopped: true });
  const next = homePlan({ videos, stopped: true, later: [first.first.key] });
  assert.equal(next.first.id, 'd');
  assert.deepEqual([ids(next.needs), next.needs.count, next.needsTotal], [['c', 'stopped'], 3, 3]);
});
