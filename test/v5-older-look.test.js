// Row 1.2: from a screen that lacks something he opens the older look at the SAME video. The address the new look builds, what the
// server makes of it (only a name from its own list and an id of one shape), and the way back that the sentence at the link promises.
import test from 'node:test';
import assert from 'node:assert/strict';
import { olderHref } from '../public/v5/core/older-look.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { olderView } from '../public/v5/ui/older-link.js';
import { OLDER } from '../public/v5/strings/en.older.js';
import { commandItems, filterItems } from '../public/v2/ui/pp-command.js';
import { switchTarget } from '../src/web/ui-switch.js';

const query = (href) => new URL(href, 'http://app.invalid').searchParams;

test('every screen of one video gives a link to that video; the server then opens it in look 2', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    if (!route.video) continue;
    const href = olderHref(`#/${name}/cnt_Ab-1?tab=x`);
    assert.equal(href, '/?ui=2&to=video&id=cnt_Ab-1', name);
    assert.equal(switchTarget(2, query(href)), '/#/videos/cnt_Ab-1', name);
  }
});

test('picture posts open the older posts page; a screen with nothing of the same in the older look has no link', () => {
  assert.equal(olderHref('#/pictures/ip_1'), '/?ui=2&to=posts');
  assert.equal(switchTarget(2, query(olderHref('#/pictures'))), '/#/posts');
  for (const hash of ['', '#/home', '#/videos', '#/results', '#/settings/voice', '#/files', '#/riso', '#preflight', '#/nowhere/cnt_1', '#/constructor/x']) assert.equal(olderHref(hash), '', hash);
});

test('a video screen with no id, or an id that is not one, gets no link', () => {
  for (const hash of ['#/post', '#/post/', '#/edit/a.b', '#/edit/a%2Fb', '#/make/a b', `#/review/${'x'.repeat(65)}`]) assert.equal(olderHref(hash), '', hash);
});

test('the server puts nothing else of the request into the address it sends him to', () => {
  const to = (q, choice = 2) => switchTarget(choice, new URLSearchParams(q));
  assert.equal(to('to=settings'), '/#/settings');
  for (const q of ['', 'to=', 'to=today', 'to=constructor', 'to=__proto__', 'to=https://evil.invalid', 'to=video', 'to=video&id=', 'to=video&id=a/b',
    'to=video&id=a%3Fx', 'to=video&id=a%0Ab', 'to=video&id=abc%0A', 'to=video&id=..', `to=video&id=${'a'.repeat(65)}`]) assert.equal(to(q), '/', q);
  for (const choice of [1, 3, null]) assert.equal(to('to=video&id=abc', choice), '/', `look ${choice} has no such pages`);
});

test('the link is one quiet line; what the choice does is said in Settings only', () => {
  const video = String(olderView('/?ui=2&to=video&id=cnt_1'));
  assert.match(video, new RegExp(`href="/\\?ui=2&amp;to=video&amp;id=cnt_1">${OLDER.video}</a>`));
  assert.ok(!video.includes(OLDER.stays), 'polish round (27 Dec): the two sentences under every screen of a video are gone');
  assert.ok(String(olderView('/?ui=2&to=posts')).includes(OLDER.posts));
  assert.equal(olderView(''), '');
});

test('the way back the sentence promises exists: Search in the older look finds "New screens" at every width', () => {
  const found = filterItems(commandItems({}), 'new screens');
  assert.equal(found.length, 1);
  assert.equal(typeof found[0].run, 'function');
  const went = [];
  const before = globalThis.window;
  globalThis.window = { location: { assign: (to) => went.push(to) } };
  try { found[0].run(); } finally { globalThis.window = before; }
  assert.deepEqual(went, ['/?ui=3']);
});
