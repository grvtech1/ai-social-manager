// App v5 Home: what needs him now, in order. A stop and failures come first, then the shared nextAction() order of the status model
// (ready, review, record). The old Home read the board's columns left to right, so a ready script beat an approved video.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos, nextAction, snapshot } from '../public/v2/shared/status-model.js';
import { STOPPED_ID, nextItems, stillLater } from '../public/v5/features/home/next.model.js';

const item = (id, state, day = 1, over = {}) => ({ id, title: `Clip ${id}`, state, updated_at: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, current_version_id: `ver_${id}`, ...over });
const post = (id, state, over = {}) => ({ id: `p_${id}_${state}`, content_id: id, platform: 'instagram', state, version_id: `ver_${id}`, ...over });
const videosOf = (items, posts = []) => buildVideos({ items, posts });
const order = (videos, opts) => nextItems({ videos, limit: 20, ...opts }).map((i) => `${i.kind}:${i.id}`);

test('an approved video beats one to check, which beats a ready script (the columns left to right said the opposite)', () => {
  const videos = videosOf([item('script', 'scripted', 9), item('check', 'review_required', 8), item('ready', 'approved', 1)]);
  assert.deepEqual(order(videos), ['ready:ready', 'review:check', 'record:script']);
});

test('inside a step the order is nextAction(): the newest ready video, the oldest one to check and the oldest script', () => {
  const videos = videosOf([
    item('r1', 'approved', 1), item('r2', 'approved', 5), item('c1', 'review_required', 6), item('c2', 'review_required', 2), item('s1', 'scripted', 7), item('s2', 'scripted', 3),
  ]);
  assert.deepEqual(order(videos), ['ready:r2', 'ready:r1', 'review:c2', 'review:c1', 'record:s2', 'record:s1']);
  assert.equal(nextItems({ videos })[0].id, nextAction({ videos }).video.id);
});

test('failures come before everything but a stop: a failed post, a post to check, a video that could not be made', () => {
  const videos = videosOf(
    [item('ready', 'approved', 9), item('bad', 'failed', 3), item('live', 'published', 5), item('look', 'scheduled', 4)],
    [post('live', 'published', { platform: 'youtube' }), post('live', 'failed'), post('look', 'needs_reconciliation', { needsManualCheck: true })],
  );
  assert.deepEqual(order(videos), ['fix:live', 'check:look', 'failed:bad', 'ready:ready']);
  assert.deepEqual(order(videos, { stopped: true })[0], 'stopped:');
  const [first] = nextItems({ videos });
  assert.equal(first.platform, 'instagram');
  assert.equal(first.to, 'post');
});

test('each item opens the screen the board opens; a video he rejected says so', () => {
  const videos = videosOf([
    item('rec', 'scripted', 1, { editable: true, fromRecording: true }), item('scr', 'scripted', 2), item('no', 'rejected', 3),
    item('chk', 'review_required', 1), item('rdy', 'approved', 1), item('f1', 'failed', 5), item('f2', 'failed', 4, { fromRecording: true, editable: true }),
  ]);
  const to = Object.fromEntries(nextItems({ videos, limit: 20 }).map((i) => [i.id, `${i.kind} ${i.to}`]));
  assert.deepEqual(to, { rec: 'record edit', scr: 'record script', no: 'rejected script', chk: 'review review', rdy: 'ready post', f1: 'failed review', f2: 'failed review' });
});

test('Later moves an item behind the others; pressing it again and again goes round, and nothing is lost', () => {
  const videos = videosOf([item('a', 'approved', 3), item('b', 'review_required', 2), item('c', 'scripted', 1)]);
  const [a, b, c] = nextItems({ videos }).map((i) => i.key);
  assert.deepEqual(order(videos, { later: [a] }), ['review:b', 'record:c', 'ready:a']);
  assert.deepEqual(order(videos, { later: [a, b] }), ['record:c', 'ready:a', 'review:b']);
  assert.deepEqual(order(videos, { later: [b, c, a] }), ['review:b', 'record:c', 'ready:a']);
  assert.deepEqual(order(videos, { later: ['gone', a] }), ['review:b', 'record:c', 'ready:a'], 'a key that needs nothing any more is dropped');
  assert.deepEqual(order(videos, { stopped: true, later: [STOPPED_ID] }), ['ready:a', 'review:b', 'record:c', 'stopped:']);
});

