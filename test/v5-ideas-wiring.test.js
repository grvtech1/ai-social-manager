// App v5 Ideas: Later, Not for me and Undo with a fake clock, two tabs, pressing twice, and how the screen is reached (route, title, top bar, Home
// and Videos).
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createShelf } from '../public/v5/features/ideas/shelf.js';
import { createMake, makeSentence } from '../public/v5/features/ideas/make.js';
import { LATER_KEY } from '../public/v2/features/ideas/ideas.later.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { resolveRoute } from '../public/v5/core/router.js';
import { pageTitle } from '../public/v5/core/page-title.js';
import { currentPage, topBarView } from '../public/v5/ui/top-bar.js';
import { storiesLink } from '../public/v5/features/ideas/ways-in.js';
import { promptView } from '../public/v5/features/home/home.view.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';

/** A clock that only moves when the test says so. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const waiting = new Map();
  return {
    setTimeout(fn, ms) { const id = next++; waiting.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { waiting.delete(id); },
    async tick(ms) {
      now += ms;
      for (const [id, t] of [...waiting]) if (t.at <= now) { waiting.delete(id); t.fn(); }
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    },
  };
}
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
function fakeApi(answer = () => ({})) {
  const calls = [];
  const api = async (method, path, body) => { calls.push([method, path, body]); return answer(method, path, body); };
  api.calls = calls;
  return api;
}
const story = (id) => ({ id, title: `Title ${id}` });
const shelfFor = (over = {}) => {
  const clock = fakeClock();
  const api = over.api ?? fakeApi();
  const storage = over.storage ?? memory();
  const failed = [];
  const shelf = createShelf({ api, storage, timers: clock, onFail: (err, item) => failed.push([err.message, item.title]) });
  return { clock, api, storage, shelf, failed };
};

test('Later keeps the id in the browser, sends nothing, and Undo takes it back', async () => {
  const { shelf, api, storage } = shelfFor();
  shelf.later(story('a'));
  assert.deepEqual(shelf.state().laterIds, ['a']);
  assert.deepEqual(JSON.parse(storage.getItem(LATER_KEY)), ['a']);
  assert.deepEqual(shelf.state().last, { kind: 'later', id: 'a', title: 'Title a' });
  assert.equal(shelf.undo().kind, 'later');
  assert.deepEqual(shelf.state().laterIds, []);
  assert.equal(shelf.state().last, null);
  assert.equal(api.calls.length, 0);
});

test('Not for me leaves the board at once and is sent only when the 10 seconds are over', async () => {
  const { shelf, api, clock } = shelfFor();
  shelf.drop(story('a'), 'Just PR');
  assert.ok(shelf.state().hidden.has('a'));
  await clock.tick(9_999);
  assert.equal(api.calls.length, 0, 'still his to take back');
  await clock.tick(1);
  assert.deepEqual(api.calls, [['POST', '/api/topics/a/dismiss', { reason: 'Just PR' }]]);
  assert.equal(shelf.state().last, null, 'Undo is gone with the time');
  assert.equal(shelf.undo(), null, 'a late press does nothing');
  assert.ok(shelf.state().hidden.has('a'));
});

test('Undo inside the time sends nothing and the story is back', async () => {
  const { shelf, api, clock } = shelfFor();
  shelf.drop(story('a'), 'Off-topic');
  await clock.tick(5_000);
  assert.equal(shelf.undo().id, 'a');
  assert.equal(shelf.state().hidden.has('a'), false);
  await clock.tick(20_000);
  assert.equal(api.calls.length, 0);
});

test('a second removal sends the first one, and leaving the screen sends what is waiting', async () => {
  const { shelf, api, clock } = shelfFor();
  shelf.drop(story('a'), 'Old news');
  shelf.drop(story('b'), null);
  await clock.tick(0);
  assert.equal(api.calls.length, 1);
  shelf.flush();
  await clock.tick(0);
  assert.deepEqual(api.calls.map((c) => c[1]), ['/api/topics/a/dismiss', '/api/topics/b/dismiss']);
});

test('a removal the server refuses puts the story back and says why', async () => {
  const { shelf, clock, failed } = shelfFor({ api: fakeApi(() => { throw new Error('No such topic'); }) });
  shelf.drop(story('a'), null);
  await clock.tick(10_000);
  assert.equal(shelf.state().hidden.has('a'), false);
  assert.deepEqual(failed, [['No such topic', 'Title a']]);
});

test('another tab keeps a story for later: this one reads it again', () => {
  const storage = memory();
  const one = shelfFor({ storage }).shelf;
  const two = shelfFor({ storage }).shelf;
  one.later(story('a'));
  assert.deepEqual(two.state().laterIds, []);
  two.reread();
  assert.deepEqual(two.state().laterIds, ['a']);
  two.later(story('b'));
  one.reread();
  assert.deepEqual(one.state().laterIds, ['a', 'b'], 'neither tab loses the other\'s');
  one.putBack('a');
  assert.deepEqual(one.state().laterIds, ['b']);
});

test('removing a story kept for later takes it off the later list', () => {
  const { shelf } = shelfFor();
  shelf.later(story('a'));
  shelf.drop(story('a'), null);
  assert.deepEqual(shelf.state().laterIds, []);
  shelf.undo();
  assert.deepEqual(shelf.state().laterIds, ['a'], 'back where it was');
});

test('Make: busy while it runs, opens the video, and a video made in another tab is opened, not made again', async () => {
  const seen = [];
  const opened = [];
  let answer = { item: { id: 'v1' }, existing: false };
  const api = fakeApi(() => answer);
  const make = createMake({ api, open: (href) => opened.push(href), onChange: (s) => seen.push(s.making) });
  const run = make.press('t1');
  assert.equal(make.state().making, 't1');
  assert.equal(await make.press('t2'), false, 'one video at a time');
  await run;
  assert.deepEqual(opened, ['#/script/v1']);
  assert.equal(api.calls.length, 1);
  answer = { item: { id: 'v1' }, existing: true };
  await make.press('t1');
  assert.deepEqual(opened, ['#/script/v1', '#/script/v1']);
  assert.deepEqual(seen.filter(Boolean), ['t1', 't1']);
});

test('Make: a lost answer and a refusal are said on the story, and the next press may try again', async () => {
  assert.match(makeSentence(Object.assign(new Error('x'), { status: 0, code: 'offline' })), /will not make a second video/);
  assert.equal(makeSentence(Object.assign(new Error('This news topic has expired'), { status: 422, code: 'invalid' })), 'The video did not start: This news topic has expired');
  const api = fakeApi(() => { throw Object.assign(new Error('Topic not found'), { status: 404, code: 'not_found' }); });
  const make = createMake({ api, open: () => assert.fail('nothing to open'), onChange: () => {} });
  await make.press('t1');
  assert.equal(make.state().making, null);
  assert.match(make.state().errors.t1, /Topic not found/);
});

test('the Ideas screen is a route with its own title, and Home stays the marked place (the bar keeps four)', () => {
  assert.equal(typeof ROUTES.ideas, 'function');
  assert.equal(pageTitle('ideas'), 'Ideas · AI PopUp');
  assert.deepEqual({ ...resolveRoute('#/ideas?view=later&id=t1', Object.keys(ROUTES)) }, { name: 'ideas', rest: [], params: { view: 'later', id: 't1' } });
  assert.equal(currentPage('ideas'), 'home');
  assert.doesNotMatch(String(topBarView()), /#\/ideas/);
});

test("Home's way in says how many strong stories wait, and works without the number", () => {
  assert.match(String(storiesLink(null)), /<a class="link[^"]*" href="#\/ideas"[^>]*>See today&#39;s stories<\/a>/);
  assert.match(String(storiesLink(0)), />See today&#39;s stories</);
  assert.match(String(storiesLink(1)), /1 strong one/);
  assert.match(String(storiesLink(7)), /7 strong/);
});

test('Home has the link under the topic box, and Videos has one in its list and in its empty state', () => {
  assert.match(String(promptView()), /<\/form><p class="muted choose-make">[^<]*<\/p><p class="id-ways"><a class="link id-way" href="#\/ideas"/); // under the box: where the way of making is chosen, then the stories
  const empty = String(pageView({ total: 0, searching: false }));
  assert.match(empty, /href="#\/ideas"[^>]*>Find a story/);
  const route = fs.readFileSync(new URL('../public/v5/features/videos/videos.route.js', import.meta.url), 'utf8');
  // Polish round (27 Dec): the link above the list is gone; Ideas is a label under Home. The empty list keeps its way there.
  assert.doesNotMatch(route, /findStoryLink/);
});
