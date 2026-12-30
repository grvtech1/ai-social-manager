// Row 7.2: a new cover on a post that is live (features/post/live-cover.*.js), on the real post.route.js with a stand-in page and fetch.
// The cover is public at once: nothing is read or sent before his press, the question shows the picture and the platform, one cover a minute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coverPosts, coverToSend } from '../public/v5/features/post/live-cover.model.js';
import { liveCoverView } from '../public/v5/features/post/live-cover.view.js';
import { createLiveCoverWire } from '../public/v5/features/post/live-cover.wire.js';
import { CHECK_POST } from '../public/v5/strings/en.check-post.js';
import { secondPress } from './v5-post-actions-press.mjs';
import { button, open, videoWith } from './v5-post-actions-rig.mjs';

const T = CHECK_POST.live;
const live = (id, platform, over = {}) => ({ id, platform, state: 'published', mode: 'api', remote_id: `remote-${id}`, approval_id: 'a1', version_id: 'v2', published_at: '2026-12-20T10:00:00Z', ...over });
const YT = live('p1', 'youtube');
const FB = live('p2', 'facebook');
const IG = live('p3', 'instagram');
const URL = '/files/renders/demo/covers/run-2/k2.jpg';
const listed = (post, over = {}) => ({ ...post, cover: 'set', coverId: 'k1', canApplyCover: true, chosenCover: { choice: 'run-2/k2', id: 'k2', url: URL }, ...over });
const PRESS = Object.freeze({ live: 'open', post: 'p1' });
const YES = Object.freeze({ live: 'go' });
const page = (t, posts = [YT], over = {}) => open(t, { video: videoWith({ posts }), answers: { '/api/posts': posts.map((p) => listed(p)) }, ...over });
const SEND = Object.freeze({ method: 'POST', path: '/api/posts/p1/cover', body: { cover: 'run-2/k2' } });

// ---------- which posts ----------

test('only a live YouTube or Facebook post that the app published can take another cover', () => {
  const posts = [YT, FB, IG, live('p4', 'youtube', { mode: 'manual' }), live('p5', 'facebook', { remote_id: null }), live('p6', 'youtube', { state: 'scheduled' }), live('p7', 'youtube', { state: 'failed' }), live('p8', 'tiktok')];
  const states = posts.map((p) => ({ key: p.platform, postId: p.id }));
  assert.deepEqual(coverPosts({ posts }, states).map((p) => [p.id, p.name]), [['p1', 'YouTube'], ['p2', 'Facebook']]);
  assert.deepEqual(coverPosts({ posts }, [...states].reverse()).map((p) => p.id), ['p2', 'p1'], 'in the order of "Your posts"');
  assert.deepEqual(coverPosts({ posts }, [{ key: 'youtube', postId: 'p6' }]), [], 'only a post the page shows');
  assert.deepEqual(coverPosts(null, undefined), []);
});

test('the cover that would go is the one the server names for that post, with its picture', () => {
  const post = { id: 'p1', platform: 'youtube', name: 'YouTube' };
  assert.deepEqual(coverToSend([listed(FB), listed(YT)], post), { ...post, choice: 'run-2/k2', url: URL, same: false });
  assert.equal(coverToSend([listed(YT, { coverId: 'k2' })], post).same, true);
  assert.equal(coverToSend([listed(YT, { coverId: 'k2', cover: 'failed: no' })], post).same, false);
  for (const over of [{ canApplyCover: false }, { chosenCover: null }, { chosenCover: { choice: '', url: URL } }, { chosenCover: { choice: 'a/b', url: 'https://elsewhere.example/a.jpg' } }]) assert.equal(coverToSend([listed(YT, over)], post), null, JSON.stringify(over));
  for (const rows of [null, undefined, {}, [], [null], [listed(FB)]]) assert.equal(coverToSend(rows, post), undefined, 'not known is not "none"');
});

// ---------- the page ----------

test('a live post has the button; opening the page reads no picture and sends nothing', async (t) => {
  const p = await page(t, [YT, FB, IG]);
  assert.match(p.html('#p-live'), /The cover on YouTube<\/span><button [^>]*data-post="p1"[^>]*>Put a new cover on it</);
  assert.match(p.html('#p-live'), /data-post="p2"/);
  assert.match(p.html('#p-states'), /Instagram lets you change the cover only in its own app\./, 'small print in the Instagram row');
  assert.doesNotMatch(p.html('#p-live'), /Instagram lets you/);
  assert.doesNotMatch(p.html('#p-live'), /data-post="p3"/);
  assert.equal(p.reads('/api/posts'), 0);
  assert.equal(p.reads('/api/posts?covers=0'), 1);
  assert.deepEqual(p.writes(), []);
});

