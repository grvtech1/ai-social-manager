// UI3 step 9: how Picture posts is reached. Its own route, under Videos in the top bar (still four places), a way in from My videos and a count on Home,
// its stylesheet linked once with its own class prefix, its words in its own strings file, and nothing sent just by opening it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES } from '../public/v5/core/routes.js';
import { pageTitle } from '../public/v5/core/page-title.js';
import { currentPage, topBarView } from '../public/v5/ui/top-bar.js';
import { resolveRoute } from '../public/v5/core/router.js';
import { PIC } from '../public/v5/strings/en.pictures.js';
import { waitingView } from '../public/v5/features/pictures/pictures.link.view.js';
import { labelsFor, labelsView } from '../public/v5/ui/sub-labels.js';
import { picturesApi, loadList, loadPost } from '../public/v5/features/pictures/pictures.api.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Picture posts is a route of its own: the list and one post share one module', () => {
  assert.equal(typeof ROUTES.pictures, 'function');
  assert.deepEqual({ ...resolveRoute('#/pictures', Object.keys(ROUTES)) }, { name: 'pictures', rest: [], params: {} });
  assert.deepEqual({ ...resolveRoute('#/pictures/ip_abc123', Object.keys(ROUTES)) }, { name: 'pictures', rest: ['ip_abc123'], params: {} });
  assert.equal(pageTitle('pictures'), 'Picture posts · AI PopUp');
});

