// R4-V2 P6-B2: the triage logic of the Inbox (and of Ideas, which share public/v2/ui/pp-triage.js). Dependency-free: node built-ins only.
// Part 1 (pp-triage.js): the queue model (selection, J/K, filter, take / untake, later, counts), the 9-row window, the keyboard model
// (Enter keeps or sends, L later, X drop, E edit, U undo, J / K) and the 80 px swipe. Part 2 (inbox.model.js) and part 3 (inbox.actions.js)
// are added below as they are built.
// The modules import html/raw through core/dom.js, which pulls in the v1 lib.js; lib.js reads `document` once when it loads, so a tiny stub
// stands in for it here (the same trick as test/v2-ui-primitives.test.js).
// Run: node --test test/v2-triage-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRules, selectors, declarations } from './v2-css-util.mjs';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const T = await import('../public/v2/ui/pp-triage.js');
const M = await import('../public/v2/features/inbox/inbox.model.js');
const A = await import('../public/v2/features/inbox/inbox.actions.js');
const F = await import('../public/v2/ui/category-filter.js');
const V = await import('../public/v2/features/inbox/inbox.view.js');

const make = (n, cats = ['question', 'praise', 'other']) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, cat: cats[i % cats.length], text: `Comment ${i + 1}` }));
const ids = (list) => list.map((x) => x.id);

// ---------- the queue model ----------
test('makeQueue: frozen, everything open, nothing done yet, the first item is current', () => {
  const q = T.makeQueue(make(44));
  assert.equal(q.items.length, 44);
  assert.equal(q.done, 0);
  assert.equal(q.cat, 'all');
  assert.equal(T.current(q).id, 'c1');
  assert.ok(Object.isFrozen(q) && Object.isFrozen(q.items));
});

test('visible: the filter keeps one category; "all" keeps everything; the order is the queue order', () => {
  const q = T.makeQueue(make(9));
  assert.deepEqual(ids(T.visible(q)), ids(make(9)));
  assert.deepEqual(ids(T.visible(T.setCat(q, 'praise'))), ['c2', 'c5', 'c8']);
});

test('setCat resets the selection to the first item of the group', () => {
  const q = T.select(T.makeQueue(make(9)), 'c3');
  assert.equal(T.current(q).id, 'c3');
  const g = T.setCat(q, 'other');
  assert.equal(g.cat, 'other');
  assert.equal(T.current(g).id, 'c3');
  assert.equal(T.current(T.setCat(q, 'praise')).id, 'c2');
});

test('select ignores an id that is not in the visible list', () => {
  const q = T.setCat(T.makeQueue(make(9)), 'praise');
  assert.equal(T.select(q, 'c1'), q);
  assert.equal(T.current(T.select(q, 'c5')).id, 'c5');
});

test('step (J / K): moves inside the visible list and stops at both ends', () => {
  let q = T.makeQueue(make(3));
  q = T.step(q, 1);
  assert.equal(T.current(q).id, 'c2');
  q = T.step(T.step(q, 1), 1);
  assert.equal(T.current(q).id, 'c3', 'stops at the last item');
  q = T.step(T.step(T.step(q, -1), -1), -1);
  assert.equal(T.current(q).id, 'c1', 'stops at the first item');
});

test('step follows the filter: J skips items of other groups', () => {
  const q = T.setCat(T.makeQueue(make(9)), 'praise');
  assert.equal(T.current(T.step(q, 1)).id, 'c5');
});

test('take (Enter sends 44 -> 43): the item leaves, done counts up, the next one in line is current', () => {
  const q = T.makeQueue(make(44));
  const { queue, record } = T.take(q, 'c1');
  assert.equal(queue.items.length, 43);
  assert.equal(queue.done, 1);
  assert.equal(T.current(queue).id, 'c2');
  assert.equal(record.item.id, 'c1');
  assert.equal(q.items.length, 44, 'the old queue is not edited');
});

test('take on the last item moves the selection to the one before it; on the only item the queue is empty', () => {
  const q = T.select(T.makeQueue(make(3)), 'c3');
  assert.equal(T.current(T.take(q, 'c3').queue).id, 'c2');
  const one = T.take(T.makeQueue(make(1)), 'c1').queue;
  assert.equal(T.current(one), null);
  assert.equal(one.items.length, 0);
});

test('take follows the filter: the next item is the next one of the same group', () => {
  const q = T.select(T.setCat(T.makeQueue(make(9)), 'praise'), 'c2');
  assert.equal(T.current(T.take(q, 'c2').queue).id, 'c5');
});

test('take of an unknown id changes nothing', () => {
  assert.equal(T.take(T.makeQueue(make(3)), 'nope'), null);
});

test('untake (U): the item is back at its place, done counts down, it is the selected one again', () => {
  const q = T.makeQueue(make(5));
  const mid = T.select(q, 'c3');
  const { queue, record } = T.take(mid, 'c3');
  const back = T.untake(queue, record);
  assert.deepEqual(ids(back.items), ids(q.items));
  assert.equal(back.done, 0);
  assert.equal(T.current(back).id, 'c3');
});

test('untake puts an item back even when other items left meanwhile (the place is clamped)', () => {
  const q = T.makeQueue(make(4));
  const a = T.take(q, 'c4');
  const b = T.take(a.queue, 'c3');
  const c = T.take(b.queue, 'c2');
  const back = T.untake(c.queue, a.record);
  assert.deepEqual(ids(back.items), ['c1', 'c4']);
  assert.equal(back.done, 2);
});

test('defer (L): the item goes to the back, done does not change, the next one is current', () => {
  const q = T.makeQueue(make(4));
  const d = T.defer(q, 'c1');
  assert.deepEqual(ids(d.items), ['c2', 'c3', 'c4', 'c1']);
  assert.equal(d.done, 0);
  assert.equal(T.current(d).id, 'c2');
});

test('defer on the last item selects the one before it; on the only item it stays selected', () => {
  const q = T.select(T.makeQueue(make(3)), 'c3');
  const d = T.defer(q, 'c3');
  assert.deepEqual(ids(d.items), ['c1', 'c2', 'c3']);
  assert.equal(T.current(d).id, 'c2');
  assert.equal(T.current(T.defer(T.makeQueue(make(1)), 'c1')).id, 'c1');
});

test('patchItem replaces one item and keeps the rest (the same objects)', () => {
  const q = T.makeQueue(make(3));
  const p = T.patchItem(q, 'c2', { draft: 'Thanks!' });
  assert.equal(p.items[1].draft, 'Thanks!');
  assert.equal(p.items[0], q.items[0]);
  assert.equal(q.items[1].draft, undefined);
  assert.equal(T.patchItem(q, 'nope', { draft: 'x' }), q);
});

test('mergeIn: new comments go on top, known ones and skipped ones do not, the selection and the done count stay', () => {
  const q = T.select(T.makeQueue(make(3)), 'c2');
  const m = T.mergeIn(q, [{ id: 'n1', cat: 'question' }, { id: 'c1', cat: 'other' }, { id: 'sent1', cat: 'praise' }], ['sent1']);
  assert.deepEqual(ids(m.items), ['n1', 'c1', 'c2', 'c3']);
  assert.equal(T.current(m).id, 'c2');
  assert.equal(T.mergeIn(q, [], []), q);
});

test('counts: all, and one number per group; the groups add up to all', () => {
  const q = T.makeQueue(make(44));
  const c = T.counts(q);
  assert.equal(c.all, 44);
  assert.equal(Object.values(c.byCat).reduce((s, n) => s + n, 0), 44);
  assert.equal(c.byCat.question, 15);
  const after = T.counts(T.take(q, 'c1').queue);
  assert.equal(after.all, 43);
  assert.equal(after.byCat.question, 14);
});

// ---------- the 9-row window ----------
test('queueWindow: 9 rows and "And N more"; the current item is always inside the rows', () => {
  const list = make(44);
  const top = T.queueWindow(list, 'c1');
  assert.equal(top.rows.length, 9);
  assert.equal(top.hidden, 35);
  assert.equal(top.rows[0].id, 'c1');
  const deep = T.queueWindow(list, 'c30');
  assert.equal(deep.rows.length, 9);
  assert.ok(ids(deep.rows).includes('c30'));
  assert.equal(deep.hidden, 35);
  const end = T.queueWindow(list, 'c44');
  assert.equal(end.rows.at(-1).id, 'c44');
});

test('queueWindow: a short list is shown whole and nothing is hidden', () => {
  const w = T.queueWindow(make(4), 'c2');
  assert.equal(w.rows.length, 4);
  assert.equal(w.hidden, 0);
  assert.deepEqual(T.queueWindow([], null), { rows: [], hidden: 0 });
});

// ---------- the swipe ----------
test('swipeIntent: right = keep, left = drop, only past 80 px and without much sideways drift', () => {
  assert.equal(T.swipeIntent(81, 0), 'keep');
  assert.equal(T.swipeIntent(-81, 10), 'drop');
  assert.equal(T.swipeIntent(80, 0), null, '80 px is not enough');
  assert.equal(T.swipeIntent(200, 60), null, '60 px of drift is a scroll, not a swipe');
  assert.equal(T.swipeIntent(200, -59), 'keep');
  assert.equal(T.swipeIntent(10, 0), null);
});

// ---------- the keyboard model (plan 2.6) ----------
const press = (key, extra = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...extra });
const free = { typing: false, editing: false, overlay: false, singleKeys: true, onControl: false, onRow: false };

test('keyIntent: Enter keeps or sends, L later, X drops, E edits, U undoes, J next, K previous', () => {
  assert.equal(T.keyIntent(press('Enter'), free), 'keep');
  assert.equal(T.keyIntent(press('l'), free), 'later');
  assert.equal(T.keyIntent(press('x'), free), 'drop');
  assert.equal(T.keyIntent(press('e'), free), 'edit');
  assert.equal(T.keyIntent(press('u'), free), 'undo');
  assert.equal(T.keyIntent(press('j'), free), 'next');
  assert.equal(T.keyIntent(press('k'), free), 'prev');
  assert.equal(T.keyIntent(press('L'), free), 'later', 'caps lock');
});

test('keyIntent: nothing fires while typing, while a dialog is open, with Ctrl / Meta / Alt / Shift, or while composing', () => {
  for (const key of ['Enter', 'l', 'x', 'e', 'u', 'j', 'k']) {
    assert.equal(T.keyIntent(press(key), { ...free, typing: true }), null, `${key} while typing`);
    assert.equal(T.keyIntent(press(key), { ...free, overlay: true }), null, `${key} in a dialog`);
    assert.equal(T.keyIntent(press(key, { ctrlKey: true }), free), null, `Ctrl+${key}`);
    assert.equal(T.keyIntent(press(key, { metaKey: true }), free), null, `Meta+${key}`);
    assert.equal(T.keyIntent(press(key, { altKey: true }), free), null, `Alt+${key}`);
    assert.equal(T.keyIntent(press(key, { shiftKey: true }), free), null, `Shift+${key}`);
    assert.equal(T.keyIntent(press(key, { isComposing: true }), free), null, `${key} while composing`);
  }
  assert.equal(T.keyIntent(press('q'), free), null, 'a key the queue does not use');
});

test('keyIntent: with single-key shortcuts turned off nothing fires (WCAG 2.1.4); buttons still work by click', () => {
  for (const key of ['Enter', 'l', 'x', 'e', 'u', 'j', 'k']) assert.equal(T.keyIntent(press(key), { ...free, singleKeys: false }), null, key);
});

test('keyIntent: Enter on a button or link does that control\'s own job, but on a queue row it keeps (J then Enter)', () => {
  assert.equal(T.keyIntent(press('Enter'), { ...free, onControl: true }), null);
  assert.equal(T.keyIntent(press('Enter'), { ...free, onControl: true, onRow: true }), 'keep');
});

test('keyIntent: a held key does not repeat Enter, L, X, E or U; J and K may repeat', () => {
  for (const key of ['Enter', 'l', 'x', 'e', 'u']) assert.equal(T.keyIntent(press(key, { repeat: true }), free), null, key);
  assert.equal(T.keyIntent(press('j', { repeat: true }), free), 'next');
});

test('keyIntent: the arrow keys move the queue with single-key shortcuts on or off (WCAG 2.1.4 is about character keys)', () => {
  assert.equal(T.keyIntent(press('ArrowDown'), free), 'next');
  assert.equal(T.keyIntent(press('ArrowUp'), free), 'prev');
  const off = { ...free, singleKeys: false };
  assert.equal(T.keyIntent(press('ArrowDown'), off), 'next', 'the other comments stay reachable');
  assert.equal(T.keyIntent(press('ArrowUp', { repeat: true }), off), 'prev', 'a held arrow keeps moving');
  assert.equal(T.keyIntent(press('j'), off), null, 'letters are still off');
  assert.equal(T.keyIntent(press('ArrowDown'), { ...off, onControl: true, onRow: true }), 'next', 'on a queue row too');
});

test('keyIntent: an arrow is left alone while typing, in a dialog, with a modifier, in the draft editor, and on a widget that uses the arrows itself', () => {
  assert.equal(T.keyIntent(press('ArrowDown'), { ...free, typing: true }), null);
  assert.equal(T.keyIntent(press('ArrowDown'), { ...free, overlay: true }), null);
  assert.equal(T.keyIntent(press('ArrowDown', { ctrlKey: true }), free), null);
  assert.equal(T.keyIntent(press('ArrowDown', { shiftKey: true }), free), null);
  assert.equal(T.keyIntent(press('ArrowDown'), { ...free, arrowWidget: true }), null, 'a radio group, a select, a slider');
  assert.equal(T.keyIntent(press('ArrowDown'), { ...free, typing: true, editing: true }), null);
});