test('nothing is offered while no post is live', async (t) => {
  const p = await page(t, [live('p1', 'youtube', { state: 'scheduled', scheduled_at: '2036-12-22T10:00:00Z' })]);
  assert.equal(p.html('#p-live'), '');
});

test('his press asks once which cover would go and shows it with the platform; the safe button has the focus; nothing is sent yet', async (t) => {
  const p = await page(t);
  await p.click(PRESS);
  assert.equal(p.reads('/api/posts'), 1);
  const box = p.html('#p-live');
  assert.match(box, new RegExp(`<img class="live-pic" src="${URL}" alt="The cover that goes on YouTube">`));
  assert.match(box, /Put this cover on YouTube\?/);
  assert.match(box, /Everyone on YouTube sees it at once\./);
  assert.ok(box.indexOf('data-live="no"') < box.indexOf('data-live="go"'), 'the safe button comes first');
  assert.equal(p.focused.at(-1), '#p-live [data-live="no"]');
  assert.equal(p.text('#p-live-say'), '');
  assert.deepEqual(p.writes(), []);
  assert.deepEqual(secondPress(box, 'live', 2), { swallowed: true, focused: ['no'] }, 'a double press never answers the question');
});

test('the question stands under the line of its own post', async (t) => {
  const p = await page(t, [YT, FB, IG]);
  const order = () => ['data-post="p1"', 'data-post="p2"', 'live-ask-h'].map((x) => [p.html('#p-live').indexOf(x), x]).sort(([a], [b]) => a - b).map(([, x]) => x);
  await p.click(PRESS);
  assert.deepEqual(order(), ['data-post="p1"', 'live-ask-h', 'data-post="p2"']);
  await p.click({ live: 'no' });
  await p.click({ live: 'open', post: 'p2' });
  assert.deepEqual(order(), ['data-post="p1"', 'data-post="p2"', 'live-ask-h']);
});

test('Keep, Escape or any other press closes the question and sends nothing', async (t) => {
  const p = await page(t);
  await p.click(PRESS);
  await p.click({ live: 'no' });
  assert.doesNotMatch(p.html('#p-live'), /live-ask/);
  assert.equal(p.focused.at(-1), '#p-live [data-live="open"][data-post="p1"]');
  await p.click(PRESS);
  assert.equal((await p.key('Escape', '.live-ask')).prevented, true);
  assert.doesNotMatch(p.html('#p-live'), /live-ask/);
  await p.click(PRESS);
  await p.click({ plan: 'where' });
  assert.doesNotMatch(p.html('#p-live'), /live-ask/);
  assert.deepEqual(p.writes(), []);
});

test('yes sends that one cover once, then says it is there', async (t) => {
  const p = await page(t, [YT], { answers: { '/api/posts': [listed(YT)], '/api/renders/r1/covers': RUNS } });
  await p.click(PRESS);
  p.hold('/cover');
  await p.click(YES);
  assert.match(p.html('#p-live'), /data-live="go" aria-disabled="true" aria-busy="true">Sending the cover…</);
  await p.click(YES);
  await p.click({ live: 'no' });
  await p.press(OTHER);
  assert.doesNotMatch(p.html('#p-cover'), /needs a new OK/, 'another change waits its turn');
  assert.deepEqual(p.writes(), [SEND], 'one request at a time on the whole page');
  await p.release();
  assert.deepEqual(p.writes(), [SEND]);
  assert.equal(p.text('#p-live-say'), 'The new cover is on YouTube.');
  assert.equal(p.focused.at(-1), '#p-live-say');
  assert.doesNotMatch(p.html('#p-live'), /live-ask/);
});

test('not twice in a minute: the second press reads and sends nothing', async (t) => {
  const p = await page(t);
  await p.click(PRESS);
  await p.click(YES);
  await p.click(PRESS);
  assert.equal(p.text('#p-live-say'), 'A cover went to YouTube less than a minute ago. Wait a minute, then press the button again.');
  assert.equal(p.at('#p-live-say').className, 'say bad');
  assert.equal(p.reads('/api/posts'), 1);
  assert.deepEqual(p.writes(), [SEND]);
});

test('the emergency stop, paused publishing and Export only hold it, with the reason', async (t) => {
  for (const [over, words] of [[{ ops: { emergencyStop: true } }, T.paused], [{ ops: { paused: { publishing: true } } }, T.paused], [{ mode: 'export_only' }, T.exportOnly]]) {
    const p = await page(t, [YT], over);
    await p.click(PRESS);
    assert.equal(p.text('#p-live-say'), words);
    assert.equal(p.reads('/api/posts'), 0);
    assert.deepEqual(p.writes(), []);
  }
});