test('the top bar keeps four places: Picture posts belongs under Videos and has no link of its own', () => {
  assert.equal(currentPage('pictures'), 'videos');
  assert.equal((String(topBarView()).match(/class="(home|videos|results|settings|calendar|pictures)-link"/g) ?? []).length, 4);
  assert.doesNotMatch(String(topBarView()), /#\/pictures/);
});

// Polish round (27 Dec): the link at the top right of My videos is now a small paper label under the bar, on Videos and Picture posts.
test('Videos carries a Picture posts label, with the count that waits when there is one', () => {
  const row = labelsFor('#/videos');
  assert.deepEqual(row.names, ['recording', 'pictures']); // since 28 Dec beside Edit your recording
  assert.match(String(labelsView(row)), /<a href="#\/pictures">Picture posts<b data-waiting="pictures" hidden><\/b><\/a>/);
  assert.match(String(labelsView(row, { pictures: 3 })), />Picture posts<b data-waiting="pictures">3<\/b></);
  assert.doesNotMatch(read('public/v5/features/videos/videos.route.js'), /pics-link|#\/pictures/);
});

test('Home says how many picture posts wait for him, and says nothing when none do', () => {
  assert.equal(String(waitingView(0)), '');
  assert.match(String(waitingView(1)), /1 picture post waits for you\./);
  assert.match(String(waitingView(4)), /4 picture posts wait for you\./);
  assert.match(String(waitingView(2)), /href="#\/pictures"[^>]*>Open picture posts</);
  const route = read('public/v5/features/home/home.route.js');
  assert.match(route, /id="pics-slot"/);
  assert.match(route, /mountWaiting\(/);
});

test('the stylesheet is linked once, every class in it starts with pic-, and the page uses no inline style', () => {
  assert.equal((read('public/v5/index.html').match(/\/v5\/css\/picture\.css/g) ?? []).length, 1);
  const css = read('public/v5/css/picture.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const bare = [...css.matchAll(/([^{}@]+)\{/g)].flatMap(([, list]) => list.split(',').map((s) => s.trim())).flatMap((sel) => sel.match(/\.[a-zA-Z][\w-]*/g) ?? []);
  assert.ok(bare.length > 30);
  assert.deepEqual([...new Set(bare.filter((c) => !c.startsWith('.pic-') && !['.btn', '.chip', '.back', '.sec', '.sr', '.muted', '.board-state', '.confirm', '.ptop', '.vt', '.link', '.pl', '.tg', '.lg', '.bad', '.on', '.d', '.rt', '.plats', '.btn.k', '.acts', '.k', '.y', '.is-dimmed', '.is-empty', '.sm', '.ok', '.warn', '.run'].includes(c)))], []);
  for (const file of fs.readdirSync(new URL('../public/v5/features/pictures/', import.meta.url))) {
    assert.doesNotMatch(read(`public/v5/features/pictures/${file}`), /style="|\.style\.cssText|setAttribute\('style'/, file);
  }
});

test('every word on the screens comes from en.pictures.js: simple English with no Hinglish', () => {
  const words = JSON.stringify(PIC);
  for (const bad of ['karo', 'nahi', 'kaam', 'hai ', 'wala']) assert.doesNotMatch(words, new RegExp(bad, 'i'), bad);
  assert.equal(PIC.title, 'Picture posts');
});

test('the calls: reading sends nothing but GETs; a write exists only as a named call and goes to the existing routes', async () => {
  const seen = [];
  const api = async (method, path, body) => { seen.push([method, path, body]); return method === 'GET' ? [] : {}; };
  await loadList(api);
  await loadPost(api, 'ip_a1');
  assert.deepEqual(seen, [['GET', '/api/image-posts', undefined], ['GET', '/api/image-posts/ip_a1', undefined]]);
  seen.length = 0;
  const calls = picturesApi(api, 'ip_a1');
  assert.deepEqual(Object.keys(calls).sort(), ['approve', 'approveSmall', 'markPosted', 'postBoth', 'postFacebook', 'postInstagram', 'reject', 'sendFacebookAgain']);
  assert.equal(seen.length, 0, 'making the calls object sends nothing');
  await calls.approve();
  await calls.approveSmall();
  await calls.reject('Too wordy');
  await calls.postBoth();
  await calls.postInstagram();
  await calls.postFacebook();
  await calls.sendFacebookAgain('2026-12-25T10:00:00Z');
  await calls.markPosted('youtube', 'https://example.com/p');
  await calls.markPosted('instagram', '');
  assert.deepEqual(seen, [
    ['POST', '/api/image-posts/ip_a1/approve', {}],
    ['POST', '/api/image-posts/ip_a1/approve', { smallText: true }],
    ['POST', '/api/image-posts/ip_a1/reject', { reason: 'Too wordy' }],
    ['POST', '/api/image-posts/ip_a1/publish-all', {}],
    ['POST', '/api/image-posts/ip_a1/publish', {}],
    ['POST', '/api/image-posts/ip_a1/publish-facebook', {}],
    ['POST', '/api/image-posts/ip_a1/send-facebook-again', { confirm: true, sentAt: '2026-12-25T10:00:00Z' }],
    ['POST', '/api/image-posts/ip_a1/posted', { platform: 'youtube', url: 'https://example.com/p' }],
    ['POST', '/api/image-posts/ip_a1/posted', { platform: 'instagram' }],
  ]);
});

test('the ids a page will ask the server about are checked first', async () => {
  const { isPostId } = await import('../public/v5/features/pictures/pictures.api.js');
  for (const ok of ['ip_a1', 'ip_0k3x9']) assert.equal(isPostId(ok), true, ok);
  for (const bad of ['', 'ip_', 'IP_A', '../x', 'ip_a/b', 'ip_a?x=1', 'cnt_1', undefined]) assert.equal(isPostId(bad), false, String(bad));
});

test('the count is read once with a GET, is 0 when the read fails, and never draws into a page that was left', async () => {
  const { readWaiting, mountWaiting } = await import('../public/v5/features/pictures/pictures.waiting.js');
  const rows = [{ id: 'ip_a', state: 'review' }, { id: 'ip_b', state: 'approved' }, { id: 'ip_c', state: 'published' }];
  const seen = [];
  assert.equal(await readWaiting(async (m, p) => { seen.push([m, p]); return rows; }), 2);
  assert.deepEqual(seen, [['GET', '/api/image-posts']]);
  assert.equal(await readWaiting(async () => { throw new Error('offline'); }), 0);
  const slot = { innerHTML: '' };
  const stop = mountWaiting({ slot, api: async () => rows });
  await new Promise((r) => setTimeout(r, 5));
  assert.match(slot.innerHTML, /2 picture posts wait for you\./);
  const gone = { innerHTML: '' };
  mountWaiting({ slot: gone, api: async () => rows })();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(gone.innerHTML, '');
  stop();
});

test('Approve, Post and Send Facebook again carry the version on his screen; Reject and Mark do not need it; with none known the body is as before', async () => {
  const seen = [];
  const api = async (method, path, body) => { seen.push([path.split('/').at(-1), body]); return {}; };
  const calls = picturesApi(api, 'ip_a1', () => 'hash-he-sees');
  await calls.approve();
  await calls.postBoth();
  await calls.postInstagram();
  await calls.postFacebook();
  await calls.sendFacebookAgain('t');
  await calls.reject('x');
  await calls.markPosted('youtube');
  assert.deepEqual(seen, [
    ['approve', { expectedHash: 'hash-he-sees' }], ['publish-all', { expectedHash: 'hash-he-sees' }], ['publish', { expectedHash: 'hash-he-sees' }],
    ['publish-facebook', { expectedHash: 'hash-he-sees' }], ['send-facebook-again', { confirm: true, sentAt: 't', expectedHash: 'hash-he-sees' }],
    ['reject', { reason: 'x' }], ['posted', { platform: 'youtube' }],
  ]);
  seen.length = 0;
  await picturesApi(api, 'ip_a1', () => undefined).approve();
  assert.deepEqual(seen, [['approve', {}]]);
});

test('the save of the text is one PUT of the whole document, with the version he saw and the approval flag only when he agreed; the answer says if it is being drawn', async () => {
  const { saveDocument } = await import('../public/v5/features/pictures/pictures.api.js');
  const seen = [];
  const reply = (job) => async (method, path, body) => { seen.push([method, path, body]); return { post: {}, specHash: 'h2', job }; };
  const doc = { slides: [{ type: 'cover', hook: 'Hi' }], caption: 'c', hashtags: ['#AI'] };
  assert.deepEqual(await saveDocument(reply({ id: 'job_1' }), 'ip_a1', { doc, expectedHash: 'h1', takeBackApproval: false }), { specHash: 'h2', drawing: true });
  assert.deepEqual(await saveDocument(reply(null), 'ip_a1', { doc, expectedHash: 'h1', takeBackApproval: true }), { specHash: 'h2', drawing: false });
  assert.deepEqual(seen, [
    ['PUT', '/api/image-posts/ip_a1/document', { expectedHash: 'h1', slides: doc.slides, caption: 'c', hashtags: ['#AI'] }],
    ['PUT', '/api/image-posts/ip_a1/document', { expectedHash: 'h1', slides: doc.slides, caption: 'c', hashtags: ['#AI'], takeBackApproval: true }],
  ]);
});
