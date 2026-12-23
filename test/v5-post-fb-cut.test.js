// UI3 D1c: the Facebook cut that waits for his word (urls.fbNeedsReview): the Post screen plays it and takes
// "This Facebook cut looks good" (POST /api/content/:id/fb-version/ok), with a question first. Laptop only (src/web/phone.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fbCut } from '../public/v5/features/post/fb-cut.model.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { phoneBlockEntry } from '../src/web/phone.js';
import { detailOf } from './v5-post-decide-standin.mjs';
import { secondPress } from './v5-post-actions-press.mjs';
import { open, videoWith, ID, CUT, MADE } from './v5-post-actions-rig.mjs';

const WRITE = Object.freeze({ method: 'POST', path: `/api/content/${ID}/fb-version/ok`, body: { renderId: 'r1', madeAt: MADE } });
const waiting = (over = {}) => ({ video: videoWith(CUT), ...over });
const reviewed = videoWith({ ...CUT, urls: { ...CUT.urls, fbNeedsReview: false } });
const ask = (p) => p.click({ fbok: 'open' });
const yes = (p) => p.click({ fbok: 'go' });

test('there is a cut to judge only when the server says so and gives this app’s own file', () => {
  const render = { id: 'r1', timings: { fbVersion: { madeAt: MADE } } };
  const urls = { fb: '/files/a/facebook.mp4', fbNeedsReview: true };
  assert.deepEqual(fbCut({ urls, render }), { renderId: 'r1', madeAt: MADE, url: '/files/a/facebook.mp4?v=2026-12-22T09%3A00%3A00.000Z' });
  assert.deepEqual(fbCut({ urls, render: { id: 'r1' } }), { renderId: 'r1', madeAt: null, url: '/files/a/facebook.mp4?v=r1' }, 'a cut recorded before madeAt');
  for (const odd of [null, {}, { fb: '/files/a.mp4' }, { ...urls, fbNeedsReview: 'yes' }, { ...urls, fb: null }, { ...urls, fb: 'https://example.com/a.mp4' }]) {
    assert.equal(fbCut({ urls: odd, render }), null, JSON.stringify(odd));
  }
  assert.equal(fbCut({ urls, render: null }), null);
});

test('the screen plays the cut and offers the OK; loading sends nothing', async (t) => {
  const p = await open(t, waiting());
  assert.match(p.html('#p-fbcut'), /<video[^>]*src="\/files\/renders\/demo\/facebook\.mp4\?v=2026-12-22T09%3A00%3A00\.000Z"/);
  assert.match(p.html('#p-fbcut-acts'), />This Facebook cut looks good</);
  assert.deepEqual(p.writes(), []);
});

test('the Facebook row names the button that is on this screen', async (t) => {
  const p = await open(t, waiting());
  assert.match(p.html('#p-plats'), /press This Facebook cut looks good/);
  assert.doesNotMatch(p.html('#p-plats'), /Facebook version looks good/);
});

test('no review needed: no box', async (t) => {
  const p = await open(t, { video: reviewed });
  assert.equal(p.html('#p-fbcut'), '');
});

test('a confirm comes first, with the focus on Cancel and the opener marked', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  const box = p.html('#p-fbcut-acts');
  assert.match(box, /class="confirm/);
  assert.match(box, /data-fbok="open"[^>]*aria-disabled="true"/);
  assert.ok(box.indexOf('data-fbok="no"') < box.indexOf('data-fbok="go"'), 'Cancel comes first');
  assert.equal(p.focused.at(-1), '#p-fbcut-acts [data-fbok="no"]');
  assert.deepEqual(p.writes(), []);
});

test('yes sends the OK once, reads the video again and the box goes', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  const before = p.reads(`/api/content/${ID}`);
  p.server.after = (s) => { s.video = reviewed; };
  await yes(p);
  assert.deepEqual(p.writes(), [WRITE]);
  assert.equal(p.reads(`/api/content/${ID}`), before + 1);
  assert.equal(p.html('#p-fbcut'), '');
  assert.match(p.text('#p-fb-say'), /confirmed/);
  assert.equal(p.focused.at(-1), '#p-fb-say');
});

test('a double press sends one request at most', async (t) => {
  const p = await open(t, waiting());
  await yes(p);
  await ask(p);
  await ask(p);
  assert.deepEqual(p.writes(), []);
  p.hold('/fb-version/ok');
  await yes(p);
  await yes(p);
  await ask(p);
  assert.equal(p.writes().length, 1);
});

