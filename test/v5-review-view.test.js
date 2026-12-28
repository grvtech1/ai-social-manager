// W3.2 S4: the Review screen's markup. Pure. Every call passes `slots` on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView, plainPage } from '../public/v5/features/review/review.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const NOW = Date.parse('2026-12-07T04:30:00Z');
const detail = (over = {}) => ({
  item: { id: 'cnt_1', title: 'A <b>video</b>', language: 'hinglish', state: 'review_required', current_version_id: 'v2' },
  version: { id: 'v2', version_no: 3 }, render: { id: 'r1' },
  qc: { id: 'q', render_id: 'r1', result: 'warn', checks: [{ id: 'video.format', status: 'pass', label: 'Video format' }, { id: 'captions.fit', status: 'warn', label: 'Captions fit' }, { id: 'creator.visuals', status: 'manual', label: 'x' }] },
  approvals: [], posts: [], urls: { video: '/files/m/a.mp4', cover: '/files/m/a.jpg' }, ...over,
});
const view = (over, slots = []) => String(reviewView(reviewModel(detail(over), { now: NOW, tz: 'Asia/Kolkata' }), { slots }));

test('the exact video first, sized by its own class, with its version and a poster', () => {
  const m = view();
  assert.match(m, /This is the exact video that will be posted: version\s3/);
  assert.match(m, /<video class="review-video" src="\/files\/m\/a.mp4" poster="\/files\/m\/a.jpg" controls preload="metadata" playsinline aria-label="[^"]+">/);
  assert.ok(m.indexOf('review-video') < m.indexOf('passed'), 'the video comes before the counts');
  assert.match(m, /<h1 class="vt" lang="hi-Latn">A &lt;b&gt;video&lt;\/b&gt;<\/h1>/);
});

test('the checks in groups, the passed ones folded with their number, and a way to his first check on a phone', () => {
  const m = view();
  assert.doesNotMatch(m, /1 passed, 1 warning/, 'each number stands once, on its own line');
  assert.match(m, /<h2 class="rv-verdict">1 thing to look at<\/h2><ul class="rv-list">/, 'the answer first; a heading that says the same again is left out');
  assert.match(m, /For you to check/);
  assert.match(m, /data-check="creator.visuals" tabindex="-1"/);
  // with a warning the phone's button names it first (review.route.js turns it to the ticks once it was on the screen)
  assert.match(m, /<button type="button" class="btn k rv-tick" data-first data-see="See 1 thing to look at">See 1 thing to look at<\/button>/);
  const clean = view({ qc: { ...detail().qc, checks: detail().qc.checks.filter((c) => c.status !== 'warn') } });
  assert.match(clean, /<button type="button" class="btn k rv-tick" data-first>Tick your check<\/button>/);
  assert.match(m, /<details class="box rv-fold rv-passed"><summary><b>Passed<\/b> <span>1<\/span><\/summary>/);
});

test('the order: what is wrong, then Approve, then the folded lines, and "Change something" last', () => {
  const m = view({}, [{ mount: () => ({}) }]);
  const at = ['rv-problems', 'id="rv-slot-0"', 'rv-folds', 'rv-passed', 'data-change-panel', 'data-remake-panel'].map((part) => m.indexOf(part));
  assert.deepEqual([...at].sort((a, b) => a - b), at, JSON.stringify(at));
  assert.ok(at.every((i) => i >= 0), JSON.stringify(at));
  const clean = view({ qc: { ...detail().qc, checks: [{ id: 'video.format', status: 'pass' }] } }, [{ mount: () => ({}) }]);
  assert.doesNotMatch(clean, /rv-problems/, 'nothing wrong: no paper for it');
});

