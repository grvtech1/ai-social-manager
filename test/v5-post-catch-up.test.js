// UI3 D1c: "Post it now" on the Post screen, for a missed post the server offers to post (GET /api/content/:id/catch-up,
// POST /api/posts/:id/catch-up). It leads to a real publish: never sent without the confirm, never twice, never on load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { offersFor } from '../public/v5/features/post/catch-up.model.js';
import { judgePress } from '../public/v5/core/press-guard.js';
import { phoneBlockEntry } from '../src/web/phone.js';
import { open, videoWith, ID, KEY, MISSED, OFFER, CUT } from './v5-post-actions-rig.mjs';

const WRITE = Object.freeze({ method: 'POST', path: '/api/posts/p3/catch-up', body: { key: KEY } });
const missed = (over = {}) => ({ video: videoWith({ posts: [MISSED] }), offers: [OFFER], ...over });
const OPEN = Object.freeze({ catch: 'open', platform: 'instagram' });
const ask = (p) => p.click(OPEN);
const yes = (p) => p.click({ catch: 'go' });

// ---------- the model ----------

const STATES = [{ key: 'instagram', postId: 'p3', state: 'missed' }];
const ROWS = [{ key: 'instagram', canPost: true }];
const read = (answer, over = {}) => offersFor(answer, { contentId: ID, states: STATES, rows: ROWS, ...over });

test('an offer is shown for the missed post it names', () => {
  assert.deepEqual(read({ offers: [OFFER] }), [{ key: KEY, postId: 'p3', platform: 'instagram' }]);
});

test('an answer that is not as the server writes it means no offer', () => {
  for (const answer of [null, undefined, {}, [], 'ok', { offers: null }, { offers: 'x' }, { offers: [null] }, { offers: [{}] }]) assert.deepEqual(read(answer), [], JSON.stringify(answer));
  for (const odd of [{ key: 5 }, { key: '' }, { key: 'other@2026' }, { postId: 'p9', key: 'p9@2026' }, { contentId: 'another' }, { platform: 'youtube' }, { platform: 'tiktok' }]) {
    assert.deepEqual(read({ offers: [{ ...OFFER, ...odd }] }), [], JSON.stringify(odd));
  }
});

test('no offer for a post that is not missed, or where the platform cannot take the video', () => {
  assert.deepEqual(read({ offers: [OFFER] }, { states: [{ ...STATES[0], state: 'scheduled' }] }), []);
  assert.deepEqual(read({ offers: [OFFER] }, { states: [] }), []);
  assert.deepEqual(read({ offers: [OFFER] }, { rows: [{ key: 'instagram', canPost: false }] }), []);
});

// ---------- the screen ----------

test('a missed post with an offer shows Post it now; loading sends nothing', async (t) => {
  const p = await open(t, missed());
  assert.match(p.html('#p-catch'), />Post it now</);
  assert.match(p.html('#p-catch'), /Instagram missed its time/);
  assert.equal(p.reads(`/api/content/${ID}/catch-up`), 1);
  assert.deepEqual(p.writes(), []);
});

test('nothing in the address sends it', async (t) => {
  const p = await open(t, missed({ rest: [ID, 'catch-up', KEY] }));
  assert.deepEqual(p.writes(), []);
});

test('no offer, an odd answer or a failed read: no button', async (t) => {
  for (const over of [{ offers: [] }, { answer: null }, { answer: { offers: 'x' } }, { answer: [OFFER] }]) {
    const p = await open(t, missed(over));
    assert.equal(p.html('#p-catch'), '', JSON.stringify(over));
  }
});

test('a video with no missed post does not even ask for offers', async (t) => {
  const p = await open(t, { video: videoWith({ posts: [{ ...MISSED, state: 'published' }] }) });
  assert.equal(p.reads(`/api/content/${ID}/catch-up`), 0);
});

test('the confirm names the platform, puts the focus on Cancel and marks the opener', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  const box = p.html('#p-catch');
  assert.match(box, /class="confirm/);
  assert.match(box, /Post it on Instagram now\?/);
  assert.match(box, /It will be posted on Instagram/);
  assert.match(box, /data-catch="open"[^>]*aria-disabled="true"/);
  assert.ok(box.indexOf('data-catch="no"') < box.indexOf('data-catch="go"'), 'Cancel comes first');
  assert.equal(p.focused.at(-1), '#p-catch [data-catch="no"]');
  assert.deepEqual(p.writes(), []);
});

test('the confirm says so when publishing is paused', async (t) => {
  const paused = await open(t, missed({ ops: { paused: { publishing: true } } }));
  await ask(paused);
  assert.match(paused.html('#p-catch'), /Publishing is paused, so it cannot go out until/);
});

test('Export only: no button, the app would refuse the send and the one offer would be used up', async (t) => {
  const p = await open(t, missed({ mode: 'export_only' }));
  assert.equal(p.html('#p-catch'), '');
  await ask(p);
  await yes(p);
  assert.deepEqual(p.writes(), []);
});

test('yes sends the offer key once, reads the video again and says so', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  const before = p.reads(`/api/content/${ID}`);
  p.server.after = (s) => { s.video = videoWith({ posts: [{ ...MISSED, state: 'scheduled' }] }); s.offers = []; };
  await yes(p);
  assert.deepEqual(p.writes(), [WRITE]);
  assert.equal(p.reads(`/api/content/${ID}`), before + 1);
  assert.equal(p.html('#p-catch'), '');
  assert.match(p.text('#p-catch-say'), /Instagram/);
  assert.equal(p.focused.at(-1), '#p-catch-say');
});