test('Cancel and Escape close the question and send nothing', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  await p.click({ fbok: 'no' });
  assert.doesNotMatch(p.html('#p-fbcut-acts'), /data-fbok="go"/);
  assert.equal(p.focused.at(-1), '#p-fbcut-acts [data-fbok="open"]');
  await ask(p);
  const esc = await p.key('Escape', '.fb-ask');
  assert.equal(esc.prevented, true);
  assert.doesNotMatch(p.html('#p-fbcut-acts'), /data-fbok="go"/);
  assert.deepEqual(p.writes(), []);
});

test('a refusal says why in a plain sentence and reads again', async (t) => {
  const p = await open(t, waiting());
  p.server.refuse = { message: 'This Facebook cut was already confirmed' };
  p.server.after = (s) => { s.video = reviewed; };
  await ask(p);
  const before = p.reads(`/api/content/${ID}`);
  await yes(p);
  assert.match(p.text('#p-fb-say'), /^It was not confirmed\. This Facebook cut was already confirmed/);
  assert.equal(p.reads(`/api/content/${ID}`), before + 1);
  assert.equal(p.html('#p-fbcut'), '');
});

test('on a phone the button is off with "Only on the laptop", and a press sends nothing', async (t) => {
  assert.ok(phoneBlockEntry('POST', `/api/content/${ID}/fb-version/ok`), 'phone.js refuses this route');
  const p = await open(t, waiting({ canWrite: false }));
  assert.match(p.html('#p-fbcut-acts'), /data-fbok="open"[^>]* disabled/);
  assert.match(p.html('#p-fbcut-acts'), /Only on the laptop/);
  await ask(p);
  await yes(p);
  assert.deepEqual(p.writes(), []);
});

test('confirmed but the video cannot be read again: it says so and the box does not stay', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  p.server.readDown = true;
  await yes(p);
  assert.match(p.text('#p-fb-say'), /could not read/);
  assert.equal(p.html('#p-fbcut'), '');
  await yes(p);
  assert.equal(p.writes().length, 1);
});

test('a lost answer says to look again, and the box stays as the server still has it', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  p.server.lost = true;
  await yes(p);
  assert.match(p.text('#p-fb-say'), /did not answer/);
  assert.match(p.html('#p-fbcut-acts'), /data-fbok="open"/);
  assert.doesNotMatch(p.html('#p-fbcut-acts'), /data-fbok="go"/);
});

test('a question about a cut that is gone is closed with a sentence', async (t) => {
  const p = await open(t, waiting({ video: videoWith({ ...CUT, posts: [{ id: 'p5', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2' }] }) }));
  await ask(p);
  p.server.after = (s) => { s.video = reviewed; };
  await p.click({ after: 'tryAgain', key: 'youtube' });
  assert.match(p.text('#p-fb-say'), /changed while the question was open/);
  assert.equal(p.html('#p-fbcut'), '');
  await yes(p);
  assert.deepEqual(p.writes().map((w) => w.path), ['/api/posts/p5/retry']);
});

test('a double click or double tap on the opener cannot answer the real question box', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  for (const detail of [1, 2]) assert.deepEqual(secondPress(p.html('#p-fbcut-acts'), 'fbok', detail), { swallowed: true, focused: ['no'] });
});

test('while the yes request is on its way the focus is on the busy yes button', async (t) => {
  const p = await open(t, waiting());
  await ask(p);
  p.hold('/fb-version/ok');
  await yes(p);
  assert.equal(p.focused.at(-1), '#p-fbcut-acts [data-fbok="go"]');
});

test('the Facebook note on Review links to this video’s Post screen', () => {
  const detail = { ...detailOf(), urls: { video: '/files/renders/demo/video.mp4', fbNeedsReview: true } };
  const markup = String(reviewView(reviewModel(detail, { now: Date.now() })));
  assert.match(markup, new RegExp(`<p class="rv-note">[^<]*<a class="tlink" href="#/post/${ID}">`));
});

const FAILED = { id: 'p5', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2' };
const remade = (madeAt) => videoWith({ ...CUT, posts: [FAILED], render: { ...CUT.render, timings: { fbVersion: { needsReview: true, madeAt } } } });

test('a cut made again is drawn again, and the question about the old one is closed', async (t) => {
  const p = await open(t, waiting({ video: remade(MADE) }));
  await ask(p);
  p.server.after = (s) => { s.video = remade('2026-12-22T12:00:00.000Z'); };
  await p.click({ after: 'tryAgain', key: 'youtube' });
  assert.match(p.html('#p-fbcut'), /facebook\.mp4\?v=2026-12-22T12%3A00%3A00\.000Z/);
  assert.match(p.text('#p-fb-say'), /changed while the question was open/);
  await yes(p);
  assert.deepEqual(p.writes().map((w) => w.path), ['/api/posts/p5/retry']);
});