test('no chosen cover, or a list that cannot be read: one sentence with what to do, no question', async (t) => {
  const none = await page(t, [YT], { answers: { '/api/posts': [listed(YT, { canApplyCover: false, chosenCover: null })] } });
  await none.click(PRESS);
  assert.equal(none.text('#p-live-say'), T.none);
  const odd = await page(t, [YT], { answers: { '/api/posts': [] } });
  await odd.click(PRESS);
  assert.equal(odd.text('#p-live-say'), T.unread);
  for (const p of [none, odd]) assert.doesNotMatch(p.html('#p-live'), /live-ask/);
});

test('a refusal says that nothing changed and why; he may try again at once', async (t) => {
  const p = await page(t);
  await p.click(PRESS);
  p.server.refuse = { message: 'The chosen cover changed after this page was opened', hint: 'Look at it again.' };
  await p.click(YES);
  assert.equal(p.text('#p-live-say'), 'The cover on YouTube was not changed. The chosen cover changed after this page was opened. Look at it again.');
  p.server.refuse = null;
  await p.click(PRESS);
  assert.match(p.html('#p-live'), /live-ask/);
});

test('the day’s points are named only when YouTube refuses for them', async (t) => {
  const p = await page(t, [YT, FB]);
  const refused = async (press, message) => { p.server.refuse = { message }; await p.click(press); await p.click(YES); return p.text('#p-live-say'); };
  assert.match(await refused(PRESS, 'YouTube did not take the cover (you have exceeded your quota)'), / A cover uses 50 of the day’s YouTube points\.$/);
  assert.doesNotMatch(await refused(PRESS, 'YouTube did not take the cover (forbidden)'), /points/);
  assert.doesNotMatch(await refused({ live: 'open', post: 'p2' }, 'Facebook has a quota too'), /YouTube points/);
  assert.doesNotMatch(p.html('#p-live'), /points/);
});

test('no answer, or an error on the way: the cover may be there, so it is not called refused and waits its minute', async (t) => {
  for (const change of [(s) => { s.lost = true; }, (s) => { s.refuse = { status: 502, code: 'integration_error', message: 'YouTube answered 500' }; }, (s) => { s.refuse = { status: 504, code: 'media_timeout', message: 'took too long' }; }]) {
    const p = await page(t);
    await p.click(PRESS);
    change(p.server);
    await p.click(YES);
    assert.equal(p.text('#p-live-say'), 'No answer came back. The new cover may be on YouTube already: look at the post there before you try again.');
    Object.assign(p.server, { lost: false, refuse: null });
    await p.click(PRESS);
    assert.match(p.text('#p-live-say'), /less than a minute ago/);
    assert.equal(p.writes().length, 1);
  }
});

const RUNS = { renderId: 'r1', chosen: { run: 'run-2', id: 'k2', url: URL }, chosenBy: 'owner', runs: [{ run: 'run-2', candidates: [{ id: 'k1', url: '/files/renders/demo/covers/run-2/k1.jpg' }, { id: 'k2', url: URL }] }] };
const OTHER = { ...button({ run: 'run-2', id: 'k1' }), classList: { contains: (name) => name === 'cv' } }; // the picture beside the chosen one

test('everything is posted: he can still choose another cover, without a question about a waiting post, and is led back to the button', async (t) => {
  const p = await page(t, [YT, FB, IG], { answers: { '/api/posts': [YT, FB, IG].map((x) => listed(x)), '/api/renders/r1/covers': RUNS } });
  assert.equal(p.at('#p-cover-box').hidden, false);
  assert.equal(p.at('#p-edit').hidden, true, 'the caption of a live post cannot be changed here');
  await p.click({ live: 'open', post: 'p2' });
  await p.click({ live: 'pick' });
  assert.doesNotMatch(p.html('#p-live'), /live-ask/, 'the picture in it is about to change');
  await p.press(OTHER);
  assert.doesNotMatch(p.html('#p-cover'), /needs a new OK/);
  assert.deepEqual(p.writes(), [{ method: 'PUT', path: '/api/renders/r1/cover', body: { run: 'run-2', id: 'k1' } }], 'choosing sends nothing to a platform');
  assert.equal(p.text('#p-live-say'), T.chosen);
  assert.equal(p.focused.at(-1), '#p-live [data-live="open"][data-post="p2"]', 'back at the post he came from');
});

test('while a post of the video still waits, a new cover keeps its question', async (t) => {
  const waiting = { id: 'p9', platform: 'instagram', state: 'scheduled', approval_id: 'a1', version_id: 'v2', scheduled_at: '2036-12-22T10:00:00Z' };
  const p = await page(t, [YT, waiting], { answers: { '/api/renders/r1/covers': RUNS } });
  await p.press(OTHER);
  assert.match(p.html('#p-cover'), /needs a new OK/);
  assert.deepEqual(p.writes(), []);
});