test('keyIntent: in the draft editor Ctrl+Enter sends, Esc leaves the editor, everything else is typing', () => {
  const ed = { ...free, typing: true, editing: true };
  assert.equal(T.keyIntent(press('Enter', { ctrlKey: true }), ed), 'keep');
  assert.equal(T.keyIntent(press('Enter', { metaKey: true }), ed), 'keep');
  assert.equal(T.keyIntent(press('Escape'), ed), 'cancelEdit');
  assert.equal(T.keyIntent(press('Enter'), ed), null, 'plain Enter is a new line');
  assert.equal(T.keyIntent(press('x'), ed), null);
  assert.equal(T.keyIntent(press('Escape'), free), null, 'Esc outside the editor is not ours');
});

// ---------- part 2: the Inbox model (inbox.model.js): real comment rows -> queue items ----------
const NOW = Date.parse('2026-11-06T12:00:00.000Z');
const row = (n, extra = {}) => ({
  id: `cmt_${n}`, platform: 'youtube', post_id: 'post_1', remote_comment_id: `r${n}`, author: 'Ravi Kumar', text: 'How do I turn this on?', published_at: '2026-11-06T10:00:00.000Z',
  fetched_at: '2026-11-06T10:05:00.000Z', category: 'question', status: 'new', draft_reply: null, source: 'api', ...extra,
});
const POSTS = [{ id: 'post_1', content_id: 'vid_1', title: 'Google TV in one minute', platform: 'youtube' }];

test('categoryOf: the six v1 categories become five groups; spam and sensitive are one group, "flagged"', () => {
  assert.deepEqual(M.CATS, ['question', 'correction', 'praise', 'other', 'flagged']);
  assert.equal(M.categoryOf(row(1, { category: 'question' })), 'question');
  assert.equal(M.categoryOf(row(1, { category: 'correction' })), 'correction');
  assert.equal(M.categoryOf(row(1, { category: 'praise' })), 'praise');
  assert.equal(M.categoryOf(row(1, { category: 'other' })), 'other');
  assert.equal(M.categoryOf(row(1, { category: 'spam', status: 'flagged' })), 'flagged');
  assert.equal(M.categoryOf(row(1, { category: 'sensitive', status: 'flagged' })), 'flagged');
  assert.equal(M.categoryOf(row(1, { category: 'something new' })), 'other', 'an unknown category is still shown');
  assert.equal(M.categoryOf(row(1, { category: 'other', status: 'flagged' })), 'flagged');
});

test('isQueued: new, drafted and flagged comments wait; an approved one waits only if the app can send it; sent, sending and ignored do not', () => {
  for (const status of ['new', 'drafted', 'flagged']) assert.equal(M.isQueued(row(1, { status })), true, status);
  assert.equal(M.isQueued(row(1, { status: 'approved' })), true, 'approved and sendable (a send that failed)');
  assert.equal(M.isQueued(row(1, { status: 'approved', source: 'manual_import', remote_comment_id: null })), false, 'approved by hand: done');
  for (const status of ['sending', 'sent', 'ignored']) assert.equal(M.isQueued(row(1, { status })), false, status);
});

test('toItem: a link to the comment on its platform: YouTube opens the video at that comment, Instagram the post; only https; none without a post', () => {
  const post = (extra) => [{ id: 'post_1', content_id: 'vid_1', title: 'T', ...extra }];
  const url = (extra, rowExtra = {}) => M.toItem(row(1, { remote_comment_id: 'Ugx9', ...rowExtra }), { posts: post(extra), now: NOW }).url;
  assert.equal(url({ remote_id: 'abc123', remote_url: 'https://www.youtube.com/watch?v=abc123' }), 'https://www.youtube.com/watch?v=abc123&lc=Ugx9');
  assert.equal(url({ remote_id: 'abc123', remote_url: null }), 'https://www.youtube.com/watch?v=abc123&lc=Ugx9', 'built from the video id');
  assert.equal(url({ remote_id: 'abc123', remote_url: 'https://youtube.com/shorts/abc123' }), 'https://www.youtube.com/watch?v=abc123&lc=Ugx9');
  assert.equal(url({ remote_url: 'https://www.instagram.com/reel/XYZ/' }, { platform: 'instagram' }), 'https://www.instagram.com/reel/XYZ/');
  assert.equal(url({ remote_url: 'javascript:alert(1)' }, { platform: 'instagram' }), null);
  assert.equal(url({ remote_url: 'http://www.instagram.com/reel/XYZ/' }, { platform: 'instagram' }), null, 'https only');
  assert.equal(url({ remote_id: 'bad id"><x', remote_url: null }), null, 'a video id that is not a plain id is not trusted');
  assert.equal(url({}), null);
  assert.equal(M.toItem(row(2), { posts: [], now: NOW }).url, null);
  assert.equal(url({ remote_id: 'abc123' }, { remote_comment_id: null }), 'https://www.youtube.com/watch?v=abc123', 'an imported comment links to the video');
});

test('planOf: a reply that may already be on the platform is "check": Enter never sends it', () => {
  const it = M.toItem(row(1, { draft_reply: 'Thanks' }), { posts: POSTS, now: NOW });
  assert.equal(M.planOf(it), 'send');
  assert.equal(M.planOf({ ...it, sendState: 'again' }), 'send', 'safe to send again: the same plan, another label');
  assert.equal(M.planOf({ ...it, sendState: 'check' }), 'check');
  assert.equal(M.planOf({ ...it, cat: 'flagged', sendState: 'check' }), 'drop', 'flagged still wins');
});

test('toItem: a comment row becomes one item with a group, a name, a video and a language', () => {
  const it = M.toItem(row(1, { draft_reply: 'Open Settings, then Display.' }), { posts: POSTS, now: NOW });
  assert.equal(it.id, 'cmt_1');
  assert.equal(it.cat, 'question');
  assert.equal(it.platform, 'youtube');
  assert.equal(it.platformName, 'YouTube');
  assert.equal(it.author, 'Ravi Kumar');
  assert.equal(it.initials, 'RK');
  assert.equal(it.draft, 'Open Settings, then Display.');
  assert.equal(it.canSend, true);
  assert.deepEqual(it.video, { id: 'vid_1', title: 'Google TV in one minute' });
  assert.equal(it.age, '2 h ago');
  assert.equal(it.lang, '');
  assert.equal(it.status, 'new');
});

test('toItem: no author -> "viewer"; a post that is not known -> no video; an imported comment cannot be sent by the app', () => {
  const it = M.toItem(row(2, { author: '', post_id: 'gone', source: 'manual_import', remote_comment_id: null, platform: 'instagram' }), { posts: POSTS, now: NOW });
  assert.equal(it.author, 'viewer');
  assert.equal(it.initials, 'V');
  assert.equal(it.video, null);
  assert.equal(it.canSend, false);
  assert.equal(it.platformName, 'Instagram');
  assert.equal(M.toItem(row(3, { post_id: null }), { posts: POSTS, now: NOW }).video, null);
});

test('toItem keeps text as text: nothing is turned into markup here (the view escapes it)', () => {
  const evil = '<img src=x onerror=alert(1)> & "quotes"';
  assert.equal(M.toItem(row(4, { text: evil, author: evil }), { posts: [], now: NOW }).text, evil);
});

test('toItems: only the comments that wait, in the order the server gave them', () => {
  const list = [row(1), row(2, { status: 'sent' }), row(3, { status: 'drafted' }), row(4, { status: 'ignored' }), row(5, { category: 'spam', status: 'flagged' })];
  assert.deepEqual(ids(M.toItems(list, { posts: POSTS, now: NOW })), ['cmt_1', 'cmt_3', 'cmt_5']);
});

test('commentLang: Hinglish (Hindi in Roman letters) is hi-Latn, Hindi script is hi, English has no tag', () => {
  assert.equal(M.commentLang('Bhai ye kaise kaam karta hai?'), 'hi-Latn');
  assert.equal(M.commentLang('Bahut accha video, shukriya'), 'hi-Latn');
  assert.equal(M.commentLang('nahi'), 'hi-Latn', 'one clear word in a very short comment');
  assert.equal(M.commentLang('kya baat hai'), 'hi-Latn');
  assert.equal(M.commentLang('यह वीडियो बहुत अच्छा है'), 'hi');
  assert.equal(M.commentLang('Great video, thanks for sharing this with us'), '');
  assert.equal(M.commentLang('Is this wrong? It does not work for me'), '');
  assert.equal(M.commentLang('Ko Samui trip tips?'), '', 'a name is not Hinglish');
  assert.equal(M.commentLang('The hai in this sentence is alone but the sentence is long'), '', 'one marker in a long English comment');
  assert.equal(M.commentLang(''), '');
  assert.equal(M.commentLang(null), '');
});

test('initials: first letters of the first two words; emoji and empty names do not break it', () => {
  assert.equal(M.initials('Ravi Kumar'), 'RK');
  assert.equal(M.initials('ravi'), 'R');
  assert.equal(M.initials('  anita   devi   sharma '), 'AD');
  assert.equal(M.initials('\u{1F600} fan'), '\u{1F600}F');
  assert.equal(M.initials(''), '?');
  assert.equal(M.initials(null), '?');
});

test('ageText: just now, minutes, hours, days; a bad date says nothing', () => {
  const at = (ms) => new Date(NOW - ms).toISOString();
  assert.equal(M.ageText(at(20_000), NOW), 'just now');
  assert.equal(M.ageText(at(5 * 60_000), NOW), '5 min ago');
  assert.equal(M.ageText(at(3 * 3_600_000), NOW), '3 h ago');
  assert.equal(M.ageText(at(24 * 3_600_000), NOW), '1 day ago');
  assert.equal(M.ageText(at(3 * 86_400_000), NOW), '3 days ago');
  assert.equal(M.ageText('not a date', NOW), '');
  assert.equal(M.ageText(null, NOW), '');
  assert.equal(M.ageText(new Date(NOW + 60_000).toISOString(), NOW), 'just now', 'a clock a little ahead is not "in the future"');
});

test('planOf: what Enter does on the card (one primary): write a draft, send, copy, or drop', () => {
  const item = (extra) => M.toItem(row(1, extra), { posts: POSTS, now: NOW });
  assert.equal(M.planOf(item({ draft_reply: null })), 'draft');
  assert.equal(M.planOf(item({ draft_reply: '   ' })), 'draft');
  assert.equal(M.planOf(item({ draft_reply: 'Thanks!' })), 'send');
  assert.equal(M.planOf(item({ draft_reply: 'Thanks!', source: 'manual_import', remote_comment_id: null })), 'copy');
  assert.equal(M.planOf(item({ category: 'spam', status: 'flagged', draft_reply: null })), 'drop');
  assert.equal(M.planOf(item({ category: 'sensitive', status: 'flagged', draft_reply: 'x' })), 'drop');
});

test('parseView / hashFor: ?cat= and ?id= round-trip; bad values fall back to All and no selection', () => {
  assert.deepEqual(M.parseView({ cat: 'question', id: 'cmt_9' }), { cat: 'question', id: 'cmt_9' });
  assert.deepEqual(M.parseView({ cat: 'nope' }), { cat: 'all', id: null });
  assert.deepEqual(M.parseView({}), { cat: 'all', id: null });
  assert.deepEqual(M.parseView({ cat: '__proto__', id: '' }), { cat: 'all', id: null });
  assert.equal(M.hashFor({ cat: 'all', id: null }), '#/inbox');
  assert.equal(M.hashFor({ cat: 'question', id: null }), '#/inbox?cat=question');
  assert.equal(M.hashFor({ cat: 'all', id: 'cmt_9' }), '#/inbox?id=cmt_9');
  assert.equal(M.hashFor({ cat: 'praise', id: 'cmt_9' }), '#/inbox?cat=praise&id=cmt_9');
});

test('daySummary and filterOptions come from the same counts: the groups add up to the total', () => {
  const q = T.makeQueue(M.toItems([row(1), row(2, { category: 'praise' }), row(3, { category: 'praise' }), row(4, { category: 'spam', status: 'flagged' })], { posts: POSTS, now: NOW }));
  const c = T.counts(q);
  const s = M.daySummary(c);
  assert.equal(s.empty, false);
  assert.equal(s.strong, '4 comments');
  assert.match(s.text, /^4 comments are waiting: 1 question, 2 praise, 1 flagged\./);
  const o = M.filterOptions(c, 'all');
  assert.deepEqual(o.map((x) => x.value), ['all', 'question', 'praise', 'flagged'], 'groups with nothing in them are left out');
  assert.equal(o[0].n, 4);
  assert.equal(o.slice(1).reduce((n, x) => n + x.n, 0), o[0].n, 'the groups add up to All');
  assert.equal(o[1].label, 'Questions');
});

test('daySummary and filterOptions say "or more" when the server cap of 200 comments was hit (the numbers are a floor)', () => {
  const c = { all: 44, byCat: { question: 40, praise: 4 } };
  const s = M.daySummary(c, { capped: true });
  assert.equal(s.strong, '44 or more comments');
  assert.match(s.text, /^44 or more comments are waiting: 40 questions, 4 praise\./);
  assert.equal(M.filterOptions(c, 'all', { capped: true })[0].n, '44+');
  assert.equal(M.filterOptions(c, 'all', { capped: true })[1].n, 40, 'a group keeps its plain number');
  assert.equal(M.daySummary(c).strong, '44 comments', 'not capped: as before');
  assert.equal(M.filterOptions(c, 'all')[0].n, 44);
  assert.equal(M.daySummary({ all: 0, byCat: {} }, { capped: true }).empty, true, 'nothing waiting is still nothing');
});

test('daySummary: one comment is singular; none says so; filterOptions keeps the open group even at zero', () => {
  assert.match(M.daySummary({ all: 1, byCat: { question: 1 } }).text, /^1 comment is waiting: 1 question\./);
  const none = M.daySummary({ all: 0, byCat: {} });
  assert.equal(none.empty, true);
  assert.equal(none.text, 'No comments are waiting for you.');
  assert.deepEqual(M.filterOptions({ all: 3, byCat: { other: 3 } }, 'question').map((x) => x.value), ['all', 'question', 'other']);
});

