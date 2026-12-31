// The quiet Check screen, page side (31 Dec): what must be looked at before a post stands first and open, then what is new
// in this video; the warnings his last approved videos had too are one closed line. Nothing is dropped. Pure: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { problemsView } from '../public/v5/features/review/checks.view.js';
import { reasonText } from '../public/v5/strings/check-reasons.js';
import { faultText } from '../public/v5/strings/checks.js';
import { durationCheck } from '../src/qc/checks.js';

const check = (id, status = 'warn', detail = 'd') => ({ id, status, label: id, detail });
const detail = (checks, qcFold) => ({
  item: { id: 'cnt_1', title: 'A video', language: 'english', state: 'review_required', current_version_id: 'v1' },
  version: { id: 'v1', version_no: 1, package: {} },
  render: { id: 'r1', status: 'succeeded' },
  qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks },
  qcOverridable: [], approvals: [], posts: [], urls: { video: '/files/media/a.mp4' },
  ...(qcFold ? { qcFold } : {}),
});
const model = (checks, qcFold) => reviewModel(detail(checks, qcFold), { now: Date.parse('2026-12-31T10:00:00Z'), tz: 'Asia/Kolkata' });
const shape = (m) => m.groups.map((g) => [g.key, g.checks.map((c) => c.id)]);
const CHECKS = [check('writing.human'), check('assets.rights'), check('hook.rehook'), check('title.keyword'), check('video.format', 'pass')];
const FOLD = { care: ['assets.rights'], small: ['writing.human', 'title.keyword'] };

test('the warnings stand in three piles: before a post, new in this video, the same as his last videos', () => {
  const m = model(CHECKS, FOLD);
  assert.deepEqual(shape(m), [['care', ['assets.rights']], ['warn', ['hook.rehook']], ['small', ['writing.human', 'title.keyword']], ['passed', ['video.format']]]);
  assert.equal(m.verdict.say, '2 things to look at', 'the small notes are not counted');
  assert.equal(m.firstOpen, 'assets.rights');
});

test('a fail is never in a folded pile, whatever the server says', () => {
  const m = model([check('writing.human', 'fail'), check('title.keyword')], { care: [], small: ['writing.human', 'title.keyword'] });
  assert.deepEqual(shape(m), [['fix', ['writing.human']], ['small', ['title.keyword']]]);
  assert.equal(m.verdict.ready, false);
});

test('the screen: what matters open, the small notes in one closed line under it, with every one of them inside', () => {
  const out = String(problemsView(model(CHECKS, FOLD), { verdict: true }));
  const [open, folded] = out.split('<details');
  assert.match(open, /Check before you post/);
  assert.match(open, /New in this video/);
  assert.doesNotMatch(open, /data-check="writing\.human"/);
  assert.match(folded, /rv-small"><summary><b>2 small notes, same as your last videos<\/b>/);
  assert.doesNotMatch(folded, /^[^>]* open/, 'closed');
  assert.match(folded, /data-check="writing\.human"[\s\S]*data-check="title\.keyword"/);
});

test('only small notes: ready, and it says nothing is new', () => {
  const m = model([check('writing.human')], { care: [], small: ['writing.human'] });
  assert.equal(m.verdict.ready, true);
  const out = String(problemsView(m, { verdict: true }));
  assert.match(out, /Nothing new to look at/);
  assert.match(out, /1 small note, same as your last videos/);
  assert.doesNotMatch(out, /rv-problems/);
});

test('with no word from the server every warning is shown as new', () => {
  assert.deepEqual(shape(model([check('writing.human')])), [['warn', ['writing.human']]]);
});

test('the Facebook version check leads to the screen where the version is made', () => {
  const m = model([check('facebook.version')], { care: ['facebook.version'], small: [] });
  assert.equal(m.groups[0].checks[0].to.href, '#/post/cnt_1');
});

test('the length sentences the server writes now are said in the app\'s own words', () => {
  const say = (c) => reasonText(c);
  assert.equal(say(durationCheck(40, { platforms: ['youtube'], own: [62, 71, 80] })), 'It is 40 s long. Your last posted videos were 62 to 80 s.');
  assert.equal(faultText(durationCheck(40, { platforms: ['youtube'], own: [62, 71, 80] })), 'The length is not like your last videos');
  assert.equal(say(durationCheck(200, { platforms: ['youtube'] })), 'It is 200 s long: too long for YouTube Shorts (3 min at most).');
  assert.equal(say(durationCheck(2, { platforms: ['instagram'] })), 'It is 2 s long. Instagram Reels need at least 3 s.');
});
