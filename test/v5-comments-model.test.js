// v5 Comments: the pure rules (order, tabs, words, the one main button, the length limit, the address). Made-up people only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, splitLater, tabsOf, shownItems, headline, chosen, neighbour, nextAfter, mainButton, replyProblem, viewOf, hashOf, cutOf } from '../public/v5/features/comments/comments.model.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const row = (id, category, more = {}) => ({
  id, platform: 'youtube', post_id: 'p1', remote_comment_id: `rc_${id}`, author: `Person ${id}`, text: `Comment ${id}`,
  published_at: '2026-12-20T09:00:00Z', fetched_at: '2026-12-20T09:00:00Z', category, status: 'new', draft_reply: null, source: 'api', needsCheck: false, sendJob: null, replyLimit: 500, ...more,
});
const posts = [{ id: 'p1', content_id: 'c1', title: 'Phone tricks', platform: 'youtube', remote_id: 'abcdefgh123' }];
const videos = [{ id: 'c1', title: 'Phone tricks', coverUrl: '/files/covers/c1.jpg' }];
const board = (rows) => buildBoard({ rows, posts, videos, now: NOW });

test('the order is corrections, questions, praise, other, flagged; inside a group the server order stays', () => {
  const { items } = board([row('o', 'other'), row('s', 'spam', { status: 'flagged' }), row('q1', 'question'), row('p', 'praise'), row('c', 'correction'), row('q2', 'question')]);
  assert.deepEqual(items.map((i) => i.id), ['c', 'q1', 'q2', 'p', 'o', 's']);
});

test('an item carries the video, its cover, the link to the comment, the age and the limit of the server', () => {
  const [item] = board([row('a', 'question')]).items;
  assert.equal(item.video.title, 'Phone tricks');
  assert.equal(item.cover, '/files/covers/c1.jpg');
  assert.match(item.url, /youtube\.com\/watch\?v=abcdefgh123&lc=rc_a/);
  assert.equal(item.age, '3 h ago');
  assert.equal(item.replyLimit, 500);
});

test('a video the app does not know, or a comment with none, has no cover and no link', () => {
  const [lost, none] = board([row('a', 'other', { post_id: 'nope' }), row('b', 'other', { post_id: null })]).items;
  assert.equal(lost.video, null);
  assert.equal(lost.hasPost, true);
  assert.equal(lost.cover, null);
  assert.equal(none.hasPost, false);
  assert.equal(none.url, null);
});

test('sent and ignored rows do not wait; a reply that is on its way is listed apart, not shown in the pile', () => {
  const rows = [row('a', 'question', { status: 'sent' }), row('b', 'question', { status: 'approved', sendJob: 'queued' }), row('c', 'question', { status: 'approved', sendJob: 'paused' }), row('d', 'question')];
  const { items, held } = board(rows);
  assert.deepEqual(items.map((i) => i.id), ['d']);
  assert.deepEqual(held.map((h) => [h.id, h.paused]), [['b', false], ['c', true]]);
});

test('a tab with nothing is not shown, except All and the open one; Later is its own pile', () => {
  const parts = splitLater(board([row('c', 'correction'), row('q', 'question'), row('z', 'question')]).items, ['z', 'gone']);
  assert.deepEqual(tabsOf(parts, 'all').map((t) => [t.key, t.n]), [['all', 2], ['correction', 1], ['question', 1], ['later', 1]]);
  assert.deepEqual(tabsOf(parts, 'praise').map((t) => t.key), ['all', 'correction', 'question', 'praise', 'later']);
  assert.equal(tabsOf(parts, 'praise').find((t) => t.key === 'praise').current, true);
  assert.deepEqual(shownItems(parts, 'all').map((i) => i.id), ['c', 'q']);
  assert.deepEqual(shownItems(parts, 'later').map((i) => i.id), ['z']);
  assert.deepEqual(shownItems(parts, 'question').map((i) => i.id), ['q']);
});

test('the line under the heading says it in words; one person with two comments is one person', () => {
  const rows = [row('c', 'correction'), row('q', 'question', { author: 'Asha' }), row('r', 'question', { author: 'Asha' }), row('s', 'spam', { status: 'flagged' }), row('l', 'praise')];
  assert.equal(headline(splitLater(board(rows).items, ['l'])), '2 people wait for an answer. 1 says something is wrong. 1 is in Later. 1 is flagged.');
  assert.equal(headline(splitLater(board([row('q', 'question')]).items, [])), '1 person waits for an answer.');
  assert.equal(headline(splitLater(board([row('s', 'spam', { status: 'flagged' })]).items, [])), 'Only 1 flagged comment is left.');
  assert.equal(headline(splitLater([], [])), 'No comments wait for an answer.');
});

