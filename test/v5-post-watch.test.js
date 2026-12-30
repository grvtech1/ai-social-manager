// The Post screen asks again on its own while a post is on its way (public/v5/features/post/post.watch.js), and says "Next" for a platform
// that waits for its turn. Fake clock, no network, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextLook, createPostWatch, keepFocus, FAST_MS, SLOW_MS, SLOW_AFTER_MS, AHEAD_MS, LOST_AFTER } from '../public/v5/features/post/post.watch.js';
import { postStates } from '../public/v5/features/post/states.model.js';
import { postHead } from '../public/v5/features/post/head.model.js';

const NOW = Date.parse('2026-12-30T15:30:00Z');
const iso = (ms) => new Date(NOW + ms).toISOString();
const one = (state, say = '', postId = 'p1') => ({ state, say, postId });
const look = (states, posts = [], more = {}) => nextLook({ states, posts, now: NOW, ...more });

test('how soon to look again', () => {
  assert.equal(look([one('uploading')]), FAST_MS);
  assert.equal(look([one('processing_remote')]), FAST_MS);
  assert.equal(look([one('uploading')], [], { quietMs: SLOW_AFTER_MS }), SLOW_MS, 'a long wait asks less often');
  for (const say of ['sending', 'turn', 'late']) assert.equal(look([one('scheduled', say)], [{ id: 'p1', scheduled_at: iso(-60_000) }]), FAST_MS, say);
  assert.equal(look([one('scheduled')], [{ id: 'p1', scheduled_at: iso(20_000) }]), 21_000, 'just after its time');
  assert.equal(look([one('scheduled')], [{ id: 'p1', scheduled_at: iso(5 * 3_600_000) }]), AHEAD_MS);
  assert.equal(look([one('failed'), one('uploading')]), FAST_MS, 'one that moves is enough');
});

test('nothing moves on its own: it never asks', () => {
  for (const state of ['published', 'failed', 'missed', 'held_for_review', 'cancelled', 'uploaded_private']) assert.equal(look([one(state)]), null, state);
  for (const say of ['paused', 'exportOnly', 'stuck']) assert.equal(look([one('scheduled', say)], [{ id: 'p1', scheduled_at: iso(-1000) }]), null, say);
  assert.equal(look([one('needs_reconciliation', 'look')]), null, 'only his own look can settle it');
  assert.equal(look([]), null);
});