// ---------- part 3: the actions (inbox.actions.js): Enter / X / L / U on the real queue, with a fake server, toast, clock ----------
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** n drafted API comments (Enter sends); `extra(i)` changes a row. Everything the actions touch is faked and recorded. */
function harness({ n = 44, extra = () => ({}), failOn = {}, alive = true, gate = null, jobs = [{ status: 'succeeded' }], sendJob = { id: 'job_1', status: 'queued' }, sends = [] } = {}) {
  const rows = Array.from({ length: n }, (_, i) => row(i + 1, { status: 'drafted', draft_reply: `Draft ${i + 1}`, ...extra(i + 1) }));
  const h = { queue: T.makeQueue(M.toItems(rows, { posts: POSTS, now: NOW })), calls: [], toasts: [], said: [], timers: new Map(), copied: [], queueSets: 0, changes: 0, polls: [], sendCalls: 0 };
  let seq = 0;
  const fail = (what) => { if (failOn[what]) throw new Error(failOn[what]); };
  const api = {
    draft: async (id) => { h.calls.push(['draft', id]); fail('draft'); return { reply: 'Thanks for asking!' }; },
    approve: async (id, text) => { h.calls.push(['approve', id, text]); fail('approve'); },
    send: async (id, body) => { h.calls.push(body ? ['send', id, body] : ['send', id]); fail('send'); const out = h.sendCalls < sends.length ? sends[h.sendCalls] : sendJob; h.sendCalls += 1; if (out instanceof Error) throw out; return out; },
    job: async (id) => { h.polls.push(id); if (failOn.job) throw new Error(failOn.job); return jobs[Math.min(h.polls.length - 1, jobs.length - 1)]; },
    setStatus: async (id, status) => { h.calls.push(['status', id, status]); if (gate && h.calls.filter((c) => c[0] === 'status').length === 1) await gate.promise; if (failOn.undoStatus && h.calls.filter((c) => c[0] === 'status').length >= 2) throw new Error(failOn.undoStatus); fail('status'); },
  };
  const deps = {
    getQueue: () => h.queue, setQueue: (next) => { h.queue = next; h.queueSets += 1; }, api,
    toast: (message, opts) => {
      assert.ok(typeof message === 'string' && message, 'a toast has words');
      if (opts?.undo) assert.ok(opts.announce, 'a toast with Undo needs the words to announce');
      const t = { message, opts, dismissed: false };
      h.toasts.push(t);
      return { dismiss: () => { t.dismissed = true; } };
    },
    say: (kind, text) => h.said.push([kind, text]),
    copy: async (text) => { h.copied.push(text); return !failOn.copy; },
    setTimer: (fn, ms) => { seq += 1; h.timers.set(seq, { fn, ms }); return seq; },
    clearTimer: (id) => h.timers.delete(id),
    onChange: () => { h.changes += 1; },
    alive: () => alive, wait: async () => {},
  };
  h.actions = A.createInboxActions(deps);
  h.deps = deps;
  h.fire = async () => { for (const [id, t] of [...h.timers]) { h.timers.delete(id); t.fn(); } await tick(); await tick(); };
  h.last = () => h.toasts.at(-1);
  h.count = () => T.counts(h.queue).all;
  h.saidText = (kind) => h.said.filter((s) => !kind || s[0] === kind).map((s) => s[1]);
  return h;
}

test('Enter sends: 44 -> 43 at once, an Undo toast, the send itself waits for the window', async () => {
  const h = harness();
  assert.equal(h.count(), 44);
  await h.actions.keep();
  assert.equal(h.count(), 43);
  assert.equal(h.queue.done, 1);
  assert.equal(T.current(h.queue).id, 'cmt_2', 'the next comment is in focus');
  assert.equal(h.toasts.length, 1);
  assert.equal(h.last().opts.undo.label, 'Undo');
  assert.match(h.last().opts.announce, /Press U to undo/);
  assert.deepEqual(h.calls, [], 'nothing has reached the server');
  assert.equal(h.actions.pending(), 1);
  assert.equal([...h.timers.values()][0].ms, A.UNDO_MS);
  assert.ok(h.changes > 0);
});

test('U undoes a send in the window: 43 -> 44, the same comment is in focus, the server is never called', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.undo();
  await tick();
  assert.equal(h.count(), 44);
  assert.equal(h.queue.done, 0);
  assert.equal(T.current(h.queue).id, 'cmt_1');
  assert.equal(h.timers.size, 0, 'the send timer is gone');
  assert.equal(h.last().dismissed, true, 'the toast is gone');
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.saidText('polite'), ['Undone.']);
  await h.fire();
  assert.deepEqual(h.calls, [], 'a cancelled send never goes out, even when the clock runs on');
});

test('the Undo button of the toast does the same as U', async () => {
  const h = harness();
  await h.actions.keep();
  h.last().opts.undo.onUndo();
  await tick();
  assert.equal(h.count(), 44);
  assert.deepEqual(h.calls, []);
});

test('after the window the reply is approved with its text, then sent, in that order; the toast goes', async () => {
  const h = harness();
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1']]);
  assert.equal(h.last().dismissed, true);
  assert.equal(h.count(), 43);
  assert.equal(h.actions.pending(), 0);
  assert.deepEqual(h.saidText('polite'), ['Your reply to Ravi Kumar is on its way to YouTube.']);
  await h.actions.undo();
  assert.deepEqual(h.saidText('polite').at(-1), 'Nothing to undo.', 'too late: it has gone');
});

test('a send that fails puts the comment back (approved, with its text) and says why', async () => {
  const h = harness({ failOn: { send: 'Publishing is paused' } });
  await h.actions.keep();
  await h.fire();
  assert.equal(h.count(), 44);
  assert.equal(T.current(h.queue).id, 'cmt_1');
  assert.equal(T.current(h.queue).status, 'approved');
  const [kind, text] = h.said.at(-1);
  assert.equal(kind, 'assertive');
  assert.match(text, /Could not send the reply to Ravi Kumar\. It is back in your queue\. Publishing is paused/);
});

test('an approve that fails puts the comment back as it was', async () => {
  const h = harness({ failOn: { approve: 'Write a reply before approving it' } });
  await h.actions.keep();
  await h.fire();
  assert.equal(h.count(), 44);
  assert.equal(T.current(h.queue).status, 'drafted');
  assert.deepEqual(h.calls, [['approve', 'cmt_1', 'Draft 1']], 'send is not tried after a failed approve');
});

test('a failure after the page was left still puts the comment back and says why (nobody is repainted)', async () => {
  const h = harness({ failOn: { send: 'x' }, alive: false });
  await h.actions.keep();
  const changes = h.changes;
  await h.fire();
  assert.equal(h.count(), 44, 'the queue has the comment again');
  assert.equal(h.changes, changes, 'no repaint for a page that is gone');
  assert.equal(h.said.at(-1)[0], 'assertive');
  assert.match(h.said.at(-1)[1], /Could not send the reply to Ravi Kumar\. It is back in your queue\. x/);
});

test('the send is only queued by the server: the job is watched, and a job that fails brings the comment back with the reason', async () => {
  const h = harness({ jobs: [{ status: 'running' }, { status: 'failed', last_error: 'YouTube account does not have permission to reply to comments' }] });
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.polls, ['job_1', 'job_1'], 'looked twice, then saw the end');
  assert.equal(h.count(), 44, 'the comment is back');
  const back = T.current(h.queue);
  assert.equal(back.status, 'approved');
  assert.equal(back.canSend, false, 'the server will not run a second send for it: the primary is Copy reply');
  assert.equal(M.planOf(back), 'copy');
  const [kind, text] = h.said.at(-1);
  assert.equal(kind, 'assertive');
  assert.match(text, /^The reply to Ravi Kumar was not sent\. YouTube account does not have permission to reply to comments/);
  assert.match(text, /cannot try again/);
});

test('a job that succeeds ends the watch quietly after one look', async () => {
  const h = harness({ jobs: [{ status: 'succeeded' }] });
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.polls, ['job_1']);
  assert.equal(h.count(), 43);
  assert.deepEqual(h.saidText('assertive'), []);
});

test('a paused job (publishing is stopped) is not a failure: the reply waits on the server, so the comment stays out and the app says it waits', async () => {
  const h = harness({ jobs: [{ status: 'paused', last_error: 'Emergency stop is ON' }] });
  await h.actions.keep();
  await h.fire();
  assert.equal(h.count(), 43);
  assert.match(h.saidText('polite').at(-1), /^The reply to Ravi Kumar is waiting\. Publishing is stopped or paused\./);
});

test('when the server answers a send with an OLD failed job (same idempotency key) there is no new send: it is reported at once', async () => {
  const h = harness({ sendJob: { id: 'job_old', status: 'failed', last_error: 'Old failure' } });
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.polls, [], 'nothing to watch');
  assert.equal(h.count(), 44);
  assert.equal(T.current(h.queue).canSend, false);
  assert.match(h.said.at(-1)[1], /^The reply to Ravi Kumar was not sent\. Old failure/);
});

test('the watch is bounded: a job that never ends, or a lookup that keeps failing, stops after WATCH_TRIES looks and says nothing', async () => {
  const stuck = harness({ jobs: [{ status: 'running' }] });
  await stuck.actions.keep();
  await stuck.fire();
  assert.equal(stuck.polls.length, A.WATCH_TRIES);
  assert.deepEqual(stuck.saidText('assertive'), []);
  const down = harness({ failOn: { job: 'offline' } });
  await down.actions.keep();
  await down.fire();
  assert.equal(down.polls.length, A.WATCH_TRIES);
  assert.equal(down.count(), 43, 'not knowing is not a failure');
});

test('every pending send keeps its own Undo: pendingList names them and undoSend cancels exactly one, whatever toast is on screen', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.drop();
  await tick();
  assert.deepEqual(h.actions.pendingList(), [{ id: 'cmt_1', name: 'Ravi Kumar', platform: 'YouTube' }], 'the drop toast replaced the send toast, the send is still pending');
  assert.equal(h.count(), 42);
  h.actions.undoSend('cmt_1');
  assert.equal(h.count(), 43, 'the send is back, the drop stays dropped');
  assert.deepEqual(h.actions.pendingList(), []);
  await h.fire();
  assert.deepEqual(h.calls, [['status', 'cmt_2', 'ignored']], 'the cancelled send never goes out');
});

test('undoSend of an older send leaves the newest send and its toast alone; an id that is not pending does nothing', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.keep();
  const toasts = h.toasts.length;
  h.actions.undoSend('cmt_1');
  assert.equal(h.toasts.length, toasts, 'no toast is raised again: the newest send already has one');
  assert.deepEqual(h.actions.pendingList().map((p) => p.id), ['cmt_2']);
  assert.equal(h.count(), 43);
  h.actions.undoSend('nope');
  assert.equal(h.count(), 43);
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_2', 'Draft 2'], ['send', 'cmt_2']]);
});

// ---------- wave 4: the server's send-again rules (queueReplySend on fix-send-retry-phone-stop) ----------
const clash = (text) => Object.assign(new Error(text), { status: 409, code: 'conflict' });
const AMBIGUOUS = 'The last try to reply on YouTube may already have gone out before it failed. Open the comment on YouTube and check. If your reply is there, mark it as sent. If it is not there, send again and confirm.';

