// UI3 step 5a (review F12): the list of all videos on Results, and comparing two of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allVideos, togglePick } from '../public/v5/features/results/all.model.js';
import { allView, pickBarView } from '../public/v5/features/results/all.view.js';
import { STRINGS, fmt } from '../public/v5/strings/en.js';

const T = STRINGS.results.all;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const post = (id, platform, views, extra = {}) => ({ id: platform + id, contentId: 'v' + id, title: 'Clip ' + id, platform,
  publishedAt: new Date(T0 - id * 86400000).toISOString(), raw: {}, calc: {}, sample: false, latest: views === null ? null : { value: views, at: '' }, ...extra });
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('one row per video, newest first, without samples, platforms side by side and never added up', () => {
  const rows = allVideos([post(2, 'youtube', 40), post(1, 'youtube', 7), post(1, 'instagram', 90), post(3, 'youtube', 5, { sample: true })]);
  assert.deepEqual(rows.map(r => r.contentId), ['v1', 'v2']);
  const out = text(allView(rows, { shown: 20, picked: [] }));
  assert.ok(out.includes('YouTube 7') && out.includes('Instagram 90') && !out.includes('97'));
});

test('a missing number says so and a real zero stays a number', () => {
  const out = text(allView(allVideos([post(1, 'youtube', null), post(1, 'instagram', 0)]), { shown: 20, picked: [] }));
  assert.ok(out.includes('YouTube ' + STRINGS.results.reasons.no_number));
  assert.ok(out.includes('Instagram 0'));
  assert.ok(!out.includes('Facebook'), 'a platform without a post is not shown');
});

test('20 rows first, then one button shows all of them', () => {
  const rows = allVideos(Array.from({ length: 27 }, (_, i) => post(i, 'youtube', i)));
  const first = String(allView(rows, { shown: 20, picked: [] }));
  assert.equal(first.match(/data-pick=/g).length, 20);
  assert.ok(first.includes(fmt(T.more, { n: 27 })) && first.includes('data-more'));
  const all = String(allView(rows, { shown: Infinity, picked: [] }));
  assert.equal(all.match(/data-pick=/g).length, 27);
  assert.ok(!all.includes('data-more'));
});

test('two picks at most; with two picked the other boxes are closed and the picked ones stay open', () => {
  assert.deepEqual(togglePick([], 'a'), ['a']);
  assert.deepEqual(togglePick(['a'], 'a'), []);
  assert.deepEqual(togglePick(['a', 'b'], 'c'), ['a', 'b']);
  const rows = allVideos([post(1, 'youtube', 1), post(2, 'youtube', 2), post(3, 'youtube', 3)]);
  const boxes = [...String(allView(rows, { shown: 20, picked: ['v1', 'v2'] })).matchAll(/<input[^>]*>/g)].map(m => m[0]);
  assert.deepEqual(boxes.map(b => [/ checked/.test(b), / disabled/.test(b)]), [[true, false], [true, false], [false, true]]);
});

test('the bar says what is missing and offers Compare only with two picks', () => {
  assert.equal(String(pickBarView([])), '');
  const one = String(pickBarView(['a']));
  assert.ok(one.includes(T.one) && !one.includes('data-compare') && one.includes('data-unpick'));
  assert.ok(String(pickBarView(['a', 'b'])).includes('data-compare'));
});

test('titles are escaped and Hinglish titles carry their language', () => {
  const posts = [post(1, 'youtube', 1, { title: 'Kya hai <img>' }), post(2, 'youtube', 1)];
  const out = String(allView(allVideos(posts), { shown: 20, picked: [] }));
  assert.ok(out.includes('&lt;img&gt;') && !out.includes('<img') && out.includes('lang="hi-Latn"'));
});

// The route imports the shared API client, which reads the CSRF tag when it loads.
globalThis.document ??= { querySelector: () => null };
const { mount } = await import('../public/v5/features/results/results.route.js');

