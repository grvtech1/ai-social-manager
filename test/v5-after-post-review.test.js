// UI3 D1a review round, the pure parts: which posts a time change reaches, the missed line, the year check, and the path filter on error words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { postStates } from '../public/v5/features/post/states.model.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { afterWhy, changeTimeCheck, moveAllowed } from '../public/v5/features/post/after-post.model.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { TZ, NOW } from './v5-after-post-standin.mjs';

const post = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'scheduled', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-10T11:00:00Z', ...over });
const OK = Object.freeze({ id: 'a1', revoked_at: null, revoked_reason: null });
const states = (posts, over = {}) => postStates({ posts, approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW, ...over });

test('item 1: Change time is offered only when the server would move every waiting post of the video, hidden older ones included', () => {
  const youtube = post({ id: 'y1' });
  const hidden = post({ id: 'i0', platform: 'instagram', state: 'missed', approval_id: 'a0', version_id: 'v1' });
  assert.equal(states([youtube])[0].act.primary.kind, 'changeTime');
  const both = states([youtube, hidden]);
  assert.equal(both.length, 1, 'the older post is not shown');
  assert.equal(both[0].act.primary, null, 'but the server would refuse to move the video because of it');
  assert.equal(states([youtube, { ...hidden, state: 'cancelled' }])[0].act.primary.kind, 'changeTime', 'an older post that is not waiting does not matter');
  assert.equal(states([youtube, { ...hidden, approval_id: 'a1' }])[0].act.primary.kind, 'changeTime', 'a hidden post made with the current approval is moved too');
});

test('item 1: Choose a new time follows the same rule; Try again on a missed post does not need it', () => {
  const missed = post({ id: 'y1', state: 'missed' });
  const hidden = post({ id: 'i0', platform: 'instagram', state: 'scheduled', approval_id: 'a0', version_id: 'v1' });
  const e = states([missed, hidden])[0];
  assert.equal(e.act.primary.kind, 'tryAgain');
  assert.equal(e.act.secondary, null);
  assert.equal(states([missed])[0].act.primary.kind, 'chooseTime');
});

test('item 1: moveAllowed reads the whole list and needs a current approval', () => {
  assert.equal(moveAllowed([post()], 'a1'), true);
  assert.equal(moveAllowed([post(), post({ id: 'x', approval_id: 'a0', state: 'missed' })], 'a1'), false);
  assert.equal(moveAllowed([post()], null), false);
  assert.equal(moveAllowed([], 'a1'), true);
});

test('item 1: the screen\'s data (fromDetail) uses every post of the video, shown or not', () => {
  const detail = { item: { id: 'c1', state: 'scheduled' }, version: { id: 'v2' }, render: { id: 'r1' },
    approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }],
    posts: [post({ id: 'y1' }), post({ id: 'i0', platform: 'instagram', state: 'missed', approval_id: 'a0', version_id: 'v1' })] };
  const data = fromDetail({ detail, settings: { publishing: { timezone: TZ } }, now: NOW });
  assert.equal(data.states.length, 1);
  assert.equal(data.states[0].act.primary, null);
  const alone = fromDetail({ detail: { ...detail, posts: [detail.posts[0]] }, settings: { publishing: { timezone: TZ } }, now: NOW });
  assert.equal(alone.states[0].act.primary.kind, 'changeTime');
});

test('item 8: a missed line points at the button in its own row; without that button it keeps the old line', () => {
  const todo = (row, over) => states([row], over)[0].todo;
  assert.equal(todo(post({ state: 'missed' })), afterPost.says.missed);
  assert.equal(afterPost.says.missed, 'It did not go out. Press Choose a new time to pick another time, or Try again to send it now.');
  assert.equal(todo(post({ state: 'missed', approval_id: 'a0' })), 'It did not go out. Choose a new time below.');
  assert.doesNotMatch(afterPost.says.missed, /below/);
});

test('item 9: a year with more than four digits is refused in plain words, before anything is sent', () => {
  const check = (date, time = '18:30') => changeTimeCheck({ date, time, tz: TZ, now: NOW, posts: [], contentId: 'c1' });
  assert.deepEqual({ ...check('20261-12-08') }, { ok: false, message: afterPost.time.year, field: 'date' });
  assert.deepEqual({ ...check('123456-01-01') }, { ok: false, message: afterPost.time.year, field: 'date' });
  assert.equal(afterPost.time.year, 'Use a year with four digits, like 2026.');
  assert.equal(check('2026-12-08').ok, true);
  assert.deepEqual({ ...check('26-12-08') }, { ok: false, message: afterPost.time.pick, field: 'date' });
});

test('item 6: no file path reaches the page, whatever shape the server\'s words give it', () => {
  const why = (message, hint = '') => afterWhy(Object.assign(new Error(message), { hint }));
  assert.equal(why('cannot open \\\\fileserver\\share\\media\\video.mp4 now'), 'cannot open a file now');
  assert.equal(why('cannot read file:///D:/synthetic/data/video.mp4 now'), 'cannot read a file now');
  assert.equal(why('cannot open C:/Users/Sample Person/data/video.mp4 now'), 'cannot open a file now');
  assert.equal(why('C:\\Users\\Sample Person\\My Videos\\clip.mp4 failed'), 'a file failed');
  assert.equal(why('cannot open \\Users\\sample\\data\\video.mp4 now'), 'cannot open a file now');
  assert.equal(why('cannot open %USERPROFILE%\\data\\video.mp4 now'), 'cannot open a file now');
  assert.equal(why('copyfile \'C:\\Users\\Sample Person\\My Video.mp4\''), 'copyfile a file');
  assert.equal(why('cannot open ~/exports/video.mp4'), 'cannot open a file');
  assert.equal(why('failed', 'Look in /srv/synthetic/exports/x.mp4 first.'), 'failed. Look in a file first.');
  assert.equal(why('See https://example.com/page for help and/or more'), 'See https://example.com/page for help and/or more');
});

test('item 6: an odd error can never throw out of afterWhy', () => {
  assert.equal(afterWhy({ get message() { throw new Error('boom'); } }), afterPost.noAnswer);
  assert.equal(afterWhy({ message: { toString() { throw new Error('boom'); } } }), afterPost.noAnswer);
  assert.equal(afterWhy({ message: 'ok words', get hint() { throw new Error('boom'); } }), afterPost.noAnswer);
  assert.equal(afterWhy({ message: Symbol('odd') }), 'Symbol(odd)');
  assert.equal(afterWhy(undefined), afterPost.noAnswer);
});