test('a send job that failed with nothing posted can be sent again: the primary says Send again, and the next send is a plain send (no confirmation)', async () => {
  const h = harness({ jobs: [{ status: 'failed', last_error: 'YouTube answered 403', result: { delivery: 'not_delivered' } }] });
  await h.actions.keep();
  await h.fire();
  const back = T.current(h.queue);
  assert.equal(h.count(), 44);
  assert.equal(back.sendState, 'again');
  assert.equal(back.canSend, true);
  assert.equal(M.planOf(back), 'send');
  assert.match(h.said.at(-1)[1], /^The reply to Ravi Kumar was not sent\. YouTube answered 403\. Nothing was posted, so you can send it again\./);
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.calls.slice(2, 4), [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1']]);
});

test('a send job that may have gone out is not sent blind: the comment comes back in a check state, and Enter only reminds him', async () => {
  const h = harness({ jobs: [{ status: 'failed', last_error: 'The connection dropped', result: { delivery: 'ambiguous' } }] });
  await h.actions.keep();
  await h.fire();
  const back = T.current(h.queue);
  assert.equal(back.sendState, 'check');
  assert.equal(M.planOf(back), 'check');
  assert.match(h.said.at(-1)[1], /^The reply to Ravi Kumar may already be on YouTube\. Open the comment and check before you send again\./);
  const calls = h.calls.length;
  await h.actions.keep();
  await h.fire();
  assert.equal(h.calls.length, calls, 'nothing was sent');
  assert.match(h.said.at(-1)[1], /Open the comment on YouTube and check first/);
  assert.equal(h.count(), 44);
});

test('a failed job with no record of what happened (an older server) keeps the old rule: it cannot be sent again, so Copy reply', async () => {
  const h = harness({ jobs: [{ status: 'failed', last_error: 'No permission' }] });
  await h.actions.keep();
  await h.fire();
  const back = T.current(h.queue);
  assert.equal(back.sendState, undefined);
  assert.equal(M.planOf(back), 'copy');
});

test('a 409 (the last try may have gone out) shows the server sentence on the card and sends nothing more', async () => {
  const h = harness({ sends: [clash(AMBIGUOUS)] });
  await h.actions.keep();
  await h.fire();
  const back = T.current(h.queue);
  assert.equal(h.count(), 44);
  assert.equal(back.sendState, 'check');
  assert.equal(back.checkText, AMBIGUOUS);
  assert.equal(h.sendCalls, 1);
  assert.equal(h.said.at(-1)[0], 'assertive');
  assert.match(h.said.at(-1)[1], /may already be on YouTube/);
  assert.deepEqual(h.polls, [], 'no job to watch');
});

test('a 409 that says the reply was already sent is not an error: the comment stays out', async () => {
  const h = harness({ sends: [clash('This reply was already sent.')] });
  await h.actions.keep();
  await h.fire();
  assert.equal(h.count(), 43);
  assert.equal(h.said.at(-1)[0], 'polite');
  assert.match(h.said.at(-1)[1], /^The reply to Ravi Kumar was already sent\./);
});

test('"I checked: it is not there, send again" sends with the confirmation, through the same Undo window', async () => {
  const h = harness({ sends: [clash(AMBIGUOUS)] });
  await h.actions.keep();
  await h.fire();
  h.actions.sendAgain('cmt_1');
  assert.equal(h.count(), 43);
  assert.deepEqual(h.actions.pendingList().map((p) => p.id), ['cmt_1']);
  assert.equal([...h.timers.values()][0].ms, A.UNDO_MS);
  await h.fire();
  assert.deepEqual(h.calls.slice(-2), [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1', { confirmNotPosted: true }]]);
});

test('the confirmed send can be undone in its window; a double click, a wrong id, or a comment that is not in the check state sends nothing', async () => {
  const h = harness({ sends: [clash(AMBIGUOUS)] });
  await h.actions.keep();
  await h.fire();
  h.actions.sendAgain('cmt_9');
  assert.equal(h.count(), 44, 'a wrong id does nothing');
  h.actions.sendAgain('cmt_1');
  h.actions.sendAgain('cmt_1');
  assert.equal(h.actions.pending(), 1, 'one send, whatever the clicks');
  assert.equal(h.count(), 43);
  h.actions.undoSend('cmt_1');
  assert.equal(h.count(), 44, 'Undo works as for every send');
  await h.fire();
  assert.equal(h.calls.filter((c) => c[0] === 'send').length, 1, 'only the first, refused, try');
  const plain = harness();
  plain.actions.sendAgain('cmt_1');
  assert.equal(plain.count(), 44, 'never a confirmation for a comment that is not waiting for one');
  assert.deepEqual(plain.calls, []);
});

test('"It is there: mark as sent" records it: the comment leaves, the server hears "sent", Undo puts "approved" back', async () => {
  const h = harness({ sends: [clash(AMBIGUOUS)] });
  await h.actions.keep();
  await h.fire();
  h.actions.markSent('cmt_9');
  assert.equal(h.count(), 44);
  h.actions.markSent('cmt_1');
  await tick();
  assert.equal(h.count(), 43);
  assert.deepEqual(h.calls.at(-1), ['status', 'cmt_1', 'sent']);
  assert.equal(h.last().opts.undo.label, 'Undo');
  assert.match(h.last().message, /^Marked as sent\./);
  h.actions.undo();
  await tick();
  assert.equal(h.count(), 44);
  assert.deepEqual(h.calls.at(-1), ['status', 'cmt_1', 'approved']);
  assert.equal(T.current(h.queue).sendState, 'check', 'it is back as it was');
  const plain = harness();
  plain.actions.markSent('cmt_1');
  assert.equal(plain.count(), 44, 'only a comment in the check state can be marked');
});

test('a mark as sent the server refuses puts the comment back and says so', async () => {
  const h = harness({ sends: [clash(AMBIGUOUS)] });
  await h.actions.keep();
  await h.fire();
  const failing = Object.assign(new Error('Only an approved reply can be marked as sent'), { status: 409 });
  h.actions = A.createInboxActions({ ...h.deps, api: { ...h.deps.api, setStatus: async () => { throw failing; } } });
  h.actions.markSent('cmt_1');
  await tick();
  assert.equal(h.count(), 44);
  assert.match(h.said.at(-1)[1], /^Could not mark this reply as sent\. It is back in your queue\. Only an approved reply can be marked as sent/);
});

test('pendingList is empty once a send has gone out', async () => {
  const h = harness();
  await h.actions.keep();
  assert.equal(h.actions.pendingList().length, 1);
  await h.fire();
  assert.deepEqual(h.actions.pendingList(), []);
  assert.ok(h.changes >= 2, 'the page was told, so the row goes away');
});

test('Enter on a comment with no draft writes one: nothing leaves the queue and no toast appears', async () => {
  const h = harness({ extra: (i) => (i === 1 ? { status: 'new', draft_reply: null } : {}) });
  assert.equal(M.planOf(T.current(h.queue)), 'draft');
  await h.actions.keep();
  assert.deepEqual(h.calls, [['draft', 'cmt_1']]);
  assert.equal(h.count(), 44);
  assert.equal(T.current(h.queue).draft, 'Thanks for asking!');
  assert.equal(T.current(h.queue).status, 'drafted');
  assert.equal(M.planOf(T.current(h.queue)), 'send', 'the next Enter sends it');
  assert.equal(h.toasts.length, 0);
  assert.deepEqual(h.saidText('polite'), ['Draft ready. Press Enter to send it.']);
});

test('a draft that fails says why and changes nothing; a second Enter while it is writing is ignored', async () => {
  const h = harness({ extra: (i) => (i === 1 ? { status: 'new', draft_reply: null } : {}), failOn: { draft: 'Flagged comments are not auto-drafted' } });
  await Promise.all([h.actions.keep(), h.actions.keep()]);
  assert.equal(h.calls.length, 1, 'one request');
  assert.equal(T.current(h.queue).draft, '');
  assert.match(h.said.at(-1)[1], /^Could not write a draft\. Flagged comments are not auto-drafted/);
});

test('X drops: 44 -> 43, the server hears "ignored", an Undo toast; U puts it back and restores the old status, in order', async () => {
  const h = harness();
  await h.actions.drop();
  await tick();
  assert.equal(h.count(), 43);
  assert.deepEqual(h.calls, [['status', 'cmt_1', 'ignored']]);
  assert.equal(h.last().opts.undo.label, 'Undo');
  assert.match(h.last().opts.announce, /Press U to undo/);
  assert.match(h.last().message, /Nothing was posted/);
  await h.actions.undo();
  await tick();
  assert.equal(h.count(), 44);
  assert.equal(T.current(h.queue).id, 'cmt_1');
  assert.deepEqual(h.calls, [['status', 'cmt_1', 'ignored'], ['status', 'cmt_1', 'drafted']]);
  assert.equal(h.last().dismissed, true);
});

test('a drop and its undo reach the server in the order they were pressed, even when the first request is slow', async () => {
  let open;
  const gate = { promise: new Promise((resolve) => { open = resolve; }) };
  const h = harness({ gate });
  await h.actions.drop();
  await tick();
  await h.actions.undo();
  await tick();
  assert.equal(h.calls.length, 1, 'the undo waits for the drop');
  open();
  await tick();
  await tick();
  assert.deepEqual(h.calls, [['status', 'cmt_1', 'ignored'], ['status', 'cmt_1', 'drafted']]);
});

test('a drop the server refuses puts the comment back and says so', async () => {
  const h = harness({ failOn: { status: 'Unknown status' } });
  await h.actions.drop();
  await tick();
  assert.equal(h.count(), 44);
  assert.match(h.said.at(-1)[1], /^Could not drop this comment\. It is back in your queue\. Unknown status/);
  assert.equal(h.last().dismissed, true);
});

test('an undo the server refuses leaves the comment out of the queue (it is still dropped there) and says so', async () => {
  const h = harness({ failOn: { undoStatus: 'Unknown status' } });
  await h.actions.drop();
  await tick();
  await h.actions.undo();
  assert.equal(h.count(), 44, 'put back at once');
  await tick();
  assert.equal(h.count(), 43, 'taken out again when the server said no');
  assert.match(h.said.at(-1)[1], /^Could not undo that\. Unknown status/);
  assert.equal(h.said.at(-1)[0], 'assertive');
});

test('L moves the comment to the back: nothing is sent, nothing counts as done, no toast', async () => {
  const h = harness();
  await h.actions.later();
  assert.equal(h.count(), 44);
  assert.equal(h.queue.done, 0);
  assert.equal(h.queue.items.at(-1).id, 'cmt_1');
  assert.equal(T.current(h.queue).id, 'cmt_2');
  assert.deepEqual(h.calls, []);
  assert.equal(h.toasts.length, 0);
  assert.deepEqual(h.saidText('polite'), ['Moved to the back of the queue.']);
});

test('an imported comment: Enter copies the reply and approves it; the app never tries to send it; Undo restores the old status', async () => {
  const h = harness({ n: 3, extra: (i) => (i === 1 ? { source: 'manual_import', remote_comment_id: null } : {}) });
  assert.equal(M.planOf(T.current(h.queue)), 'copy');
  await h.actions.keep();
  await tick();
  assert.deepEqual(h.copied, ['Draft 1']);
  assert.deepEqual(h.calls, [['approve', 'cmt_1', 'Draft 1']]);
  assert.equal(h.count(), 2);
  assert.match(h.last().message, /Reply copied\. Paste it in YouTube\./);
  await h.fire();
  assert.ok(!h.calls.some((c) => c[0] === 'send'), 'no send call');
  h.last().opts.undo.onUndo();
  await tick();
  assert.equal(h.count(), 3);
  assert.deepEqual(h.calls.at(-1), ['status', 'cmt_1', 'drafted']);
});

test('an imported comment whose reply cannot be copied stays in the queue and says so', async () => {
  const h = harness({ n: 2, extra: (i) => (i === 1 ? { source: 'manual_import', remote_comment_id: null } : {}), failOn: { copy: true } });
  await h.actions.keep();
  assert.equal(h.count(), 2);
  assert.deepEqual(h.calls, []);
  assert.equal(h.said.at(-1)[0], 'assertive');
});

test('a flagged comment: Enter drops it (the primary there is Drop)', async () => {
  const h = harness({ n: 2, extra: (i) => (i === 1 ? { category: 'spam', status: 'flagged', draft_reply: null } : {}) });
  assert.equal(M.planOf(T.current(h.queue)), 'drop');
  await h.actions.keep();
  await tick();
  assert.deepEqual(h.calls, [['status', 'cmt_1', 'ignored']]);
  assert.equal(h.count(), 1);
});

test('an edited reply is what is approved and sent', async () => {
  const h = harness();
  await h.actions.keep({ text: '  My own words  ' });
  await h.fire();
  assert.deepEqual(h.calls[0], ['approve', 'cmt_1', 'My own words']);
});

test('with the reply box open his own words are sent even when the app wrote no draft', async () => {
  const h = harness({ n: 2, extra: (i) => (i === 1 ? { status: 'new', draft_reply: null } : {}) });
  await h.actions.keep({ text: 'My own reply' });
  assert.equal(h.count(), 1, 'no draft was written: the comment left the queue');
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_1', 'My own reply'], ['send', 'cmt_1']]);
});

test('an empty reply is refused before anything leaves the queue', async () => {
  const h = harness();
  await h.actions.keep({ text: '   ' });
  assert.equal(h.count(), 44);
  assert.equal(h.toasts.length, 0);
  assert.deepEqual(h.said.at(-1), ['assertive', 'Write a reply first.']);
});

test('two quick sends: U cancels the newest first, the older one gets its Undo toast back, a second U cancels it too', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.keep();
  assert.equal(h.count(), 42);
  assert.equal(h.actions.pending(), 2);
  await h.actions.undo();
  assert.equal(h.count(), 43);
  assert.equal(T.current(h.queue).id, 'cmt_2', 'the second comment is back in focus');
  assert.equal(h.actions.pending(), 1);
  assert.equal(h.toasts.length, 3, 'a toast for the older send was raised again');
  assert.equal(h.last().dismissed, false);
  await h.actions.undo();
  assert.equal(h.count(), 44);
  assert.equal(h.actions.pending(), 0);
  await h.fire();
  assert.deepEqual(h.calls, []);
});

test('a new action ends the Undo of an earlier drop (its toast is gone) but never cancels a pending send', async () => {
  const h = harness();
  await h.actions.drop();
  await tick();
  await h.actions.keep();
  assert.equal(h.count(), 42);
  await h.actions.undo();
  assert.equal(h.count(), 43, 'U undid the send, not the drop');
  assert.deepEqual(h.calls, [['status', 'cmt_1', 'ignored']], 'the drop stays dropped');
  await h.actions.undo();
  assert.equal(h.said.at(-1)[1], 'Nothing to undo.');
});

test('flush (the page is closing): every pending send goes out now', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.keep();
  await h.actions.flush();
  assert.equal(h.actions.pending(), 0);
  assert.deepEqual(h.calls, [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1'], ['approve', 'cmt_2', 'Draft 2'], ['send', 'cmt_2']]);
  assert.equal(h.timers.size, 0);
});

test('with an empty queue every key is harmless', async () => {
  const h = harness({ n: 1 });
  await h.actions.keep();
  await h.fire();
  assert.equal(h.count(), 0);
  const calls = h.calls.length;
  await h.actions.keep();
  await h.actions.drop();
  await h.actions.later();
  assert.equal(h.calls.length, calls);
});

test('counts stay true through a mixed session: sent 2, dropped 1, undid 1 -> 42 left, 3 done', async () => {
  const h = harness();
  await h.actions.keep();
  await h.actions.keep();
  await h.actions.drop();
  await tick();
  await h.actions.undo();
  await tick();
  assert.equal(h.count(), 42);
  assert.equal(T.counts(h.queue).all, h.queue.items.length);
  assert.equal(h.queue.done, 2);
});

// ---------- part 4: the markup (category-filter.js, inbox.view.js) and the key / swipe wiring (bindTriage) ----------
const EVIL = '<img src=x onerror=alert(1)>"\'&';
const count = (s, re) => (String(s).match(re) ?? []).length;
const queueOf = (rows) => T.makeQueue(M.toItems(rows, { posts: POSTS, now: NOW }));
const drafted = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => row(i + 1, { status: 'drafted', draft_reply: `Draft ${i + 1}`, ...extra(i + 1) }));

test('categoryFilter: a radio group, one choice per group with its number, the open one checked, the legend hidden from the eye', () => {
  const out = String(F.categoryFilter({ name: 'cat', label: 'Show', options: [{ value: 'all', label: 'All', n: 44 }, { value: 'question', label: 'Questions', n: 12 }], value: 'question' }));
  assert.match(out, /<fieldset class="seg pp-cats"><legend class="u-sr-only">Show<\/legend>/);
  assert.equal(count(out, /type="radio"/g), 2);
  assert.match(out, /value="question" checked/);
  assert.doesNotMatch(out, /value="all" checked/);
  assert.match(out, /Questions <span class="pp-cat-n">12<\/span>/);
  assert.match(out, /All <span class="pp-cat-n">44<\/span>/);
});

test('categoryFilter escapes its words', () => {
  const out = String(F.categoryFilter({ name: 'cat', label: EVIL, options: [{ value: 'all', label: EVIL, n: 1 }], value: 'all' }));
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /&lt;img/);
});

test('bindCategoryFilter: a change of the group radios calls back with the value; other inputs and a later unbind do not', () => {
  const listeners = new Map();
  const root = { addEventListener: (t, fn) => listeners.set(t, fn), removeEventListener: (t) => listeners.delete(t) };
  const seen = [];
  const off = F.bindCategoryFilter(root, (v) => seen.push(v), 'cat');
  listeners.get('change')({ target: { name: 'cat', value: 'praise' } });
  listeners.get('change')({ target: { name: 'other', value: 'x' } });
  assert.deepEqual(seen, ['praise']);
  off();
  assert.equal(listeners.has('change'), false);
});

test('inbox page: ONE primary button, one h1, one current row, one tab stop in the queue, and the numbers agree', () => {
  const out = String(V.inboxHtml({ queue: queueOf(drafted(44)) }));
  assert.equal(count(out, /btn-primary/g), 1, 'one primary');
  assert.equal(count(out, /<h1\b/g), 1);
  assert.equal(count(out, /data-pick=/g), 9, '9 rows');
  assert.equal(count(out, /aria-current="true"/g), 1);
  assert.equal(count(out, /data-pick="[^"]*"[^>]*tabindex="0"/g), 1, 'roving tabindex: one row is a tab stop');
  assert.match(out, /And 35 more in the queue/);
  assert.match(out, /<strong>44 comments<\/strong> are waiting/);
  assert.match(out, /All <span class="pp-cat-n">44<\/span>/);
  assert.match(out, /0 done this session · 44 left/);
  assert.match(out, /<progress value="0" max="44"/);
});

test('inbox page: the card says what Enter does; every action shows its key; a button is never nameless', () => {
  const out = String(V.inboxHtml({ queue: queueOf(drafted(3)) }));
  for (const [action, word, key] of [['keep', 'Send reply', 'Enter'], ['edit', 'Edit', 'E'], ['later', 'Later', 'L'], ['drop', 'Drop', 'X']]) {
    assert.match(out, new RegExp(`data-action="${action}"[^>]*>${word}<kbd class="pp-kbd" aria-hidden="true">${key}</kbd>`), action);
  }
  assert.match(out, /data-action="keep"[^>]*aria-keyshortcuts="Enter"/);
  assert.match(out, /class="btn btn-primary"[^>]*data-action="keep"/, 'Send reply is the primary');
});

test('inbox page: a Hinglish comment carries lang="hi-Latn" on the comment, its row and its draft; English carries none', () => {
  const hing = row(1, { status: 'drafted', text: 'Bhai ye kaise kaam karta hai?', draft_reply: 'Bhai Settings mein jao, phir Display chuno. Bahut easy hai.' });
  const out = String(V.inboxHtml({ queue: queueOf([hing]) }));
  assert.match(out, /<p class="inb-text" lang="hi-Latn">Bhai ye kaise kaam karta hai\?<\/p>/);
  assert.match(out, /class="pp-trow-t" lang="hi-Latn"/);
  assert.match(out, /<p class="inb-draft-text" lang="hi-Latn">/);
  const en = String(V.inboxHtml({ queue: queueOf(drafted(1)) }));
  assert.doesNotMatch(en, /lang="/);
});

test('inbox page: a quiet "More tools" link to #/inbox/tools sits in the header bar, with or without comments', () => {
  const link = /<a class="btn btn-quiet btn-sm" href="#\/inbox\/tools">More tools<\/a>/;
  assert.match(String(V.inboxHtml({ queue: queueOf(drafted(3)) })), link);
  assert.match(String(V.inboxHtml({ queue: queueOf([]) })), link);
  assert.equal(count(String(V.inboxHtml({ queue: queueOf(drafted(3)) })), /btn-primary/g), 1, 'still one primary button');
});

test('inbox page: a comment, an author and a draft are text, never markup', () => {
  const out = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'drafted', text: EVIL, author: EVIL, draft_reply: EVIL })]) }));
  assert.doesNotMatch(out, /<img/);
  assert.ok(count(out, /&lt;img/g) >= 3);
});