test('on the page: two picks close the other boxes, Compare fills its place and takes the focus, Clear opens all again', async t => {
  const posts = Array.from({ length: 22 }, (_, i) => post(i + 1, 'youtube', i + 1, { raw: { views: i + 1 } }));
  const asked = [];
  const reading = value => ({ value, ageHours: 72, source: 'api' });
  const side = id => ({ id, title: 'Clip', platform: 'youtube', publishedAt: posts[0].publishedAt, trial: null, tracked: false, currentHours: null, availableHours: [24, 72, 168] });
  const compare = { a: side('youtube1'), b: side('youtube2'), checkIns: [24, 72, 168].map(hours => ({ hours, a: hours === 72 ? { views: reading(300) } : {}, b: hours === 72 ? { views: reading(100) } : {} })) };
  t.mock.method(globalThis, 'fetch', async url => {
    asked.push(String(url));
    const data = String(url).includes('/compare') ? compare : { posts, byTopic: [], byOpening: [] };
    return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
  });
  const parts = new Map();
  const part = id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', focused: 0, focus() { this.focused += 1; } }); return parts.get(id); };
  const boxes = Array.from({ length: 22 }, (_, i) => 'v' + (i + 1)).map(id => ({ dataset: { pick: id }, checked: false, disabled: false, focused: 0, focus() { if (!this.disabled) this.focused += 1; } }));
  const rows = boxes.map(() => ({ focused: 0, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { if (this.attrs.tabindex) this.focused += 1; } }));
  const listeners = {};
  const view = { innerHTML: '', busy: true, setAttribute() {}, removeAttribute() { view.busy = false; }, removeEventListener() {},
    addEventListener: (type, fn) => { listeners[type] = fn; }, querySelector: part, querySelectorAll: sel => sel === '[data-pick]' ? boxes : sel === '.res-video' ? rows : [] };
  const stop = mount(view);
  for (let i = 0; i < 200 && view.busy; i++) await new Promise(r => setTimeout(r, 5));
  const press = (sel, el = {}) => listeners.click({ target: { closest: s => s === sel ? el : null } });
  press('[data-pick]', boxes[0]);
  press('[data-pick]', boxes[1]);
  assert.deepEqual(boxes.slice(0, 3).map(b => [b.checked, b.disabled]), [[true, false], [true, false], [false, true]]);
  press('[data-more]'); // the first new box is closed while two are picked: its row takes the focus
  assert.deepEqual([boxes[20].focused, rows[20].focused], [0, 1]);
  press('[data-compare]');
  assert.ok(part('#res-compare').innerHTML.includes('res-compare-title'));
  assert.equal(part('#res-compare-title').focused, 1);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(asked.some(url => url.includes('/api/analytics/compare?a=youtube1&b=youtube2')));
  assert.ok(part('#res-compare-body').innerHTML.includes('<table') && part('#res-compare-body').innerHTML.includes('300'));
  assert.equal(part('#res-pick-bar').innerHTML, '', 'the bar of the two picks is hidden while their comparison is open');
  press('[data-compare-close]');
  assert.ok(part('#res-pick-bar').innerHTML.includes('data-compare') && boxes[0].checked && boxes[1].checked, 'Close brings the bar back and keeps the picks');
  press('[data-compare]');
  assert.equal(part('#res-pick-bar').innerHTML, '');
  press('[data-pick]', boxes[1]);
  assert.ok(part('#res-pick-bar').innerHTML.includes(T.one), 'picking another video brings it back');
  press('[data-unpick]');
  assert.ok(boxes.every(b => !b.checked && !b.disabled));
  press('[data-more]');
  assert.equal(boxes[20].focused, 1, 'an open box takes the focus itself');
  assert.equal(part('#res-compare').innerHTML + part('#res-pick-bar').innerHTML, '');
  assert.equal(part('#res-all-title').focused, 1);
  stop();
});

test('an answer that comes after the place for it is gone does not throw', async () => {
  const { createAllVideos } = await import('../public/v5/features/results/all.page.js');
  const posts = [post(1, 'youtube', 1), post(2, 'youtube', 2)];
  const side = id => ({ id, title: 'Clip', platform: 'youtube', publishedAt: posts[0].publishedAt, trial: null, tracked: false, currentHours: null, availableHours: [24] });
  const answer = { a: side('youtube1'), b: side('youtube2'), checkIns: [24, 72, 168].map(hours => ({ hours, a: {}, b: {} })) };
  let gone = false;
  const view = { querySelector: () => (gone ? null : { innerHTML: '', focus() {} }), querySelectorAll: () => [] };
  const click = createAllVideos({ view, posts, draw: render => String(render()), api: async () => answer, live: () => true });
  const press = (sel, el = {}) => click({ closest: s => (s === sel ? el : null) });
  press('[data-pick]', { dataset: { pick: 'v1' } });
  press('[data-pick]', { dataset: { pick: 'v2' } });
  press('[data-compare]');
  gone = true; // the page was drawn again before the answer came
  await new Promise(r => setTimeout(r, 20));
  assert.doesNotThrow(() => press('[data-compare-close]'));
});
