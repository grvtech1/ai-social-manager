// A video whose file he deleted, on the screens that showed its player: Check, Post and My videos show its cover and one line with
// the day and where to watch it; no player, no "missing", and no button that needs the file. Pure models and markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statesView } from '../public/v5/features/post/states.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { previewView } from '../public/v5/features/post/post.view.js';
import { toVideo } from '../public/v2/shared/status-model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const AT = '2027-01-03T09:00:00.000Z';
const gone = { at: AT, links: [{ platform: 'youtube', url: 'https://youtu.be/aaa' }] };
const LINE = 'The video file was deleted from this computer on 3 Jan 2027.';
const COVER = '/files/media/renders/a/cover.jpg';
const text = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

// GET /api/content/:id of a posted video; `filmDeleted` as src/web/api-content.js adds it, and then urls.video is null.
const detail = (state, deleted) => ({
  item: { id: 'cnt_a', title: 'Made-up reel A', state, language: 'english', current_version_id: 'ver_a', targetPlatforms: ['youtube'] },
  version: { id: 'ver_a', version_no: 1, package: {} },
  render: { id: 'rnd_a', status: 'succeeded', duration_s: 40 },
  qc: { render_id: 'rnd_a', result: 'pass', checks: [] },
  approvals: [{ id: 'apr_a', version_id: 'ver_a', render_id: 'rnd_a', decision: 'approved', revoked_at: null }],
  posts: state === 'approved' ? [] : [{ id: 'pst_a', platform: 'youtube', state: 'published', version_id: 'ver_a', approval_id: 'apr_a', remote_url: 'https://youtu.be/aaa', published_at: '2026-11-12T10:00:00.000Z' }],
  urls: { video: deleted ? null : '/files/media/renders/a/final.mp4', cover: COVER, fb: null, srt: '/files/media/renders/a/captions.srt' },
  filmDeleted: deleted ? gone : null,
});

test('Check shows the cover and the line where the player stood, for a posted and for an approved video', () => {
  for (const state of ['published', 'approved']) {
    const markup = String(reviewView(reviewModel(detail(state, true), { tz: 'UTC' })));
    assert.ok(text(markup).includes(LINE), `${state}: the line`);
    assert.match(markup, /<img class="film-gone-cover" src="\/files\/media\/renders\/a\/cover\.jpg"/, state);
    assert.match(markup, /href="https:\/\/youtu\.be\/aaa"/, state);
    assert.doesNotMatch(markup, /<video/, state);
    assert.ok(!markup.includes(STRINGS.review.missingFile), `${state}: not said to be missing`);
    assert.doesNotMatch(markup, /final\.mp4/, `${state}: no download of the film`);
  }
  assert.doesNotMatch(String(reviewView(reviewModel(detail('published', false), { tz: 'UTC' }))), /film-gone/);
});

test('Post shows the same in place of the player and offers no export of a file that is not there', () => {
  const read = (deleted) => fromDetail({ detail: detail('published', deleted), settings: { publishing: { platforms: ['youtube'] } }, now: Date.parse('2027-01-04T00:00:00Z') });
  const data = read(true);
  assert.equal(data.gone.at, AT);
  assert.equal(data.canExport, false);
  const markup = String(previewView({ videoUrl: data.videoUrl, posterUrl: data.posterUrl, gone: data.gone, tz: 'UTC' }));
  assert.ok(text(markup).includes(LINE));
  assert.match(markup, /film-gone-cover/);
  assert.ok(!markup.includes(STRINGS.post.noVideo));
  assert.equal(read(false).gone, null);
  assert.match(String(previewView({ videoUrl: read(false).videoUrl, posterUrl: null })), /<video/);
});

test('My videos keeps the cover on the row and says the day and where to watch', () => {
  const item = { id: 'cnt_a', title: 'Made-up reel A', state: 'published', current_version_id: 'ver_a', coverUrl: COVER, updated_at: '2026-11-12T10:00:00.000Z', created_at: '2026-11-10T10:00:00.000Z' };
  const posts = [{ id: 'pst_a', content_id: 'cnt_a', platform: 'youtube', state: 'published', version_id: 'ver_a', published_at: '2026-11-12T10:00:00.000Z' }];
  const row = (over) => String(pageView(videosPage([toVideo({ ...item, ...over }, { posts })], { tab: 'posted' })));
  const markup = row({ filmDeleted: gone });
  assert.ok(text(markup).includes('The video file was deleted from this computer on'));
  assert.match(markup, /href="https:\/\/youtu\.be\/aaa"/);
  assert.match(markup, /src="\/files\/media\/renders\/a\/cover\.jpg"/);
  assert.doesNotMatch(row({}), /film-gone/);
});

test('on My videos the line has the whole width of its row, not the narrow column of the cover', () => {
  const css = readFileSync(new URL('../public/v5/css/films.css', import.meta.url), 'utf8');
  assert.match(css, /\.vc \.film-gone \{[^}]*grid-column: 1 \/ -1;/);
});

test('uploading by hand does not ask him to export a file that is gone', () => {
  const offer = { kind: 'postedMyself', postId: null, key: 'facebook', at: null };
  const state = { step: null, action: null, busy: false, error: '', failed: null, folder: '', input: { date: '', time: '', url: '' } };
  const panel = (entries, isGone) => text(statesView(entries, { state, phone: false, limited: [], canExport: false, manual: [offer], gone: isGone }));
  const { states } = fromDetail({ detail: detail('published', true), settings: { publishing: { platforms: ['youtube'] } }, now: Date.parse('2027-01-04T00:00:00Z') });
  for (const entries of [[], states]) { // before any post, and under the posts
    assert.doesNotMatch(panel(entries, true), /Export/);
    assert.ok(panel(entries, true).includes('If you uploaded it yourself, paste the link here.'));
    assert.ok(panel(entries, false).includes('Export the files and upload them yourself'));
  }
});
