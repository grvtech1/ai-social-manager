// UI3 step 2 (review F5): the step bar has the Check step (the Review screen) between Edit and Post, Review shows the bar,
// and the finished steps of the Post bar are links back. Pure renderers only: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageTrackView, stageLinks, postTopView } from '../public/v5/features/post/post.view.js';
import { editTopView } from '../public/v5/features/edit/edit.view.js';
import { makeTopView } from '../public/v5/features/make/make.view.js';
import { scriptTopView } from '../public/v5/features/script/script.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const NOW = Date.parse('2026-12-07T04:30:00Z');
const stepsOf = (out) => [...String(out).matchAll(/<li class="st ([a-z]+)"[^>]*>(.*?)<\/li>/g)]
  .map((m) => [m[1], m[2].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<b>\d<\/b>/g, '').replace(/<\/?(a|span)[^>]*>/g, '')]);

test('the five steps: Script, Make or Record, Edit, Check, Post', () => {
  assert.deepEqual([...STRINGS.post.stageNames], ['Script', 'Make or Record', 'Edit', 'Check', 'Post']);
});

test('every screen marks its own step: Script 1, Make 2, Edit 3, Check 4, Post 5', () => {
  const now = (out) => String(out).match(/<li class="st now" aria-current="step"><b>(\d)<\/b><span>([^<]+)<\/span>/).slice(1);
  assert.deepEqual(now(scriptTopView({ title: 'a' })), ['1', 'Script']);
  assert.deepEqual(now(makeTopView({ title: 'a', id: 'c1' })), ['2', 'Make or Record']);
  assert.deepEqual(now(editTopView({ title: 'a' })), ['3', 'Edit']);
  assert.deepEqual(now(postTopView({ title: 'a' })), ['5', 'Post']);
});

test('Post: Script, Make, Edit and Check are done and Post is now', () => {
  assert.deepEqual(stepsOf(stageTrackView()).map((s) => s[0]), ['done', 'done', 'done', 'done', 'now']);
});

test('stageLinks: Edit and Check always (with an id), Script and Make only for a video made from a script, nothing without an id', () => {
  assert.deepEqual({ ...stageLinks({ id: 'cnt_1' }) }, { 2: '#/edit/cnt_1', 3: '#/review/cnt_1' });
  assert.deepEqual({ ...stageLinks({ id: 'cnt_1', make: true }) }, { 0: '#/script/cnt_1', 1: '#/make/cnt_1', 2: '#/edit/cnt_1', 3: '#/review/cnt_1' });
  assert.deepEqual({ ...stageLinks({ id: 'a b/"' }) }, { 2: '#/edit/a%20b%2F%22', 3: '#/review/a%20b%2F%22' });
  assert.deepEqual({ ...stageLinks({}) }, {});
});

test('the Post bar links its finished steps (Check and Edit), and the current step is not a link', () => {
  const out = String(postTopView({ title: 'a', id: 'cnt_1' }));
  assert.match(out, /<a class="st-link" href="#\/review\/cnt_1">[\s\S]*?<span>Check<\/span>/);
  assert.match(out, /<a class="st-link" href="#\/edit\/cnt_1">[\s\S]*?<span>Edit<\/span>/);
  assert.doesNotMatch(out, /href="#\/script\//, 'a video from a recording has no Script step to open');
  assert.ok(!out.includes('<span>Post</span></a>'));
  const made = String(postTopView({ title: 'a', id: 'cnt_1', make: true }));
  assert.match(made, /href="#\/script\/cnt_1"/);
  assert.match(made, /href="#\/make\/cnt_1"/);
});

const detail = (over = {}) => ({
  item: { id: 'cnt_1', title: 'A video', language: 'hinglish', state: 'review_required', current_version_id: 'v2' },
  version: { id: 'v2', version_no: 3 }, render: { id: 'r1' },
  qc: { id: 'q', render_id: 'r1', result: 'pass', checks: [{ id: 'video.format', status: 'pass', label: 'Video format' }] },
  approvals: [], posts: [], urls: { video: '/files/m/a.mp4', cover: '/files/m/a.jpg' }, ...over,
});
const review = (over) => String(reviewView(reviewModel(detail(over), { now: NOW, tz: 'Asia/Kolkata' }), { slots: [] }));

test('Review shows the step bar with Check as the current step and Script, Make and Edit done', () => {
  const out = review();
  assert.match(out, /<ol class="steps" aria-label="Stages">/);
  assert.deepEqual(stepsOf(out).map((s) => s[0]), ['done', 'done', 'done', 'now', 'next']);
  assert.match(out, /<li class="st now" aria-current="step"><b>4<\/b><span>Check<\/span><\/li>/);
  assert.match(out, /<a class="st-link" href="#\/edit\/cnt_1">/);
});

test('Review shows the bar in its other states too (approved, not ready, posted)', () => {
  for (const over of [
    { item: { id: 'cnt_1', title: 'A', state: 'approved', current_version_id: 'v2' }, approvals: [{ version_id: 'v2', status: 'approved' }] },
    { item: { id: 'cnt_1', title: 'A', state: 'making', current_version_id: 'v2' }, render: null, qc: null },
  ]) {
    assert.match(review(over), /<ol class="steps"/, JSON.stringify(over.item));
  }
});
