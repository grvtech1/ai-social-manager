// UI3 step 2 (review F5): the step bar has the Check step (the Review screen) between Edit and Post, Review shows the bar,
// and the finished steps of the Post bar are links back. Pure renderers only: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stageTrackView, stageLinks, postTopView, doneSteps } from '../public/v5/features/post/post.view.js';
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

test('stageLinks: Check always (with an id); Edit only for a video from his recording; Script and Make only for a video made from a script; nothing without an id', () => {
  assert.deepEqual({ ...stageLinks({ id: 'cnt_1' }) }, { 2: '#/edit/cnt_1', 3: '#/review/cnt_1' });
  assert.deepEqual({ ...stageLinks({ id: 'cnt_1', make: true }) }, { 0: '#/script/cnt_1', 1: '#/make/cnt_1', 3: '#/review/cnt_1' });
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
  assert.doesNotMatch(made, /<a class="st-link" href="#\/edit\//, 'Edit shows "Upload your recording" for a video made from a script, so its step is not offered');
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
  assert.doesNotMatch(out, /<a class="st-link" href="#\/edit\//, 'a video made from a script goes to Make, not Edit');
  assert.match(out, /<a class="st-link" href="#\/make\/cnt_1">/);
  const rec = review({ version: { id: 'v2', version_no: 3, package: { generation: { method: 'manual', provider: 'recording' } } } });
  assert.match(rec, /<a class="st-link" href="#\/edit\/cnt_1">/);
  assert.doesNotMatch(rec, /href="#\/make\//);
});

test('Review shows the bar in its other states too (approved, not ready, posted)', () => {
  for (const over of [
    { item: { id: 'cnt_1', title: 'A', state: 'approved', current_version_id: 'v2' }, approvals: [{ version_id: 'v2', status: 'approved' }] },
    { item: { id: 'cnt_1', title: 'A', state: 'making', current_version_id: 'v2' }, render: null, qc: null },
  ]) {
    assert.match(review(over), /<ol class="steps"/, JSON.stringify(over.item));
  }
});

test('a step is ticked only when it happened: doneSteps', () => {
  assert.deepEqual(doneSteps({ made: false, approved: true }), [], 'no video, so nothing before Post happened (an approval needs a video)');
  assert.deepEqual(doneSteps({ made: true, approved: false }), [0, 1, 2]);
  assert.deepEqual(doneSteps({ made: true, approved: true }), [0, 1, 2, 3]);
});

test('stageTrackView with done: an earlier step that did not happen is a number, not a tick, and still links back', () => {
  const links = stageLinks({ id: 'cnt_1', make: true });
  const out = String(stageTrackView(4, { links, done: [0, 1, 2] }));
  assert.deepEqual(stepsOf(out).map((s) => s[0]), ['done', 'done', 'done', 'next', 'now']);
  assert.match(out, /<li class="st next"><a class="st-link" href="#\/review\/cnt_1"><b>4<\/b><span>Check<\/span><\/a><\/li>/);
  assert.deepEqual(stepsOf(stageTrackView(4)).map((s) => s[0]), ['done', 'done', 'done', 'done', 'now'], 'without done every earlier step is ticked (Script, Make, Edit screens)');
});

test('Post: Check is ticked only with a current approval; with no video nothing before Post is', () => {
  const kinds = (o) => stepsOf(postTopView({ title: 'a', id: 'cnt_1', ...o })).map((s) => s[0]);
  assert.deepEqual(kinds({ done: doneSteps({ made: true, approved: false }) }), ['done', 'done', 'done', 'next', 'now']);
  assert.deepEqual(kinds({ done: doneSteps({ made: true, approved: true }) }), ['done', 'done', 'done', 'done', 'now']);
  assert.deepEqual(kinds({ done: doneSteps({ made: false, approved: false }) }), ['next', 'next', 'next', 'next', 'now']);
});

test('Review: a failed video with no render shows no ticked step; one that was made shows Script, Make and Edit ticked', () => {
  const failed = review({ item: { id: 'cnt_1', title: 'A', state: 'failed', current_version_id: 'v2' }, render: null, qc: null });
  assert.deepEqual(stepsOf(failed).map((s) => s[0]), ['next', 'next', 'next', 'now', 'next']);
  assert.deepEqual(stepsOf(review()).map((s) => s[0]), ['done', 'done', 'done', 'now', 'next']);
});

/** [{ media, selector, body }] of a stylesheet (comments removed), brace matched. */
function rules(file, media = null, css = fs.readFileSync(new URL(`../public/v5/css/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) { depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0; j += 1; }
    const head = css.slice(i, open).trim();
    const body = css.slice(open + 1, j - 1);
    if (head.startsWith('@media')) out.push(...rules(file, head.replace(/^@media\s*/, ''), body));
    else for (const selector of head.split(',')) out.push({ media, selector: selector.trim().replace(/\s+/g, ' '), body });
    i = j;
  }
  return out;
}
const cssValue = (file, selector, prop, media = null) => {
  let found = null;
  for (const r of rules(file).filter((x) => x.selector === selector && x.media === media)) {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(r.body);
    if (m) found = m[1].trim();
  }
  return found;
};
const PHONE = '(max-width: 640px)';

test('Review: the step link is a 44 px target (the Review tests need 44)', () => {
  assert.equal(cssValue('review.css', '.rv-page .st-link', 'min-height'), '44px');
  assert.equal(cssValue('review.css', '.rv-page .st-link', 'min-width'), '44px');
});

test('phone: a done step keeps its name for a screen reader (hidden visually, not display: none) and its link is a usable width', () => {
  const display = cssValue('post.css', '.st.done span', 'display', PHONE);
  assert.notEqual(display, 'none');
  assert.ok(cssValue('post.css', '.st.done span', 'clip-path', PHONE), 'the label is clipped, not removed');
  assert.ok(Number.parseFloat(cssValue('post.css', '.st-link', 'min-width', PHONE)) >= 40);
});