test('the chosen one is the asked one, else the first; moving stops at the ends; after one leaves the next comes up', () => {
  const { items } = board([row('a', 'question'), row('b', 'question'), row('c', 'question')]);
  assert.equal(chosen(items, 'b').id, 'b');
  assert.equal(chosen(items, 'zzz').id, 'a');
  assert.equal(chosen([], null), null);
  assert.equal(neighbour(items, 'a', 1), 'b');
  assert.equal(neighbour(items, 'a', -1), 'a');
  assert.equal(neighbour(items, 'c', 1), 'c');
  assert.equal(neighbour(items, null, 1), 'a');
  assert.equal(nextAfter(items, 'b'), 'c');
  assert.equal(nextAfter(items, 'c'), 'b');
  assert.equal(nextAfter(items.slice(0, 1), 'a'), null);
});

test('one main button that says exactly what happens', () => {
  const [mine] = board([row('a', 'question')]).items;
  const [pasted] = board([row('b', 'question', { source: 'manual_import', remote_comment_id: 'manual:m1' })]).items;
  const [spam] = board([row('s', 'spam', { status: 'flagged' })]).items;
  const [check] = board([row('k', 'question', { status: 'sending', needsCheck: true, draft_reply: 'x y' })]).items;
  assert.deepEqual(mainButton(mine, { text: '' }), { kind: 'draft', label: 'Write a reply for me', disabled: false });
  assert.deepEqual(mainButton(mine, { text: '  ', drafting: true }), { kind: 'draft', label: 'Writing…', disabled: true });
  assert.deepEqual(mainButton(mine, { text: 'Thanks' }), { kind: 'send', label: 'Send this reply', disabled: false });
  assert.deepEqual(mainButton(mine, { text: 'Thanks', connected: false }), { kind: 'copy', label: 'Copy this reply', disabled: false });
  assert.deepEqual(mainButton(pasted, { text: 'Thanks' }), { kind: 'copy', label: 'Copy this reply', disabled: false });
  assert.equal(mainButton(spam, { text: '' }), null);
  assert.equal(mainButton(check, { text: 'x y' }), null, 'a check has its own two buttons, never a main one');
  assert.equal(mainButton(mine, { text: 'a'.repeat(501) }).disabled, true);
  assert.equal(mainButton(mine, { text: 'Short answer: [your answer].' }).disabled, true);
});

test('the reply limit and a placeholder that was left in', () => {
  assert.equal(replyProblem('a'.repeat(500), 500), null);
  assert.deepEqual(replyProblem('a'.repeat(503), 500), { kind: 'over', by: 3 });
  assert.deepEqual(replyProblem('Yes [your answer]', 500), { kind: 'placeholder' });
  assert.deepEqual(replyProblem('Price is [check the price]', 500), { kind: 'placeholder' });
  assert.deepEqual(replyProblem('Use [Ctrl] and C', 500), { kind: 'placeholder' }, 'anything left in square brackets stops it: a public reply is not the place to guess');
  assert.equal(replyProblem('Use Ctrl and C (twice)', 500), null);
});

test('the address holds the group, the comment and the tool; anything else is ignored', () => {
  assert.deepEqual(viewOf({ cat: 'later', id: 'cmt_1' }), { cat: 'later', id: 'cmt_1', view: '' });
  assert.deepEqual(viewOf({ cat: 'nonsense', view: 'dm' }), { cat: 'all', id: null, view: 'dm' });
  assert.deepEqual(viewOf({ view: 'x' }), { cat: 'all', id: null, view: '' });
  assert.equal(hashOf({ cat: 'all', id: null }), '#/comments');
  assert.equal(hashOf({ cat: 'question', id: 'a b' }), '#/comments?cat=question&id=a+b');
});

test('a list the server cut at 200 is never given as the whole count', () => {
  const rows = [...Array.from({ length: 199 }, (_, i) => row(`q${i}`, 'question')), row('c', 'correction')];
  const parts = splitLater(board(rows).items, []);
  const cut = cutOf({ rows, count: { waiting: 208, wrong: 1 }, parts, hidden: new Set() });
  assert.equal(headline(parts, cut), '208 comments wait for an answer. 1 says something is wrong. The newest 200 are here; older ones come in as you answer these.');
  assert.equal(headline(parts, cutOf({ rows, count: null, parts, hidden: new Set() })), 'More than 200 comments wait for an answer. The newest 200 are here; older ones come in as you answer these.');
  assert.equal(cutOf({ rows, count: { waiting: 200, wrong: 1 }, parts, hidden: new Set() }), null, 'exactly 200 is all of them');
  assert.equal(cutOf({ rows: rows.slice(0, 5), count: { waiting: 5 }, parts, hidden: new Set() }), null);
  // one he has just answered is off the count before the next reading
  const less = splitLater(board(rows).items.filter((i) => i.id !== 'q0'), []);
  assert.equal(cutOf({ rows, count: { waiting: 208, wrong: 1 }, parts: less, hidden: new Set(['q0']) }).total, 207);
});