test('Later is for what he saw: the same video with a new need comes in its own place, and a failure on another platform is a new one', () => {
  const others = [item('b', 'review_required', 2), item('c', 'scripted', 1)];
  const [ready] = nextItems({ videos: videosOf([item('a', 'approved', 3), ...others]) });
  const failed = videosOf([item('a', 'approved', 3), ...others], [post('a', 'failed')]);
  assert.deepEqual(order(failed, { later: [ready.key] }), ['fix:a', 'review:b', 'record:c'], 'put off when it was ready, then it failed');
  const [onInstagram] = nextItems({ videos: failed });
  const onYoutube = videosOf([item('a', 'approved', 3), ...others], [post('a', 'failed', { platform: 'youtube' })]);
  assert.equal(order(onYoutube, { later: [onInstagram.key] })[0], 'fix:a');
});

test('a failure he put off and that happens again is new: a later post time, or a video that fails to be made again', () => {
  const others = [item('b', 'review_required', 2), item('c', 'scripted', 1)];
  const failedAt = (time) => videosOf([item('a', 'approved', 3), ...others], [post('a', 'failed', { updated_at: time })]);
  const [first] = nextItems({ videos: failedAt('2026-12-20T10:00:00Z') });
  assert.equal(order(failedAt('2026-12-20T10:00:00Z'), { later: [first.key] })[0], 'review:b', 'the same failure stays put off');
  assert.equal(order(failedAt('2026-12-21T10:00:00Z'), { later: [first.key] })[0], 'fix:a', 'he retried it on Post and it failed again');
  const broken = (day) => videosOf([item('a', 'failed', day), ...others]);
  const [render] = nextItems({ videos: broken(3) });
  assert.equal(order(broken(3), { later: [render.key] })[0], 'review:b');
  assert.equal(order(broken(4), { later: [render.key] })[0], 'failed:a');
});

test('a video to check that he put off is new again when it was made again: another version, or the same version rendered again', () => {
  const others = [item('b', 'approved', 2), item('c', 'scripted', 1)];
  const madeAs = (version, renderedAt) => videosOf([item('a', 'review_required', 3, { current_version_id: version, renderedAt }), ...others]);
  const first = madeAs('ver_1', '2026-12-20T10:00:00Z');
  const { key } = nextItems({ videos: first }).find((i) => i.id === 'a');
  assert.deepEqual(order(first, { later: [key] }).at(-1), 'review:a', 'the same make stays put off');
  assert.deepEqual(stillLater([key], { videos: first }), [key]);
  for (const remade of [madeAs('ver_2', '2026-12-20T10:00:00Z'), madeAs('ver_1', '2026-12-21T10:00:00Z')]) {
    assert.deepEqual(order(remade, { later: [key] }), ['ready:b', 'review:a', 'record:c']);
    assert.deepEqual(stillLater([key], { videos: remade }), []);
  }
});

test('what was put off is forgotten once it is over: a new stop after a released one is first again', () => {
  const videos = videosOf([item('a', 'approved', 3), item('b', 'review_required', 2)]);
  const [a] = nextItems({ videos }).map((i) => i.key);
  const later = Object.freeze([STOPPED_ID, a, 'gone']);
  assert.deepEqual(stillLater(later, { videos, stopped: true }), [STOPPED_ID, a]);
  const released = stillLater(later, { videos, stopped: false });
  assert.deepEqual(released, [a]);
  assert.equal(order(videos, { stopped: true, later: released })[0], 'stopped:');
});

test('going round with Later passes every video the shared model says waits for him: nothing invented, nothing missing', () => {
  const videos = videosOf(
    [item('a', 'approved'), item('b', 'review_required'), item('c', 'scripted'), item('d', 'failed'), item('i', 'idea'), item('l', 'published'), item('s', 'scheduled')],
    [post('s', 'scheduled', { scheduled_at: '2026-12-24T13:00:00Z' })],
  );
  assert.deepEqual(nextItems({ videos, limit: 20 }).map((i) => i.id).sort(), [...snapshot({ videos }).needsYouIds].sort());
  assert.deepEqual(nextItems({ videos: videosOf([item('i', 'idea')]) }), []);
  assert.equal(nextItems({ videos }).length, 3, 'the hero and the 2 after it');
  assert.ok(Object.isFrozen(nextItems({ videos })) && Object.isFrozen(nextItems({ videos })[0]));
});

test('the "Check this video" line is true for every kind of video: no "make the video again" (Review has no such button for an imported, recorded or animated one)', async () => {
  const { home } = await import('../public/v5/strings/en.home.js');
  const text = JSON.stringify(home);
  assert.ok(text.includes('Watch it once, then approve it'));
  assert.ok(!/make the video again/i.test(text));
});
