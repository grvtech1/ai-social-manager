// "Get a video unstuck": a video that could not be made opens Review, where it can be made again; Make or Edit is one link away there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { nextItems } from '../public/v5/features/home/next.model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { RECORDING_PROVIDER } from '../src/content/recording-origin.js';

const item = (over) => ({ id: 'c1', title: 'Clip', state: 'failed', updated_at: '2026-12-01T10:00:00Z', current_version_id: 'v1', ...over });
const board = (over, jobs = []) => String(pageView(videosPage(buildVideos({ items: [item(over)], jobs }))));

// The first row's link is the screen's one black button (polish round, 27 Dec), so its class can carry "btn y".
test('a failed video in My videos opens Review, and that is the one next action of its row', () => {
  assert.match(board({}), /class="vl(?: btn y)?" href="#\/review\/c1"/);
  assert.match(board({ fromRecording: true }), /class="vl(?: btn y)?" href="#\/review\/c1"/);
  for (const out of [board({}), board({ fromRecording: true })]) assert.doesNotMatch(out, /href="#\/(make|edit)\//, 'Make and Edit are on Review (the test below)');
});

test('a video still being made opens Check, which says how far it is; one that failed on a platform only opens Post', () => {
  assert.match(board({ state: 'scripted' }, [{ id: 'j', type: 'content.render', status: 'running', payload: { contentId: 'c1' } }]), /class="vl(?: btn y)?" href="#\/review\/c1"/);
  const posts = [{ id: 'p', content_id: 'c1', platform: 'youtube', state: 'failed', version_id: 'v1' }];
  assert.match(String(pageView(videosPage(buildVideos({ items: [item()], posts })))), /class="vl(?: btn y)?" href="#\/post\/c1"/);
});

test('Review of a video that was not made links to the screen where its shots or cuts are changed', () => {
  const page = (generation) => String(reviewView(reviewModel({
    item: { id: 'c1', title: 'Clip', state: 'failed', current_version_id: 'v1' }, version: { id: 'v1', package: { generation } }, render: null, posts: [],
  }), { slots: [{}] }));
  assert.match(page({ method: 'ai' }), /href="#\/make\/c1"/);
  assert.match(page({ method: 'manual', provider: RECORDING_PROVIDER }), /href="#\/edit\/c1"/);
  assert.match(page(), /data-remake-panel/);
  assert.match(page(), /could not be made/);
});

test('a failed video that was scheduled once: its cancelled posts do not hide the reason and the way to make it again', () => {
  const posts = [{ id: 'p', content_id: 'c1', platform: 'youtube', state: 'cancelled', version_id: 'v1' }];
  assert.match(String(pageView(videosPage(buildVideos({ items: [item()], posts })))), /class="vl(?: btn y)?" href="#\/review\/c1"/);
  const [next] = nextItems({ videos: buildVideos({ items: [item()], posts }) });
  assert.deepEqual([next.kind, next.to], ['failed', 'review']);
  const detail = { item: { id: 'c1', title: 'Clip', state: 'failed', current_version_id: 'v1' }, version: { id: 'v1', package: {} }, render: null };
  const page = (rows) => String(reviewView(reviewModel({ ...detail, posts: rows }), { slots: [{}] }));
  assert.match(page(posts), /could not be made[\s\S]*data-remake-panel/);
  assert.doesNotMatch(page([...posts, { ...posts[0], id: 'q', platform: 'instagram', state: 'published' }]), /data-remake-panel/, 'a post that is out still decides');
});