test('inbox page: a flagged comment has no draft, says why, and Drop is the one primary', () => {
  const out = String(V.inboxHtml({ queue: queueOf([row(1, { category: 'spam', status: 'flagged', text: 'Earn $500 a day, check my page' })]) }));
  assert.match(out, /This looks like spam, so no reply is drafted\. Drop hides it here\. It is not deleted on YouTube\./);
  assert.match(out, /class="btn btn-primary"[^>]*data-action="drop"/);
  assert.equal(count(out, /btn-primary/g), 1);
  assert.doesNotMatch(out, /data-action="keep"|data-action="edit"/);
  assert.doesNotMatch(out, /Draft reply/);
});

test('inbox page: no draft yet -> the primary writes one; an imported comment -> the primary copies and says why', () => {
  const none = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'new', draft_reply: null })]) }));
  assert.match(none, /There is no draft yet\.<span class="pp-kbd-hint"> Press Enter to write one\.<\/span>/);
  assert.match(none, /class="btn btn-primary"[^>]*data-action="keep"[^>]*>Write a draft</);
  const busy = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'new', draft_reply: null })]), drafting: 'cmt_1' }));
  assert.match(busy, /aria-busy="true"/);
  assert.match(busy, /Writing…/);
  const imported = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'drafted', draft_reply: 'Thanks', source: 'manual_import', remote_comment_id: null })]) }));
  assert.match(imported, />Copy reply</);
  assert.match(imported, /This comment was pasted in, so the app cannot send the reply\. Copy it and post it in YouTube\./);
});

test('inbox page: with the reply box open the primary says Send reply, even when there is no draft yet', () => {
  const out = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'new', draft_reply: null })]), editing: true }));
  assert.match(out, /class="btn btn-primary"[^>]*data-action="keep"[^>]*>Send reply</);
  const imported = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'new', draft_reply: null, source: 'manual_import', remote_comment_id: null })]), editing: true }));
  assert.match(imported, />Copy reply</);
});

test('inbox page: while publishing is stopped a send says it waits', () => {
  const on = String(V.inboxHtml({ queue: queueOf(drafted(1)), stopped: true }));
  assert.match(on, /Publishing is stopped, so a reply waits until you release it\./);
  assert.doesNotMatch(String(V.inboxHtml({ queue: queueOf(drafted(1)) })), /Publishing is stopped/);
});

test('inbox page: edit mode shows a labelled reply box (500 characters, counter, Ctrl + Enter hint) with the draft in it as text', () => {
  const out = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'drafted', draft_reply: 'a </textarea><b>x</b>' })]), editing: true }));
  assert.match(out, /<label class="field-label" for="draft-in">Your reply/);
  assert.match(out, /<textarea class="input"[^>]*id="draft-in"[^>]*maxlength="500"[^>]*data-draft-editor/);
  assert.match(out, /Ctrl \+ Enter sends\. Esc keeps the draft\./);
  assert.doesNotMatch(out, /<\/textarea><b>/);
  const typed = String(V.inboxHtml({ queue: queueOf(drafted(1)), editing: true, editText: 'half written' }));
  assert.match(typed, />half written<\/textarea>/, 'what he typed survives a repaint');
});

test('inbox page: an empty queue is "That is a wrap." with a way back; no primary, no triage frame', () => {
  const out = String(V.inboxHtml({ queue: T.makeQueue([]) }));
  assert.match(out, /That is a wrap\./);
  assert.match(out, /href="#\/today"/);
  assert.equal(count(out, /btn-primary/g), 0);
  assert.doesNotMatch(out, /pp-triage|pp-cats/);
  assert.match(out, /No comments are waiting for you\./);
});

test('inbox page: a group that was emptied says so and offers "Show all N"', () => {
  const q = T.setCat(queueOf(drafted(3, (i) => (i === 1 ? { category: 'praise' } : {}))), 'praise');
  const empty = T.take(q, 'cmt_1').queue;
  const out = String(V.inboxHtml({ queue: empty }));
  assert.match(out, /None left in this group\./);
  assert.match(out, /data-action="catall"[^>]*>Show all 2</);
  assert.match(out, /name="cat"/, 'the filter is still there');
});

test('inbox page: the load error has one retry button and no triage', () => {
  const out = String(V.errorHtml('Comments did not load. Try again.'));
  assert.match(out, /Comments did not load\. Try again\./);
  assert.match(out, /data-action="retry"/);
  assert.equal(count(out, /<h1\b/g), 1);
});

test('inbox page: a sentence the page says is also on the page (an error or a note), with Dismiss; still one primary; text is escaped', () => {
  const q = queueOf(drafted(3));
  const err = String(V.inboxHtml({ queue: q, notice: { tone: 'error', text: 'Could not send the reply to Ravi Kumar. It is back in your queue. Offline' } }));
  assert.match(err, /<p class="inb-notice" data-tone="error">Could not send the reply to Ravi Kumar\. It is back in your queue\. Offline/);
  assert.match(err, /data-action="dismiss"[^>]*>Dismiss</);
  assert.equal(count(err, /btn-primary/g), 1);
  assert.match(String(V.inboxHtml({ queue: q, notice: { tone: 'info', text: 'Moved to the back of the queue.' } })), /data-tone="info">Moved to the back of the queue\./);
  assert.doesNotMatch(String(V.inboxHtml({ queue: q })), /inb-notice|inb-pending/);
  const evil = String(V.inboxHtml({ queue: q, notice: { tone: 'error', text: EVIL } }));
  assert.doesNotMatch(evil, /<img/);
  assert.match(evil, /&lt;img/);
  const empty = String(V.inboxHtml({ queue: T.makeQueue([]), notice: { tone: 'error', text: 'Could not send the reply to Ravi Kumar. It is back in your queue.' } }));
  assert.match(empty, /inb-notice/, 'the message shows even when the queue is empty');
});