test('a second press on the opener, on Cancel or on yes sends nothing more', async (t) => {
  const p = await open(t, missed());
  await yes(p); // no question open
  await ask(p);
  await ask(p);
  assert.deepEqual(p.writes(), []);
  assert.equal(p.focused.at(-1), '#p-catch [data-catch="no"]');
  p.hold('/catch-up');
  await yes(p);
  await yes(p);
  await ask(p);
  assert.equal(p.writes().length, 1);
  assert.match(p.html('#p-catch'), /data-catch="go"[^>]*aria-disabled="true"/);
  await p.release();
  await yes(p);
  assert.equal(p.writes().length, 1);
});

test('the key is not sent a second time even when the server still offers it', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  await yes(p);
  assert.equal(p.html('#p-catch'), '');
  await ask(p);
  await yes(p);
  assert.equal(p.writes().length, 1);
});

test('a double click or double tap on the opener cannot answer the question', () => {
  const opener = judgePress(null, { sig: 'open', boxed: false, at: 1000, x: 10, y: 10, detail: 1 });
  for (const detail of [1, 2]) assert.equal(judgePress(opener.last, { sig: 'go', boxed: true, at: 1200, x: 12, y: 14, detail }).swallow, true);
});

test('Cancel and Escape close the question, send nothing and give the opener the focus back', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  await p.click({ catch: 'no' });
  assert.doesNotMatch(p.html('#p-catch'), /data-catch="go"/);
  assert.equal(p.focused.at(-1), '#p-catch [data-catch="open"][data-platform="instagram"]');
  await ask(p);
  const esc = await p.key('Escape', '.catch-ask');
  assert.equal(esc.prevented, true);
  assert.doesNotMatch(p.html('#p-catch'), /data-catch="go"/);
  assert.deepEqual(p.writes(), []);
});

test('a refusal says why in a plain sentence, reads again and takes the button away', async (t) => {
  const p = await open(t, missed());
  p.server.refuse = { message: 'This catch-up offer is no longer available', hint: 'It ended, was already used, or the post changed.' };
  await ask(p);
  const before = p.reads(`/api/content/${ID}`);
  await yes(p);
  assert.match(p.text('#p-catch-say'), /^It was not posted\. This catch-up offer is no longer available/);
  assert.equal(p.reads(`/api/content/${ID}`), before + 1);
  assert.equal(p.html('#p-catch'), '');
});

test('a lost answer says it may have gone through, and does not offer it again', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  p.server.lost = true;
  await yes(p);
  assert.match(p.text('#p-catch-say'), /may have gone through/);
  assert.equal(p.html('#p-catch'), '');
  assert.equal(p.writes().length, 1);
});

test('sent but the video cannot be read again: it says so and the button is gone', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  p.server.readDown = true;
  await yes(p);
  assert.match(p.text('#p-catch-say'), /could not read/);
  assert.equal(p.html('#p-catch'), '');
});

test('while another write is on its way it does not start, and while it is on its way nothing else does', async (t) => {
  const p = await open(t, missed({ video: videoWith({ posts: [MISSED], ...CUT }) }));
  p.hold('/fb-version/ok');
  await p.click({ fbok: 'open' });
  await p.click({ fbok: 'go' });
  await ask(p);
  assert.doesNotMatch(p.html('#p-catch'), /data-catch="go"/);
  await p.release();
  await ask(p);
  p.hold('/catch-up');
  await yes(p);
  await p.click({ after: 'tryAgain', key: 'instagram' });
  assert.deepEqual(p.writes().map((w) => w.path), [`/api/content/${ID}/fb-version/ok`, '/api/posts/p3/catch-up']);
});

test('the phone may post it: phone.js refuses neither catch-up route, and the button is on', async (t) => {
  assert.equal(phoneBlockEntry('POST', '/api/posts/p3/catch-up'), null);
  assert.equal(phoneBlockEntry('GET', `/api/content/${ID}/catch-up`), null);
  const p = await open(t, missed({ canWrite: false }));
  assert.doesNotMatch(p.html('#p-catch'), /disabled/);
  await ask(p);
  await yes(p);
  assert.deepEqual(p.writes(), [WRITE]);
});

test('a question whose offer is gone is closed with a sentence, and yes then sends nothing', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  p.server.after = (s) => { s.video = videoWith({ posts: [{ ...MISSED, state: 'scheduled' }] }); s.offers = []; };
  await p.click({ after: 'tryAgain', key: 'instagram' }); // another button of the same post is pressed while the question is open
  assert.doesNotMatch(p.html('#p-catch'), /data-catch="go"/);
  assert.match(p.text('#p-catch-say'), /changed while the question was open/);
  await yes(p);
  assert.deepEqual(p.writes().map((w) => w.path), ['/api/posts/p3/retry']);
});

test('after leaving the screen nothing more is drawn or sent', async (t) => {
  const p = await open(t, missed());
  await ask(p);
  p.hold('/catch-up');
  await yes(p);
  p.leave();
  const before = p.html('#p-catch');
  await p.release();
  assert.equal(p.html('#p-catch'), before);
  assert.equal(p.writes().length, 1);
});