test('without a slot: no box to tick and no way to approve, and it says to reload', () => {
  const m = view();
  assert.doesNotMatch(m, /type="checkbox"|role="checkbox"|>Approve/);
  assert.match(m, /Approving did not load on this screen\. Reload the page\./);
  assert.doesNotMatch(m, /href="\/\?ui=2|href="#\/videos\//, 'no link: the apps switch by a cookie');
});

test('with a slot, its place is drawn and the older-app line is not', () => {
  const m = view({}, [{ mount: () => ({}) }]);
  assert.match(m, /<div class="rv-slot" id="rv-slot-0"><\/div>/);
  assert.doesNotMatch(m, /did not load/);
});

test('with the Approve box, his checks are listed once, in the box', () => {
  const m = view({}, [{ mount: () => ({}) }]);
  assert.doesNotMatch(m, /data-check="creator.visuals"/);
  assert.doesNotMatch(m, /rv-below|in the Approve box below|For you to check/, 'the box is right there: no sentence that points at it');
});

test('after approval his checks read as done', () => {
  const approved = view({ item: { ...detail().item, state: 'approved' } });
  assert.match(approved, /<b>Checked by you<\/b> <span>1<\/span>/);
  assert.match(approved, /<a class="btn k" href="#\/post\/cnt_1">Open the Post screen<\/a>/, 'the next step, in the head');
  assert.doesNotMatch(approved, /for you to check|For you to check/);
});

test('empty states and the other video states', () => {
  assert.match(view({ render: null, qc: null, urls: {} }), /There is no finished video for this version yet\./);
  assert.match(view({ qc: null }), /The checks have not run on this video yet\./);
  assert.match(view({ urls: { video: '/files/m/a.mp4', fbNeedsReview: true } }), /Facebook gets its own shorter cut/);
  const approved = view({ item: { ...detail().item, state: 'approved' } });
  assert.match(approved, /Approved, version\s3/);
  assert.match(approved, /href="#\/post\/cnt_1"/);
  assert.doesNotMatch(approved, /data-first|did not load/);
  const posted = view({ item: { ...detail().item, state: 'published' }, posts: [{ id: 'p', platform: 'youtube', state: 'published', version_id: 'v2' }] });
  assert.match(posted, /Where it stands/);
  assert.match(posted, /Published/);
  assert.match(posted, /href="#\/post\/cnt_1"/);
  assert.doesNotMatch(posted, /data-check|review-video/);
  const early = view({ item: { ...detail().item, state: 'rendered' } });
  assert.match(early, /This video is not ready to review yet\./);
  assert.doesNotMatch(early, /data-check/);
});

test('a failed load says a whole fixed sentence, with nothing left to fill in', () => {
  for (const key of ['loadFailed', 'notFound', 'noId']) {
    const text = STRINGS.review[key];
    assert.ok(typeof text === 'string' && text.length > 10, key);
    assert.doesNotMatch(text, /[{}]/, key);
  }
});

test('a page with only a message has a way back', () => {
  assert.match(String(plainPage('Gone')), /<span>Gone<\/span><a class="btn sm" href="#\/videos">My videos<\/a>/);
});

test('a video still being made, one whose making failed, and a stopped video each get their own sentence', () => {
  assert.match(view({ render: { id: 'r1', status: 'running' }, urls: {} }), /This video is still being made\./);
  const failed = view({ render: { id: 'r1', status: 'failed' }, urls: {} });
  assert.match(failed, /Making this video failed\./);
  assert.doesNotMatch(failed, /file is missing|data-check/);
  const stopped = view({ item: { ...detail().item, state: 'rejected' } });
  assert.match(stopped, /This video was stopped, so there is nothing to review\./);
  assert.doesNotMatch(stopped, /not ready to review/);
});

test('screens to look at are counted with the checks for him', () => {
  const qc = { ...detail().qc, checks: [{ id: 'privacy.media', status: 'fail' }, { id: 'creator.visuals', status: 'manual' }] };
  const m = view({ qc, qcAccept: { renderId: 'r1', privacy: { finding: 'f', groups: [{ key: 'a1' }] } } });
  assert.match(m, />Tick your 2 checks</);
  assert.doesNotMatch(m, /To fix first/);
});

test('where it stands shows the word, not the Post screen’s instructions; a missing file is announced; the video has a name', () => {
  const posts = [{ id: 'p', platform: 'youtube', state: 'failed', version_id: 'v2' }];
  const posted = view({ item: { ...detail().item, state: 'failed' }, posts });
  assert.match(posted, /Failed|Did not go out|failed/i);
  assert.doesNotMatch(posted, /below/);
  const m = view();
  assert.match(m, /playsinline aria-label="This is the exact video that will be posted: version\s3">/);
  assert.match(m, /<p class="say bad rv-missing" role="status" hidden>/);
});

test('the finished files can be downloaded from every page that has them, only from this app', () => {
  const urls = { video: '/files/m/a.mp4', fb: '/files/m/fb.mp4', srt: '/files/m/a.srt', vtt: '/files/m/a.vtt', cover: '/files/m/a.jpg' };
  const published = [{ id: 'p', platform: 'youtube', state: 'published', version_id: 'v2' }];
  for (const over of [{}, { item: { id: 'cnt_1', title: 'T', state: 'approved', current_version_id: 'v2' } }, { item: { id: 'cnt_1', title: 'T', state: 'published', current_version_id: 'v2' }, posts: published }]) {
    const m = view({ ...over, urls });
    for (const [url, name] of [['a.mp4', 'Video'], ['fb.mp4', 'Facebook version'], ['a.srt', 'Captions \\(SRT\\)'], ['a.vtt', 'Captions \\(VTT\\)'], ['a.jpg', 'Cover']]) assert.match(m, new RegExp(`<a class="tlink" href="/files/m/${url}" download>${name}</a>`));
  }
  assert.doesNotMatch(view({ urls: { video: 'https://evil.example/a.mp4', srt: '/files/../x.srt', vtt: null } }), / download>/);
  assert.doesNotMatch(view({ urls, render: { id: 'r1', status: 'failed' } }), / download>/, 'not a half-made file');
  assert.doesNotMatch(view({ urls: {}, render: null }), / download>/);
});
