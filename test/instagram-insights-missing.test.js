// A number a platform did not give is missing, never 0: Instagram (in one answer and in the single ones), Facebook and YouTube. Made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { IG_METRICS, instagramInsights } from '../src/publishing/instagram.js';
import { facebookReelInsights } from '../src/publishing/facebook.js';
import { youtubeVideoMetrics } from '../src/publishing/youtube.js';
import { collectSnapshot } from '../src/analytics/collect.js';
import { saveAccount } from '../src/publishing/oauth.js';

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (name, value) => ({ name, values: [{ value }] });
const read = () => instagramInsights({ token: 't', version: 'v26.0', mediaId: '1' });

/** Instagram for one test: `all` answers the question for every metric at once, `single(metric)` the ones after a refusal. */
function instagram(t, all, single = () => assert.fail('asked one by one')) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const asked = new URL(url).searchParams.get('metric').split(',');
    return asked.length > 1 ? all() : single(asked[0]);
  });
}

test('one answer for all: a real 0 counts, an empty or unreadable one is missing with a reason', async (t) => {
  instagram(t, () => answer({ data: [
    row('saved', 0), row('reach', 200), { name: 'views', total_value: { value: 210 } }, row('likes', '4'),
    { name: 'ig_reels_avg_watch_time', values: [] }, { name: 'shares' }, row('comments', null), row('follows', ''), row('profile_visits', {}), row('reels_skip_rate', 'n/a'),
  ] }));
  const { values, unavailable } = await read();
  assert.deepEqual(values, { saved: 0, reach: 200, views: 210, likes: 4 });
  assert.deepEqual(Object.keys(unavailable).sort(), IG_METRICS.filter((m) => !(m in values)).sort());
  assert.ok(Object.values(unavailable).every((reason) => reason.length > 0));
});

test('asked one by one: empty answers are missing, a real 0 and a refusal keep their meaning', async (t) => {
  instagram(t, () => answer({ error: { code: 100, message: 'one metric is not supported' } }, 400), (metric) => {
    if (metric === 'saved') return answer({ data: [row('saved', 0)] });
    if (metric === 'follows') return answer({ error: { code: 100, message: 'follows is not supported' } }, 400);
    return answer({ data: [] });
  });
  const { values, unavailable } = await read();
  assert.deepEqual(values, { saved: 0 });
  assert.equal(unavailable.follows, 'follows is not supported');
  assert.equal(Object.keys(unavailable).length, IG_METRICS.length - 1);
});

test('the snapshot keeps no made-up watch time: the page gets the reason instead', async (t) => {
  const db = freshDb('ig-missing');
  const at = new Date(Date.now() - 24 * 3600_000).toISOString();
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
    VALUES ('post_1', 'cnt_1', 'instagram', 'ver_1', 'apr_1', 'published', 'publish', '1', ?, ?, ?)`, at, at, at);
  saveAccount(db, 'instagram', { status: 'connected' });
  const secrets = { getJson: async () => ({ access_token: 't', user_id: '1', expires_at: Date.now() + 3600_000 }) };
  instagram(t, () => answer({ data: [row('saved', 0), row('reach', 200), { name: 'ig_reels_avg_watch_time', values: [] }] }));
  await collectSnapshot({ db, secrets, settings: { publishing: { instagram: { graphVersion: 'v26.0' } } }, postId: 'post_1', label: '24h' });
  assert.deepEqual(db.all('SELECT metric, value FROM metric_observations ORDER BY metric').map((r) => [r.metric, r.value]), [['reach', 200], ['saved', 0]]);
  assert.ok(db.get("SELECT reason FROM metric_unavailable WHERE metric = 'ig_reels_avg_watch_time'").reason);
});

test('Facebook: null, empty and unreadable are missing with a reason; a real 0 counts', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer({ data: [
    row('fb_reels_total_plays', 0), row('blue_reels_play_count', null), row('fb_reels_replay_count', ''), row('post_video_avg_time_watched', null), row('post_video_view_time', 'n/a'),
    row('post_video_likes_by_reaction_type', null), row('post_video_social_actions', null), row('post_video_followers', 3),
  ] }));
  const { values, unavailable } = await facebookReelInsights({ token: 't', version: 'v26.0', videoId: '1' });
  assert.deepEqual(values, { views: 0, follows: 3 });
  for (const name of ['plays', 'replays', 'fb_reels_avg_watch_time', 'fb_reels_view_total_time', 'likes', 'comments', 'shares']) assert.ok(unavailable[name], name);
});

test('YouTube: a column with null is missing, a real 0 counts', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => answer({ columnHeaders: ['views', 'shares', 'averageViewPercentage'].map((name) => ({ name })), rows: [[120, 0, null]] }));
  assert.deepEqual(await youtubeVideoMetrics({ accessToken: 't', videoId: 'v', startDate: '2026-12-01', endDate: '2026-12-02' }), { views: 120, shares: 0 });
});