/** A watch on a clock that the test moves. answers = what read() gives, one after another (an Error is thrown). */
function rig({ answers = [], states = [one('uploading')] } = {}) {
  let now = 0;
  let timers = [];
  let onVisible = () => {};
  const said = [];
  let reads = 0;
  let shown = states;
  const page = { hidden: false, addEventListener: (_type, fn) => { onVisible = fn; } };
  const stop = new AbortController();
  const watch = createPostWatch({
    read: async () => { reads += 1; const a = answers.shift(); if (a instanceof Error) throw a; if (Array.isArray(a)) shown = a; return Boolean(a); },
    facts: () => ({ states: shown, posts: [] }), lost: (is) => said.push(is), page, signal: stop.signal,
    timers: { now: () => now, set: (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; }, clear: (timer) => { timers = timers.filter((x) => x !== timer); } },
  });
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  return {
    watch, page, stop, said, reads: () => reads, waiting: () => timers.length,
    pass: async (ms) => {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((x) => x.at <= end).toSorted((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        timers = timers.filter((x) => x !== next);
        next.fn();
        await settle();
      }
      now = end;
    },
    show: async (hidden) => { page.hidden = hidden; onVisible(); await settle(); },
  };
}

test('it asks until the post has ended, then stops', async () => {
  const r = rig({ answers: [false, false, [one('published')]] });
  r.watch.follow();
  await r.pass(60_000);
  assert.equal(r.reads(), 3);
  assert.equal(r.waiting(), 0);
});

test('a page in the background does not ask; it asks at once when he looks again, and only once at a time', async () => {
  const r = rig();
  r.watch.follow();
  r.page.hidden = true;
  await r.pass(60_000);
  assert.equal(r.reads(), 0);
  await r.show(false);
  assert.equal(r.reads(), 1);
  await r.show(false);
  assert.equal(r.reads(), 1, 'the next look is planned already');
});

test('no answer three times: the page says so, and takes it back when the app answers', async () => {
  const no = () => new Error('down');
  const r = rig({ answers: [...Array.from({ length: LOST_AFTER + 1 }, no), false] });
  r.watch.follow();
  await r.pass(FAST_MS * (LOST_AFTER - 1));
  assert.deepEqual(r.said, []);
  await r.pass(FAST_MS * 3);
  assert.deepEqual(r.said, [true, false]);
});

test('the screen was read by a press of his: the misses start from nothing again', async () => {
  const no = () => new Error('down');
  const r = rig({ answers: [no(), no(), no(), no(), no()] });
  r.watch.follow();
  await r.pass(FAST_MS * 2);
  r.watch.follow();
  await r.pass(FAST_MS * 2);
  assert.deepEqual(r.said, []);
});

test('the screen is closed: nothing is asked any more', async () => {
  const r = rig();
  r.watch.follow();
  r.stop.abort();
  await r.pass(60_000);
  assert.equal(r.reads(), 0);
});

const OK = { id: 'a1', version_id: 'v1', decision: 'approved', revoked_at: null };
const row = (platform, state, ago) => ({ id: `p-${platform}`, platform, state, version_id: 'v1', approval_id: 'a1', scheduled_at: iso(-ago) });

test('one platform is being sent: the others are next, not "Sending" and not late, however long it takes', () => {
  for (const ago of [10_000, 9 * 60_000]) {
    const posts = [row('instagram', 'uploading', ago), row('youtube', 'scheduled', ago), row('facebook', 'scheduled', ago)];
    const states = postStates({ posts, approvals: [OK], versionId: 'v1', currentApprovalId: 'a1', itemState: 'uploading', tz: 'Asia/Kolkata', now: NOW });
    assert.deepEqual(states.map((s) => [s.key, s.word]), [['instagram', 'Sending'], ['youtube', 'Next'], ['facebook', 'Next']]);
    assert.equal(states[1].todo, 'The app sends to one place at a time. This one starts on its own.');
    const head = postHead({ states, posts, approvalId: 'a1', contentId: 'c1', tz: 'Asia/Kolkata', now: NOW });
    assert.equal(head.title, 'Posting now on Instagram. YouTube and Facebook are next.');
  }
});

test('a paused post does not become "Next", and with nothing on its way an old one is still late', () => {
  const base = { approvals: [OK], versionId: 'v1', currentApprovalId: 'a1', itemState: 'scheduled', tz: 'Asia/Kolkata', now: NOW };
  const [, paused] = postStates({ ...base, posts: [row('instagram', 'uploading', 600_000), row('youtube', 'scheduled', 600_000)], paused: true });
  assert.equal(paused.say, 'paused');
  const [, late] = postStates({ ...base, posts: [row('instagram', 'failed', 600_000), row('youtube', 'scheduled', 600_000)] });
  assert.equal(late.say, 'late');
});

test('a drawing that replaces the control he is on puts him back on it, with the caret', (t) => {
  const had = globalThis.CSS;
  globalThis.CSS = { escape: (s) => s };
  t.after(() => { globalThis.CSS = had; });
  const calls = [];
  const old = { id: 'cap-text', selectionStart: 3, selectionEnd: 5 };
  const fresh = { focus: () => calls.push('focus'), setSelectionRange: (a, b) => calls.push([a, b]) };
  const page = { activeElement: old, body: {} };
  const view = { contains: () => true, querySelector: (sel) => (sel === '[id="cap-text"]' ? fresh : null) };
  keepFocus(view, () => { page.activeElement = page.body; }, page);
  assert.deepEqual(calls, ['focus', [3, 5]]);
  keepFocus(view, () => {}, { ...page, activeElement: old });
  assert.equal(calls.length, 2, 'not replaced: left alone');
});