test('inbox page: every send that is waiting out its Undo time has its own Undo button, named for its comment', () => {
  const pending = [{ id: 'cmt_1', name: 'Ravi Kumar', platform: 'YouTube' }, { id: 'cmt_2', name: EVIL, platform: 'Instagram' }];
  const out = String(V.inboxHtml({ queue: queueOf(drafted(3)), pending }));
  assert.match(out, /Sending your reply to Ravi Kumar\./);
  assert.match(out, /data-action="undo-send:cmt_1"[^>]*aria-label="Undo the reply to Ravi Kumar"[^>]*>Undo</);
  assert.equal(count(out, /data-action="undo-send:/g), 2);
  assert.doesNotMatch(out, /<img/);
  assert.equal(count(out, /btn-primary/g), 1);
});

test('inbox page: the Check button is busy while a check runs; a capped list says "or more"', () => {
  const busy = String(V.inboxHtml({ queue: queueOf(drafted(3)), fetching: true }));
  assert.match(busy, /data-action="fetch"[^>]*aria-busy="true"[^>]*>Checking…/);
  assert.doesNotMatch(String(V.inboxHtml({ queue: queueOf(drafted(3)) })), /Checking…/);
  const capped = String(V.inboxHtml({ queue: queueOf(drafted(44)), capped: true }));
  assert.match(capped, /<strong>44 or more comments<\/strong> are waiting/);
  assert.match(capped, /All <span class="pp-cat-n">44\+<\/span>/);
});

const withPost = (extra) => [{ id: 'post_1', content_id: 'vid_1', title: 'T', remote_id: 'abc123', ...extra }];
const checkQueue = (rowExtra = {}, patch = {}, posts = withPost({})) => T.patchItem(T.makeQueue(M.toItems(drafted(2, (i) => (i === 1 ? rowExtra : {})), { posts, now: NOW })), 'cmt_1', { sendState: 'check', ...patch });

test('inbox page: a reply that may already be on the platform shows the sentence, a link to the comment, and two choices; no Send, no Edit', () => {
  const out = String(V.inboxHtml({ queue: checkQueue({}, { checkText: AMBIGUOUS }) }));
  assert.match(out, new RegExp(`<p class="inb-note">${AMBIGUOUS.replace(/[.?]/g, '\\$&')}</p>`));
  assert.match(out, /<a class="btn btn-primary" href="https:\/\/www\.youtube\.com\/watch\?v=abc123&amp;lc=r1" target="_blank" rel="noopener noreferrer">Open the comment</);
  assert.match(out, /data-action="confirm-send:cmt_1"[^>]*>I checked: it is not there, send again</);
  assert.match(out, /data-action="mark-sent:cmt_1"[^>]*>It is there: mark as sent</);
  assert.doesNotMatch(out, /data-action="keep"|data-action="edit"/);
  assert.equal(count(out, /btn-primary/g), 1, 'the link is the one primary');
  assert.equal(count(out, /data-action="confirm-send/g), 1);
});

test('inbox page: the check state without a sentence from the server says the same in the app\'s words; without a link there is no primary and no guess', () => {
  const out = String(V.inboxHtml({ queue: checkQueue({}, {}, []) }));
  assert.match(out, /The last try to reply on YouTube may already have gone out before it failed\. Open the comment on YouTube and check\./);
  assert.doesNotMatch(out, /Open the comment</);
  assert.equal(count(out, /btn-primary/g), 0);
  assert.match(out, /data-action="confirm-send:cmt_1"/);
  const evil = String(V.inboxHtml({ queue: checkQueue({}, { checkText: EVIL }) }));
  assert.doesNotMatch(evil, /<img/);
});

test('inbox page: a reply that is safe to send again says Send again, with one plain sentence about why', () => {
  const out = String(V.inboxHtml({ queue: checkQueue({}, { sendState: 'again' }) }));
  assert.match(out, /class="btn btn-primary"[^>]*data-action="keep"[^>]*>Send again</);
  assert.match(out, /The last try did not post anything, so it is safe to send again\./);
  assert.doesNotMatch(out, /confirm-send|Open the comment/);
  assert.equal(count(out, /btn-primary/g), 1);
});

test('inbox page: the key hint "Press Enter to write one" is its own element, so a touch phone can hide it', () => {
  const out = String(V.inboxHtml({ queue: queueOf([row(1, { status: 'new', draft_reply: null })]) }));
  assert.match(out, /There is no draft yet\.<span class="pp-kbd-hint"> Press Enter to write one\.<\/span>/);
});

test('inbox page: a reply the server could not send, and will not try again, shows Copy reply and says why', () => {
  const q = T.patchItem(queueOf(drafted(2)), 'cmt_1', { canSend: false, notSent: true });
  const out = String(V.inboxHtml({ queue: q }));
  assert.match(out, />Copy reply</);
  assert.match(out, /The app could not send this reply and cannot try again\. Copy it and post it in YouTube\./);
  assert.doesNotMatch(out, /pasted in/);
});

// A flex or grid container turns every direct child into an item and DROPS the white space between items, so "On <strong>Title</strong>" inside one
// is drawn "OnTitle" (and a long line wraps "O / n"). A container drawn by inbox.css may hold loose text OR elements, never both: put the words in one span.
const VOID = new Set(['input', 'br', 'img', 'hr', 'use']);
function parseTags(src) {
  const root = { tag: '#root', cls: [], kids: [] };
  const open = [root];
  for (const m of src.matchAll(/<(\/?)([a-z][a-z0-9-]*)([^>]*?)(\/?)>|([^<]+)/gi)) {
    const top = open.at(-1);
    if (m[5] !== undefined) { top.kids.push({ text: m[5] }); continue; }
    if (m[1]) { open.pop(); continue; }
    const node = { tag: m[2].toLowerCase(), cls: (/class="([^"]*)"/.exec(m[3])?.[1] ?? '').split(/\s+/).filter(Boolean), kids: [] };
    top.kids.push(node);
    if (!m[4] && !VOID.has(node.tag)) open.push(node);
  }
  return root;
}
const walkTags = (node, fn) => { fn(node); for (const k of node.kids) if (k.tag) walkTags(k, fn); };
function flexClasses() {
  const css = fs.readFileSync(new URL('../public/v2/css/features/inbox.css', import.meta.url), 'utf8');
  const names = new Set();
  for (const r of parseRules(css).filter((x) => !x.sel.startsWith('@'))) {
    if (!declarations(r.body).some((d) => d.prop === 'display' && /flex|grid/.test(d.value))) continue;
    for (const sel of selectors(r.sel)) { const m = /^\[data-kind="v2"\] \.([\w-]+)$/.exec(sel); if (m) names.add(m[1]); }
  }
  return names;
}

test('the Inbox never puts loose words beside an element inside a flex or grid box (the space would vanish: "OnMuse AI", "O / n")', () => {
  const boxes = flexClasses();
  assert.ok(boxes.has('inb-on') && boxes.has('pp-trow') && boxes.has('pp-tf-act'), 'the check sees the boxes of inbox.css');
  const long = 'Muse AI India mein kaise use karein? 1 billion tokens free, and a long second half that has to wrap on a phone';
  const posts = [{ id: 'post_1', content_id: 'vid_1', title: long }];
  const q = (rows) => T.makeQueue(M.toItems(rows, { posts, now: NOW }));
  const pages = [
    V.inboxHtml({ queue: q(drafted(3)) }),
    V.inboxHtml({ queue: q(drafted(3)), editing: true }),
    V.inboxHtml({ queue: q([row(1, { status: 'new', draft_reply: null, source: 'manual_import', remote_comment_id: null })]) }),
    V.inboxHtml({ queue: q([row(1, { category: 'spam', status: 'flagged' })]), stopped: true }),
    V.inboxHtml({ queue: q(drafted(3)), stopped: true, notice: { tone: 'error', text: 'Could not send the reply to Ravi Kumar.' }, pending: [{ id: 'cmt_1', name: 'Ravi Kumar', platform: 'YouTube' }], fetching: true, capped: true }),
    V.inboxHtml({ queue: T.setCat(q(drafted(3)), 'praise') }),
    V.inboxHtml({ queue: T.makeQueue([]) }),
  ].map(String);
  const bad = [];
  for (const page of pages) {
    walkTags(parseTags(page), (node) => {
      if (!node.cls.some((c) => boxes.has(c))) return;
      const loose = node.kids.some((k) => k.text !== undefined && k.text.trim() !== '');
      if (loose && node.kids.some((k) => k.tag)) bad.push(`.${node.cls.join('.')} holds words beside elements`);
    });
  }
  assert.deepEqual([...new Set(bad)], []);
});

test('inbox page: "On <video>" is one run of words inside the link (a no-break space after On), and a long title is text', () => {
  const long = 'Muse AI India mein kaise use karein? 1 billion tokens free, and a long second half <b>that</b> has to wrap on a phone';
  const out = String(V.inboxHtml({ queue: T.makeQueue(M.toItems(drafted(1), { posts: [{ id: 'post_1', content_id: 'vid_1', title: long }], now: NOW })) }));
  assert.match(out, /<a class="inb-on" href="#\/videos\/vid_1"><span class="inb-on-text">On <strong>Muse AI India mein kaise use karein\?/);
  assert.doesNotMatch(out, /<b>that/);
  assert.match(out, /&lt;b&gt;that&lt;\/b&gt;/);
});

// bindTriage: the keyboard and the swipe, with a hand-made page (it only needs addEventListener, querySelector and the dataset)
function triageRig({ singleKeys = 'on', overlay = false } = {}) {
  const docL = new Map();
  const rootL = new Map();
  const doc = { documentElement: { dataset: { singleKeys } }, addEventListener: (t, fn) => docL.set(t, fn), removeEventListener: (t) => docL.delete(t), querySelector: () => (overlay ? {} : null) };
  const root = { addEventListener: (t, fn) => rootL.set(t, fn), removeEventListener: (t) => rootL.delete(t) };
  const intents = [];
  const bound = T.bindTriage(root, { doc, intent: (name, arg) => intents.push(arg === undefined ? name : [name, arg]) });
  const el = (tag, extra = {}) => ({ tagName: tag, isContentEditable: false, closest: (sel) => (extra.matches?.some((m) => sel.includes(m)) ? {} : null), ...extra });
  const key = (k, target, extra = {}) => {
    const ev = { key: k, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    docL.get('keydown')(ev);
    return ev;
  };
  return { doc, root, docL, rootL, intents, key, el, bound };
}

test('bindTriage: Enter, L, X, E, U, J, K on the page fire the queue actions and stop the browser from also acting', () => {
  const r = triageRig();
  const body = r.el('BODY');
  for (const [k, name] of [['Enter', 'keep'], ['l', 'later'], ['x', 'drop'], ['e', 'edit'], ['u', 'undo'], ['j', 'next'], ['k', 'prev']]) {
    const ev = r.key(k, body);
    assert.equal(ev.prevented, true, k);
    assert.equal(r.intents.at(-1), name, k);
  }
});

test('bindTriage: Enter on a button or link is that control\'s own click; on a queue row it keeps; while typing nothing fires', () => {
  const r = triageRig();
  const btn = r.key('Enter', r.el('BUTTON', { matches: ['button'] }));
  assert.equal(btn.prevented, false);
  assert.deepEqual(r.intents, []);
  r.key('Enter', r.el('BUTTON', { matches: ['button', 'data-pick'] }));
  assert.deepEqual(r.intents, ['keep']);
  const typing = r.key('x', r.el('TEXTAREA'));
  assert.equal(typing.prevented, false);
  assert.deepEqual(r.intents, ['keep']);
});

test('bindTriage: a focused filter radio is not typing: J / K still move; a text box still is typing', () => {
  const r = triageRig();
  r.key('j', r.el('INPUT', { type: 'radio' }));
  r.key('k', r.el('INPUT', { type: 'checkbox' }));
  assert.deepEqual(r.intents, ['next', 'prev']);
  const text = r.key('j', r.el('INPUT', { type: 'text' }));
  assert.equal(text.prevented, false);
  assert.deepEqual(r.intents, ['next', 'prev']);
});

test('bindTriage: the arrows move the queue from the page, a queue row or a button; a filter radio keeps its own arrows; a text box too', () => {
  const r = triageRig({ singleKeys: 'off' });
  const down = r.key('ArrowDown', r.el('BODY'));
  assert.equal(down.prevented, true);
  r.key('ArrowUp', r.el('BUTTON', { matches: ['button', 'data-pick'] }));
  r.key('ArrowDown', r.el('BUTTON', { matches: ['button'] }));
  assert.deepEqual(r.intents, ['next', 'prev', 'next']);
  const radio = r.key('ArrowDown', r.el('INPUT', { type: 'radio', matches: ['input'] }));
  assert.equal(radio.prevented, false, 'the browser moves the radio');
  const select = r.key('ArrowUp', r.el('SELECT', { matches: ['select'] }));
  assert.equal(select.prevented, false);
  r.key('ArrowDown', r.el('INPUT', { type: 'text' }));
  assert.deepEqual(r.intents, ['next', 'prev', 'next']);
});

test('bindTriage: in the reply box Ctrl+Enter sends and Esc leaves it; a dialog or "single keys off" silences the queue', () => {
  const r = triageRig();
  const ta = r.el('TEXTAREA', { matches: ['data-draft-editor'] });
  r.key('Enter', ta, { ctrlKey: true });
  r.key('Escape', ta);
  assert.deepEqual(r.intents, ['keep', 'cancelEdit']);
  const dlg = triageRig({ overlay: true });
  dlg.key('x', dlg.el('BODY'));
  assert.deepEqual(dlg.intents, []);
  const off = triageRig({ singleKeys: 'off' });
  off.key('Enter', off.el('BODY'));
  assert.deepEqual(off.intents, []);
});

test('bindTriage: a click on a row picks it; a touch swipe past 80 px keeps (right) or drops (left); a mouse drag or a swipe on a button does nothing', () => {
  const r = triageRig();
  r.rootL.get('click')({ target: { closest: (s) => (s.includes('data-pick') ? { dataset: { pick: 'cmt_7' } } : null) } });
  assert.deepEqual(r.intents, [['pick', 'cmt_7']]);
  const onCard = (s) => (s.includes('data-swipe') ? {} : null);
  const down = (x, y, extra = {}) => r.rootL.get('pointerdown')({ pointerType: 'touch', clientX: x, clientY: y, target: { closest: onCard }, ...extra });
  const up = (x, y) => r.rootL.get('pointerup')({ clientX: x, clientY: y });
  down(100, 300); up(220, 310);
  down(300, 300); up(180, 296);
  down(100, 300, { pointerType: 'mouse' }); up(300, 300);
  down(100, 300, { target: { closest: (s) => (s.includes('button') ? {} : onCard(s)) } }); up(300, 300);
  down(100, 300); up(150, 300);
  assert.deepEqual(r.intents.slice(1), ['keep', 'drop']);
});

test('bindTriage: destroy takes every listener off', () => {
  const r = triageRig();
  r.bound.destroy();
  assert.equal(r.docL.size, 0);
  assert.equal(r.rootL.size, 0);
});

// ---------- part 5: the route (inbox.route.js) with a hand-made page: load, draw, keys, clicks, address, badge, leaving ----------
const R = await import('../public/v2/features/inbox/inbox.route.js');
const P = await import('../public/v2/features/inbox/inbox.api.js');

test('api: loadInbox reads the comments and the posts, names the video, and keeps going without the posts', async () => {
  const asked = [];
  const ask = (key, fetcher) => { asked.push(key); return fetcher(); };
  const paths = [];
  const api = async (method, path) => { paths.push([method, path]); return path === '/api/comments' ? drafted(2) : POSTS; };
  const ok = await P.loadInbox({ ask, api, now: () => NOW });
  assert.deepEqual(asked.sort(), ['app:posts', 'inbox:comments']);
  assert.deepEqual(paths.sort(), [['GET', '/api/comments'], ['GET', '/api/posts?covers=0']]);
  assert.equal(ok.items.length, 2);
  assert.equal(ok.items[0].video.title, 'Google TV in one minute');
  const noPosts = await P.loadInbox({ ask, api: async (m, p) => { if (p === '/api/posts?covers=0') throw new Error('x'); return drafted(2); }, now: () => NOW });
  assert.equal(noPosts.items.length, 2);
  assert.equal(noPosts.items[0].video, null);
  await assert.rejects(P.loadInbox({ ask, api: async (m, p) => { if (p === '/api/comments') throw new Error('offline'); return []; } }), /offline/);
  const abort = Object.assign(new Error('gone'), { name: 'AbortError' });
  await assert.rejects(P.loadInbox({ ask, api: async (m, p) => { if (p === '/api/posts?covers=0') throw abort; return drafted(1); } }), /gone/, 'a route change still ends the load');
});

test('api: loadInbox says when the server cap was hit (200 rows is all it ever returns)', async () => {
  const ask = (key, fetcher) => fetcher();
  const rows = (n) => Array.from({ length: n }, (_, i) => row(i + 1));
  assert.equal(P.COMMENTS_CAP, 200);
  assert.equal((await P.loadInbox({ ask, api: async (m, p) => (p === '/api/comments' ? rows(200) : []), now: () => NOW })).capped, true);
  assert.equal((await P.loadInbox({ ask, api: async (m, p) => (p === '/api/comments' ? rows(199) : []), now: () => NOW })).capped, false);
});

test('api: job() reads one job (the send is only queued by the server, so the page watches it)', async () => {
  const sent = [];
  const c = P.commentsApi(async (...args) => { sent.push(args); return { job: { id: 'job_9', status: 'failed', last_error: 'No permission' } }; });
  assert.deepEqual(await c.job('job_9'), { id: 'job_9', status: 'failed', last_error: 'No permission' });
  assert.deepEqual(sent, [['GET', '/api/jobs/job_9']]);
});

test('api: commentsApi calls the same endpoints the v1 community view calls', async () => {
  const sent = [];
  const c = P.commentsApi(async (...args) => { sent.push(args); return {}; });
  await c.draft('cmt_1');
  await c.approve('cmt_1', 'Thanks');
  await c.send('cmt_1');
  await c.setStatus('cmt_1', 'ignored');
  await c.fetchNow();
  await c.draft('a/b?c');
  await c.send('cmt_1', { confirmNotPosted: true });
  await c.setStatus('cmt_1', 'sent');
  assert.deepEqual(sent, [
    ['POST', '/api/comments/cmt_1/draft'],
    ['PUT', '/api/comments/cmt_1', { status: 'approved', draft_reply: 'Thanks' }],
    ['POST', '/api/comments/cmt_1/send'],
    ['PUT', '/api/comments/cmt_1', { status: 'ignored' }],
    ['POST', '/api/comments/fetch'],
    ['POST', '/api/comments/a%2Fb%3Fc/draft'],
    ['POST', '/api/comments/cmt_1/send', { confirmNotPosted: true }],
    ['PUT', '/api/comments/cmt_1', { status: 'sent' }],
  ]);
});

test('api: publishInboxCount sends the Inbox number with the other badge numbers from the shared snapshot (or alone before it exists)', () => {
  const seen = [];
  const win = { dispatchEvent: (e) => seen.push(e.detail) };
  P.publishInboxCount(7, { win, appData: { store: { get: () => ({ snapshot: null }) } } });
  P.publishInboxCount(7, { win, appData: { store: { get: () => ({ snapshot: { problemCount: 2, needsYou: 5 } }) } } });
  assert.deepEqual(seen, [{ inbox: 7 }, { problems: 2, videos: 5, inbox: 7 }]);
});

test('api: publishInboxCount keeps the other numbers the shared app data knows (the Posts badge), so the event never wipes one', () => {
  const seen = [];
  const win = { dispatchEvent: (e) => seen.push(e.detail) };
  const snapshot = { problemCount: 2, needsYou: 5 };
  P.publishInboxCount(7, { win, appData: { store: { get: () => ({ snapshot, badges: { inbox: 3, posts: 4 } }) } } });
  P.publishInboxCount(7, { win, appData: { store: { get: () => ({ snapshot: null, badges: { inbox: 3, posts: 4 } }) } } });
  assert.deepEqual(seen, [{ problems: 2, videos: 5, inbox: 7, posts: 4 }, { posts: 4, inbox: 7 }], 'his live number replaces the stored Inbox number only');
});

// `gate` holds the first load until the test lets it go; `expose(rig)` hands the rig over before render() has finished.
async function routeRig({ n = 44, params = {}, extra = () => ({}), loads = null, failLoad = false, failLoadAt = null, capped = false, failServer = {}, fetchGate = null, jobs = [{ status: 'succeeded' }], gate = null, expose = null, settings = { community: { fetchComments: true } } } = {}) {
  const lists = new Map(); // listeners by element name and type: an array each (the route and bindTriage both listen for click)
  const addTo = (name) => (type, fn) => lists.set(`${name}:${type}`, [...(lists.get(`${name}:${type}`) ?? []), fn]);
  const removeFrom = (name) => (type, fn) => lists.set(`${name}:${type}`, (lists.get(`${name}:${type}`) ?? []).filter((f) => f !== fn));
  const fire = (name, type, ev) => { for (const fn of [...(lists.get(`${name}:${type}`) ?? [])]) fn(ev); };
  const events = [];
  const win = { location: { hash: '#/inbox' }, navigator: { clipboard: { writeText: async () => {} } }, addEventListener: addTo('win'), removeEventListener: removeFrom('win'), dispatchEvent: (e) => { events.push(e); return true; } };
  const doc = { defaultView: win, documentElement: { dataset: {} }, activeElement: null, addEventListener: addTo('doc'), removeEventListener: removeFrom('doc'), querySelector: () => null };
  const page = { ownerDocument: doc, innerHTML: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, contains: () => false, querySelector: () => null, addEventListener: addTo('page'), removeEventListener: removeFrom('page') };
  const rig = { page, doc, win, events, calls: [], said: [], toasts: [], urls: [], timers: new Map(), loadCount: 0, polls: 0, clock: 10_000, touch: false, fire, lists };
  let seq = 0;
  const first = drafted(n, extra);
  rig.server = {
    draft: async (id) => { rig.calls.push(['draft', id]); if (failServer.draft) throw new Error(failServer.draft); return { reply: 'Drafted by the app' }; },
    approve: async (id, text) => { rig.calls.push(['approve', id, text]); },
    send: async (id, body) => { rig.calls.push(body ? ['send', id, body] : ['send', id]); if (failServer.sendError) throw failServer.sendError; if (failServer.send) throw new Error(failServer.send); return { id: 'job_1', status: 'queued' }; },
    job: async () => jobs[Math.min(rig.polls++, jobs.length - 1)],
    setStatus: async (id, status) => { rig.calls.push(['status', id, status]); },
    fetchNow: async () => { rig.calls.push(['fetch']); if (fetchGate) await fetchGate.promise; if (failServer.fetch) throw new Error(failServer.fetch); },
  };
  const deps = {
    say: (kind, text) => rig.said.push([kind, text]), reduced: () => true, settings, wait: async () => {}, now: () => rig.clock, touch: () => rig.touch,
    appData: { store: { get: () => ({ snapshot: null }) } }, replaceUrl: (h) => { rig.urls.push(h); win.location.hash = h; }, server: rig.server,
    toast: (message, opts) => { const t = { message, opts, dismissed: false }; rig.toasts.push(t); return { dismiss: () => { t.dismissed = true; } }; },
    setTimer: (fn, ms) => { seq += 1; rig.timers.set(seq, { fn, ms }); return seq; }, clearTimer: (id) => rig.timers.delete(id),
    load: async () => {
      rig.loadCount += 1;
      if (gate) await gate;
      if (failLoad === true || (typeof failLoad === 'number' && rig.loadCount <= failLoad) || rig.loadCount === failLoadAt) throw new Error('offline');
      const rows = loads ? loads(rig.loadCount, first) : first;
      return { rows, posts: POSTS, items: M.toItems(rows, { posts: POSTS, now: NOW }), capped };
    },
  };
  expose?.(rig);
  rig.handle = await R.render(page, [], params, deps);
  rig.badge = () => events.filter((e) => e.type === 'app:counts').at(-1)?.detail.inbox;
  rig.key = (k, extraEv = {}, target = { tagName: 'BODY', isContentEditable: false, closest: () => null }) => {
    const ev = { key: k, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, preventDefault() {}, ...extraEv };
    fire('doc', 'keydown', ev);
  };
  rig.click = (action, tag = 'BUTTON') => {
    const el = { tagName: tag, dataset: { action } };
    fire('page', 'click', { target: { closest: (sel) => (sel.includes('data-action') ? el : null) }, preventDefault() {} });
  };
  rig.fireAll = async () => { for (const [id, t] of [...rig.timers]) { rig.timers.delete(id); t.fn(); } await tick(); await tick(); };
  return rig;
}

test('route: the page loads, draws the first comment, marks itself, and tells the shell badge how many wait', async () => {
  const r = await routeRig();
  assert.equal(r.page.attrs['data-screen'], 'inbox');
  assert.match(r.page.innerHTML, /<strong>44 comments<\/strong> are waiting/);
  assert.match(r.page.innerHTML, /Send reply/);
  assert.equal(r.badge(), 44);
  assert.equal(r.loadCount, 1);
});

test('route: Enter sends: 43 drawn at once, the badge says 43, an Undo toast, the address follows the next comment, the server has not heard yet', async () => {
  const r = await routeRig();
  r.key('Enter');
  await tick();
  assert.match(r.page.innerHTML, /1 done this session · 43 left/);
  assert.equal(r.badge(), 43);
  assert.equal(r.toasts.length, 1);
  assert.equal(r.toasts[0].opts.undo.label, 'Undo');
  assert.deepEqual(r.urls.at(-1), '#/inbox?id=cmt_2');
  assert.deepEqual(r.calls, []);
  await r.fireAll();
  assert.deepEqual(r.calls, [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1']]);
});

test('route: U undoes it (44 again, nothing sent); the Send button, X and L do the same jobs as their keys', async () => {
  const r = await routeRig();
  r.key('Enter');
  r.key('u');
  await tick();
  assert.match(r.page.innerHTML, /0 done this session · 44 left/);
  assert.equal(r.badge(), 44);
  assert.deepEqual(r.calls, []);
  r.click('keep');
  await tick();
  assert.equal(r.badge(), 43);
  r.click('drop');
  await tick();
  assert.equal(r.badge(), 42);
  assert.deepEqual(r.calls, [['status', 'cmt_2', 'ignored']]);
  r.click('later');
  await tick();
  assert.equal(r.badge(), 42, 'later does not change the number');
  assert.match(r.said.at(-1)[1], /Moved to the back of the queue\./);
});

test('route: J and K move the selection and the address; a click on a row picks it', async () => {
  const r = await routeRig();
  r.key('j');
  await tick();
  assert.match(r.page.innerHTML, /data-pick="cmt_2" tabindex="0" aria-current="true"/);
  assert.equal(r.urls.at(-1), '#/inbox?id=cmt_2');
  r.key('k');
  await tick();
  assert.match(r.page.innerHTML, /data-pick="cmt_1" tabindex="0" aria-current="true"/);
  r.fire('page', 'click', { target: { closest: (sel) => (sel.includes('data-pick') ? { dataset: { pick: 'cmt_5' } } : null) }, preventDefault() {} });
  assert.match(r.page.innerHTML, /data-pick="cmt_5" tabindex="0" aria-current="true"/);
  assert.equal(r.urls.at(-1), '#/inbox?id=cmt_5');
});

test('route: the filter shows one group, writes ?cat= in the address, and says how many are in it', async () => {
  const r = await routeRig({ extra: (i) => ({ category: i % 2 ? 'question' : 'praise' }) });
  r.fire('page', 'change', { target: { name: 'cat', value: 'praise' } });
  assert.match(r.page.innerHTML, /0 done this session · 22 left/);
  assert.equal(r.urls.at(-1), '#/inbox?cat=praise&id=cmt_2');
  assert.deepEqual(r.said.at(-1), ['polite', '22 comments in this group.']);
  assert.equal(r.badge(), 44, 'the badge counts every comment, not the shown group');
});

test('route: the address ?cat= and ?id= are respected on the way in', async () => {
  const r = await routeRig({ params: { cat: 'question', id: 'cmt_5' }, extra: (i) => ({ category: i % 2 ? 'question' : 'praise' }) });
  assert.match(r.page.innerHTML, /data-pick="cmt_5" tabindex="0" aria-current="true"/);
  assert.match(r.page.innerHTML, /value="question" checked/);
});

test('route: a load that fails shows one sentence and Try again; Try again loads the queue', async () => {
  const r = await routeRig({ failLoad: 1 });
  assert.match(r.page.innerHTML, /Comments did not load\. Try again\./);
  assert.deepEqual(r.said.at(-1), ['assertive', 'Comments did not load. Try again.']);
  r.click('retry');
  await tick();
  assert.match(r.page.innerHTML, /44 comments/);
  assert.equal(r.badge(), 44);
});

test('route: Edit opens the reply box; what he types is what Ctrl+Enter sends; Esc keeps the draft', async () => {
  const r = await routeRig({ n: 3 });
  r.click('edit');
  assert.match(r.page.innerHTML, /id="draft-in"/);
  r.fire('page', 'input', { target: { id: 'draft-in', value: 'Typed by hand', dataset: {} } });
  const box = { tagName: 'TEXTAREA', isContentEditable: false, closest: (sel) => (sel.includes('data-draft-editor') ? {} : null) };
  r.key('Enter', { ctrlKey: true }, box);
  await tick();
  assert.match(r.page.innerHTML, /1 done this session · 2 left/);
  await r.fireAll();
  assert.deepEqual(r.calls[0], ['approve', 'cmt_1', 'Typed by hand']);
  r.click('edit');
  r.key('Escape', {}, box);
  assert.doesNotMatch(r.page.innerHTML, /id="draft-in"/);
});

test('route: a blank reply in the box is refused with a reminder and the comment stays', async () => {
  const r = await routeRig({ n: 3 });
  r.click('edit');
  r.fire('page', 'input', { target: { id: 'draft-in', value: '  ', dataset: {} } });
  r.click('keep');
  await tick();
  assert.deepEqual(r.said.at(-1), ['assertive', 'Write a reply first.']);
  assert.equal(r.badge(), 3);
});

test('route: Enter on a comment with no draft writes one first, then the next Enter sends it', async () => {
  const r = await routeRig({ n: 2, extra: (i) => (i === 1 ? { status: 'new', draft_reply: null } : {}) });
  assert.match(r.page.innerHTML, /Write a draft/);
  r.key('Enter');
  await tick();
  await tick();
  assert.deepEqual(r.calls, [['draft', 'cmt_1']]);
  assert.match(r.page.innerHTML, /Drafted by the app/);
  assert.match(r.page.innerHTML, /Send reply/);
  assert.equal(r.badge(), 2);
});

test('route: when the shared data re-sends the badge numbers without the Inbox, the Inbox number is added again', async () => {
  const r = await routeRig();
  const before = r.events.length;
  r.fire('win', 'app:counts', { detail: { problems: 1, videos: 2 } });
  assert.equal(r.events.length, before + 1);
  assert.equal(r.badge(), 44);
  r.fire('win', 'app:counts', { detail: { problems: 1, inbox: 44 } });
  assert.equal(r.events.length, before + 1, 'a detail that already has the number is left alone');
});

test('route: when the shared data sends an older Inbox number (it reads the server; a held send is not on the server yet), the page\'s own number wins', async () => {
  const r = await routeRig();
  r.key('Enter');
  await tick();
  assert.equal(r.badge(), 43, 'his send is held for the Undo time');
  const before = r.events.length;
  r.fire('win', 'app:counts', { detail: { problems: 1, videos: 2, inbox: 44, posts: 1 } });
  assert.equal(r.events.length, before + 1, 'the stale 44 is answered');
  assert.equal(r.badge(), 43);
  r.fire('win', 'app:counts', { detail: { problems: 1, videos: 2, inbox: 43 } });
  assert.equal(r.events.length, before + 1, 'the same number is left alone: no loop');
});

test('route: a badge event that comes before the first load is in is not answered with a zero from the still empty queue', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let rig = null;
  const ready = routeRig({ gate, expose: (x) => { rig = x; } });
  await tick();
  rig.fire('win', 'app:counts', { detail: { problems: 1, videos: 2, inbox: 44 } });
  assert.equal(rig.events.length, 0, 'nothing is sent while the page knows no number');
  release();
  await ready;
  assert.equal(rig.badge(), 44);
  assert.equal(rig.events.filter((e) => e.detail.inbox === 0).length, 0, 'a zero was never sent');
});

test('route: "Check for new comments" asks the server, looks again, and puts only the new comments on top', async () => {
  const r = await routeRig({ n: 3, loads: (count, first) => (count < 2 ? first : [row(100, { status: 'new', draft_reply: null }), row(101, { status: 'new', draft_reply: null }), ...first]) });
  r.click('fetch');
  await tick();
  await tick();
  assert.deepEqual(r.calls, [['fetch']]);
  assert.equal(r.badge(), 5);
  assert.deepEqual(r.said.slice(-2).map((s) => s[1]), ['Checking for new comments. New ones appear here.', '2 new comments arrived.']);
  assert.match(r.page.innerHTML, /data-pick="cmt_1" tabindex="0" aria-current="true"/, 'his place in the queue did not move');
});

test('route: with nothing new the check says so after two looks; with checking switched off it does not call the server', async () => {
  const r = await routeRig({ n: 3 });
  r.click('fetch');
  await tick();
  await tick();
  assert.equal(r.loadCount, 3, 'one load at the start, two looks');
  assert.deepEqual(r.said.at(-1), ['polite', 'No new comments.']);
  const off = await routeRig({ n: 3, settings: { community: { fetchComments: false } } });
  off.click('fetch');
  await tick();
  assert.deepEqual(off.calls, []);
  assert.match(off.said.at(-1)[1], /^Checking for comments is off\./);
});

test('route: leaving the page sends what is still waiting and takes its listeners off', async () => {
  const r = await routeRig();
  r.key('Enter');
  await tick();
  r.handle.destroy();
  await tick();
  await tick();
  assert.deepEqual(r.calls, [['approve', 'cmt_1', 'Draft 1'], ['send', 'cmt_1']]);
  assert.equal(r.lists.get('doc:keydown').length, 0);
  assert.equal(r.lists.get('win:app:counts').length, 0);
  const after = r.events.length;
  r.key('Enter');
  assert.equal(r.events.length, after, 'a closed page does nothing');
});

// ---------- part 6: what a sighted user sees (fix round H4 M2 M3 L3 L6) ----------
const noticeOf = (r) => /<p class="inb-notice" data-tone="(\w+)">([^<]*)/.exec(r.page.innerHTML)?.slice(1) ?? null;

test('route: a blank reply, a failed draft and a refused fetch are written on the page, not only spoken', async () => {
  const r = await routeRig({ n: 3, failServer: { draft: 'The draft service is down' }, extra: (i) => (i === 3 ? { status: 'new', draft_reply: null } : {}) });
  r.click('edit');
  r.fire('page', 'input', { target: { id: 'draft-in', value: ' ', dataset: {} } });
  r.click('keep');
  await tick();
  assert.deepEqual(noticeOf(r), ['error', 'Write a reply first.']);
  r.key('j');
  r.key('j');
  assert.equal(noticeOf(r), null, 'the next thing he does clears it');
  r.key('Enter');
  await tick();
  await tick();
  assert.deepEqual(noticeOf(r), ['error', 'Could not write a draft. The draft service is down']);
  const f = await routeRig({ n: 2, failServer: { fetch: 'Offline' } });
  f.click('fetch');
  await tick();
  assert.deepEqual(noticeOf(f), ['error', 'Could not start the check. Offline']);
});

test('route: result sentences are visible too (a polite sentence is a note), and Dismiss clears the line', async () => {
  const r = await routeRig({ n: 3 });
  r.click('later');
  await tick();
  assert.deepEqual(noticeOf(r), ['info', 'Moved to the back of the queue.']);
  r.click('dismiss');
  assert.equal(noticeOf(r), null);
  assert.equal(r.said.at(-1)[1], 'Moved to the back of the queue.', 'it was spoken as well');
});

test('route: a failed send comes back with the message on the page; the next visit still shows what the last visit could not', async () => {
  const gone = await routeRig({ n: 3, failServer: { send: 'Publishing is paused' } });
  gone.key('Enter');
  await tick();
  gone.handle.destroy(); // he left inside the undo time: the reply is sent now, and it fails
  await tick();
  await tick();
  assert.equal(gone.badge(), 2, 'a page that is gone is not repainted');
  const again = await routeRig({ n: 3 });
  assert.deepEqual(noticeOf(again), ['error', 'Could not send the reply to Ravi Kumar. It is back in your queue. Publishing is paused']);
  const third = await routeRig({ n: 3 });
  assert.equal(noticeOf(third), null, 'shown once');
});

test('route: every send waiting out its Undo time has its own Undo button on the page; it cancels that send only', async () => {
  const r = await routeRig({ n: 5 });
  r.key('Enter');
  r.key('x');
  await tick();
  assert.match(r.page.innerHTML, /data-action="undo-send:cmt_1"/, 'the send is still pending after the drop replaced its toast');
  r.click('undo-send:cmt_1');
  await tick();
  assert.doesNotMatch(r.page.innerHTML, /undo-send:/);
  assert.equal(r.badge(), 4, 'cmt_1 is back, cmt_2 stays dropped');
  await r.fireAll();
  assert.deepEqual(r.calls, [['status', 'cmt_2', 'ignored']]);
});

test('route: the pending row goes away when the send has gone out, and a failed job puts the comment back with a visible line', async () => {
  const r = await routeRig({ n: 3, jobs: [{ status: 'failed', last_error: 'No permission to reply' }] });
  r.key('Enter');
  await tick();
  assert.match(r.page.innerHTML, /undo-send:cmt_1/);
  await r.fireAll();
  assert.doesNotMatch(r.page.innerHTML, /undo-send:/);
  assert.equal(r.badge(), 3, 'the comment is back');
  const [tone, text] = noticeOf(r);
  assert.equal(tone, 'error');
  assert.match(text, /^The reply to Ravi Kumar was not sent\. No permission to reply/);
  assert.match(r.page.innerHTML, />Copy reply</, 'it cannot be sent again, so the primary copies');
});

test('route: while a check runs the Check button is busy and a second click does not queue another job', async () => {
  let open;
  const fetchGate = { promise: new Promise((resolve) => { open = resolve; }) };
  const r = await routeRig({ n: 3, fetchGate });
  r.click('fetch');
  await tick();
  assert.match(r.page.innerHTML, /data-action="fetch"[^>]*aria-busy="true"/);
  r.click('fetch');
  r.click('fetch');
  await tick();
  assert.deepEqual(r.calls, [['fetch']], 'one job');
  open();
  await tick();
  await tick();
  await tick();
  assert.doesNotMatch(r.page.innerHTML, /data-action="fetch"[^>]*aria-busy="true"/, 'free again');
  r.click('fetch');
  await tick();
  assert.equal(r.calls.filter((c) => c[0] === 'fetch').length, 2, 'a later check is allowed');
});

test('route: when the look for new comments cannot read them it says so, not "No new comments."', async () => {
  const r = await routeRig({ n: 3, failLoadAt: 2 });
  r.click('fetch');
  await tick();
  await tick();
  await tick();
  assert.deepEqual(noticeOf(r), ['error', 'Could not look for new comments. Try again in a minute.']);
  assert.ok(!r.said.some((s) => s[1] === 'No new comments.'));
});

test('route: when the server cap of 200 comments is hit the page says "or more"', async () => {
  const r = await routeRig({ n: 44, capped: true });
  assert.match(r.page.innerHTML, /<strong>44 or more comments<\/strong>/);
  assert.match(r.page.innerHTML, /All <span class="pp-cat-n">44\+<\/span>/);
});

test('route: the arrow keys move the queue even with single-key shortcuts off', async () => {
  const r = await routeRig({ n: 5 });
  r.doc.documentElement.dataset.singleKeys = 'off';
  r.key('ArrowDown');
  assert.match(r.page.innerHTML, /data-pick="cmt_2" tabindex="0" aria-current="true"/);
  r.key('ArrowUp');
  assert.match(r.page.innerHTML, /data-pick="cmt_1" tabindex="0" aria-current="true"/);
  r.key('j');
  assert.match(r.page.innerHTML, /data-pick="cmt_1" tabindex="0" aria-current="true"/, 'letters are off');
});

// ---------- wave 4: the send rules on the page, and the phone ----------
test('route: a send that may have gone out shows the check card; "I checked: it is not there, send again" sends with the confirmation', async () => {
  const r = await routeRig({ n: 3, jobs: [{ status: 'failed', last_error: 'The connection dropped', result: { delivery: 'ambiguous' } }] });
  r.key('Enter');
  await r.fireAll();
  assert.match(r.page.innerHTML, /data-action="confirm-send:cmt_1"/);
  assert.match(r.page.innerHTML, /data-action="mark-sent:cmt_1"/);
  assert.doesNotMatch(r.page.innerHTML, /data-action="keep"/);
  assert.match(noticeOf(r)[1], /^The reply to Ravi Kumar may already be on YouTube\./);
  r.click('confirm-send:cmt_1');
  assert.match(r.page.innerHTML, /undo-send:cmt_1/, 'the Undo window is the same');
  await r.fireAll();
  assert.deepEqual(r.calls.filter((c) => c[0] === 'send'), [['send', 'cmt_1'], ['send', 'cmt_1', { confirmNotPosted: true }]]);
});

test('route: a 409 from the server puts its sentence on the card, and "It is there: mark as sent" records it with an Undo', async () => {
  const sentence = 'The last try to reply on YouTube may already have gone out before it failed. Open the comment on YouTube and check. If your reply is there, mark it as sent. If it is not there, send again and confirm.';
  const r = await routeRig({ n: 3, failServer: { sendError: Object.assign(new Error(sentence), { status: 409 }) } });
  r.key('Enter');
  await r.fireAll();
  assert.match(r.page.innerHTML, new RegExp(`<p class="inb-note">${sentence.replace(/[.?]/g, '\\$&')}</p>`));
  r.click('mark-sent:cmt_1');
  await tick();
  assert.equal(r.badge(), 2);
  assert.deepEqual(r.calls.at(-1), ['status', 'cmt_1', 'sent']);
  assert.equal(r.toasts.at(-1).opts.undo.label, 'Undo');
});

test('route: a double click cannot send two replies: a second click on a send button within a moment is ignored (the next card is under the mouse)', async () => {
  const r = await routeRig({ n: 4 });
  r.click('keep');
  r.click('keep');
  await tick();
  assert.equal(r.badge(), 3, 'one comment went into the window, not two');
  r.clock += 500;
  r.click('keep');
  await tick();
  assert.equal(r.badge(), 2, 'a deliberate second click, half a second later, works');
  r.click('drop');
  r.click('drop');
  await tick();
  assert.equal(r.badge(), 0, 'Drop is not held back: it can be undone, so two quick drops are two decisions');
});

test('route: on a touch screen the reply box is scrolled into view when it takes focus (the keyboard would hide it); never on a mouse screen', async () => {
  const seen = [];
  const box = (id) => ({ id, scrollIntoView: (opts) => seen.push([id, opts]) });
  const r = await routeRig({ n: 3 });
  r.fire('page', 'focusin', { target: box('draft-in') });
  await tick();
  assert.deepEqual(seen, [], 'a mouse screen: nothing moves');
  r.touch = true;
  r.fire('page', 'focusin', { target: box('draft-in') });
  r.fire('page', 'focusin', { target: box('something-else') });
  await tick();
  assert.deepEqual(seen, [['draft-in', { block: 'center', behavior: 'auto' }]], 'only the reply box, centred (no animation: reduced motion is on in this rig)');
});

// ---------- wave 4 review H1: a check card is not editable ----------
test('route: Edit does not open the reply box on a check card (click or the E key), so an edit can never be lost behind "send again"', async () => {
  const r = await routeRig({ n: 3, jobs: [{ status: 'failed', last_error: 'The connection dropped', result: { delivery: 'ambiguous' } }] });
  r.key('Enter');
  await r.fireAll();
  assert.match(r.page.innerHTML, /data-action="confirm-send:cmt_1"/, 'it is a check card');
  r.click('edit');
  assert.doesNotMatch(r.page.innerHTML, /id="draft-in"/);
  r.key('e');
  assert.doesNotMatch(r.page.innerHTML, /id="draft-in"/);
  r.click('confirm-send:cmt_1');
  await r.fireAll();
  assert.deepEqual(r.calls.filter((c) => c[0] === 'approve').at(-1), ['approve', 'cmt_1', 'Draft 1'], 'the draft that was shown is the one that goes out');
});