test('only Instagram is live: the sentence, no button, and the cover choice stays away', async (t) => {
  const p = await page(t, [IG, live('p4', 'youtube', { mode: 'manual' }), live('p5', 'facebook', { mode: 'manual' })]);
  assert.match(p.html('#p-states'), /only in its own app/, 'the sentence stands in the Instagram row');
  assert.equal(p.html('#p-live'), '', 'no strip of its own');
  assert.equal(p.at('#p-cover-box').hidden, true);
});

test('the video was made again since it was posted: the covers on this page are not the ones that go, so none is offered to choose', async (t) => {
  const video = { ...videoWith({ posts: [YT, FB, IG] }), render: { id: 'r2', status: 'succeeded' } };
  const p = await page(t, [YT, FB, IG], { video });
  assert.equal(p.at('#p-cover-box').hidden, true);
  await p.click(PRESS);
  assert.match(p.html('#p-live'), /live-ask/, 'the cover chosen for the posted video can still go');
  assert.doesNotMatch(p.html('#p-live'), /data-live="pick"/);
  const none = await page(t, [YT, FB, IG], { video, answers: { '/api/posts': [listed(YT, { canApplyCover: false, chosenCover: null })] } });
  await none.click(PRESS);
  assert.equal(none.text('#p-live-say'), 'No cover is chosen for the video that was posted, and it was made again since. Change its cover on YouTube itself.');
});

test('YouTube has the older video and Facebook the one of this page: a new cover leads back to the Facebook button', async (t) => {
  const posts = [YT, live('p2', 'facebook', { approval_id: 'a2' }), live('p3', 'instagram', { approval_id: 'a2' })];
  const base = videoWith({ posts });
  const video = { ...base, render: { id: 'r2', status: 'succeeded' }, approvals: [...base.approvals, { ...base.approvals[0], id: 'a2', render_id: 'r2' }] };
  const p = await page(t, posts, { video, answers: { '/api/posts': posts.map((x) => listed(x)), '/api/renders/r2/covers': { ...RUNS, renderId: 'r2' } } });
  assert.equal(p.at('#p-cover-box').hidden, false);
  await p.press(OTHER);
  assert.equal(p.writes()[0].path, '/api/renders/r2/cover');
  assert.equal(p.focused.at(-1), '#p-live [data-live="open"][data-post="p2"]');
});

// ---------- the wire alone ----------

test('an answer that comes after he pressed something else, or left, opens nothing', async () => {
  const places = { '#p-live': { innerHTML: '', querySelector: () => null }, '#p-live-say': { textContent: '', className: '' } };
  let send;
  let on = true;
  const wire = createLiveCoverWire({
    api: () => new Promise((resolve) => { send = resolve; }), $: (sel) => places[sel], here: () => on, load: async () => {},
    state: () => ({ raw: { detail: { posts: [YT] } }, data: { states: [{ postId: 'p1' }] } }),
  });
  const press = () => wire.onClick({ dataset: PRESS });
  const settled = () => new Promise((resolve) => { setImmediate(resolve); });
  press();
  assert.equal(places['#p-live-say'].textContent, T.reading);
  wire.leave();
  send([listed(YT)]);
  await settled();
  assert.doesNotMatch(places['#p-live'].innerHTML, /live-ask/);
  press();
  on = false;
  send([listed(YT)]);
  await settled();
  assert.doesNotMatch(places['#p-live'].innerHTML, /live-ask/);
});

test('the page reads the posts by itself: an open question stays; it closes with a sentence only when its post is gone', async () => {
  const places = { '#p-live': { innerHTML: '', querySelector: () => null }, '#p-live-say': { textContent: '', className: '', focus() {} } };
  let live = [YT];
  const wire = createLiveCoverWire({
    api: async () => [listed(YT)], $: (sel) => places[sel], here: () => true, load: async () => {},
    state: () => ({ raw: { detail: { posts: live } }, data: { states: live.map((p) => ({ postId: p.id })) } }),
  });
  await wire.onClick({ dataset: PRESS });
  assert.match(places['#p-live'].innerHTML, /live-ask/);
  wire.afterLook();
  assert.match(places['#p-live'].innerHTML, /live-ask/);
  live = [];
  wire.afterLook();
  assert.doesNotMatch(places['#p-live'].innerHTML, /live-ask/);
  assert.match(places['#p-live-say'].textContent, /This post changed while the question was open/);
});

test('markup: the question can be read by name, and its texts are escaped', () => {
  const m = String(liveCoverView({ posts: [{ id: 'p"1', platform: 'youtube', name: 'YouTube' }], asking: { id: 'p"1', platform: 'youtube', name: 'YouTube', choice: 'a/b', url: '/files/a.jpg', same: true } }));
  assert.match(m, /data-post="p&quot;1"/);
  assert.match(m, /<section class="confirm live-ask" role="group" aria-labelledby="live-ask-h">/);
  assert.match(m, /It may be the cover that is there now/);
  assert.equal(String(liveCoverView({ posts: [] })), '');
});
