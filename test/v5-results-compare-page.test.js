// UI3 step 10: the page part of the comparison at the same age: loading, failing, late answers, keyboard focus, and Add the numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { loadComparisons, saveNumbers } from '../public/v5/features/results/compare.api.js';
import { createCompare } from '../public/v5/features/results/compare.page.js';

const S = STRINGS.results.same;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const row = (id, platform) => ({ id: platform + id, contentId: 'v' + id, title: 'Clip ' + id, platform,
  publishedAt: new Date(T0 - id * 86400000).toISOString(), sample: false });
const posts = [row(1, 'youtube'), row(2, 'youtube'), row(1, 'facebook'), row(2, 'facebook')];
const side = (id, extra = {}) => ({ id, title: 'Clip', platform: 'youtube', publishedAt: new Date(Date.now() - 10 * 86400000).toISOString(), trial: null,
  tracked: false, currentHours: null, availableHours: [24, 72, 168], ...extra });
const reading = (value, ageHours = 24) => ({ value, ageHours, source: 'api' });
const answer = (views = [300, 100]) => ({ a: side('youtube1'), b: side('youtube2'), checkIns: [
  { hours: 24, a: { views: reading(views[0]) }, b: { views: reading(views[1]) } }, { hours: 72, a: {}, b: {} }, { hours: 168, a: {}, b: {} }] });
const wait = () => new Promise(r => setTimeout(r, 0));
const later = () => { let done; const promise = new Promise(r => { done = r; }); return { promise, done }; };

/** A page with only what the comparison touches: places by id, a log of focus, and form boxes. */
function page({ api, live = () => true, list = posts, forms = () => [] } = {}) {
  const parts = new Map();
  const focusLog = [];
  const part = id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', focused: 0, focus() { this.focused += 1; focusLog.push(id); } }); return parts.get(id); };
  const view = { querySelector: sel => (sel.startsWith('#') ? part(sel) : { focus: () => focusLog.push(sel) }), querySelectorAll: sel => (sel === 'form[data-add]' ? forms() : []) };
  const put = (id, markup) => { if (markup === null) return false; part(id).innerHTML = markup; return true; };
  const draw = render => String(render());
  const cmp = createCompare({ view, posts: list, api, draw, put, live: () => live() });
  return { cmp, part, focusLog, body: () => part('#res-compare-body').innerHTML, shell: () => part('#res-compare').innerHTML };
}
const ok = data => async () => data;

test('loading first, then the table; the title takes the focus once', async () => {
  const gate = later();
  const p = page({ api: () => gate.promise });
  p.cmp.open(['v1', 'v2']);
  assert.ok(p.shell().includes('res-compare-title') && p.body().includes(S.loading));
  assert.equal(p.part('#res-compare-title').focused, 1);
  gate.done(answer());
  await wait();
  assert.ok(p.body().includes('<table') && p.body().includes('300'));
  assert.equal(p.part('#res-compare-title').focused, 1);
});

test('it asks for each platform once, with the post ids of the pair', async () => {
  const calls = [];
  const p = page({ api: async (method, path) => { calls.push([method, path]); return answer(); } });
  p.cmp.open(['v1', 'v2']);
  await wait();
  assert.deepEqual(calls, [['GET', '/api/analytics/compare?a=youtube1&b=youtube2']]);
});

test('a failed load says so with Try again, and Try again asks again', async () => {
  let fail = true;
  const p = page({ api: async () => { if (fail) throw new Error('down'); return answer(); } });
  p.cmp.open(['v1', 'v2']);
  await wait();
  assert.ok(p.body().includes(S.failed) && p.body().includes('data-compare-retry'));
  fail = false;
  assert.equal(p.cmp.click({ closest: s => (s === '[data-compare-retry]' ? {} : null) }), true);
  await wait();
  assert.ok(p.body().includes('<table'));
  assert.equal(p.part('#res-compare-title').focused, 2, 'the focus goes back to the title after Try again');
});

test('a late answer after leaving the page, or after picking another pair, never paints', async () => {
  const slow = later();
  let alive = true;
  const left = page({ api: () => slow.promise, live: () => alive });
  left.cmp.open(['v1', 'v2']);
  alive = false;
  slow.done(answer());
  await wait();
  assert.ok(left.body().includes(S.loading), 'nothing was drawn after leaving');
  const first = later();
  const second = later();
  const queue = [first, second];
  const p = page({ api: () => queue.shift().promise });
  p.cmp.open(['v1', 'v2']);
  p.cmp.close();
  p.cmp.open(['v1', 'v2']);
  first.done(answer([111, 1]));
  await wait();
  assert.ok(!p.body().includes('111'), 'the first answer is old');
  second.done(answer([222, 1]));
  await wait();
  assert.ok(p.body().includes('222'));
  const stale = later();
  const q = page({ api: () => stale.promise });
  q.cmp.open(['v1', 'v2']);
  q.cmp.close();
  stale.done(answer());
  await wait();
  assert.ok(!q.body().includes('<table'), 'a closed comparison stays closed');
});

test('different platforms and Facebook-only need no request and say why at once', async () => {
  let asked = 0;
  const p = page({ api: async () => { asked += 1; return answer(); } });
  p.cmp.open(['v1', 'v2']); // YouTube is shared, Facebook is not comparable
  await wait();
  assert.equal(asked, 1);
  assert.ok(p.body().includes(S.facebook));
  const facebookOnly = page({ api: async () => { asked += 1; }, list: [row(1, 'facebook'), row(2, 'facebook')] });
  facebookOnly.cmp.open(['v1', 'v2']);
  assert.equal(asked, 1, 'nothing was asked for Facebook');
  assert.ok(facebookOnly.body().includes(S.facebook) && facebookOnly.body().includes('Clip 1') && !facebookOnly.body().includes(S.loading));
});

test('the age buttons repaint the body and give the focus back to the button pressed', async () => {
  const p = page({ api: ok(answer()) });
  p.cmp.open(['v1', 'v2']);
  await wait();
  assert.equal(p.cmp.click({ closest: s => (s === '[data-hours]' ? { dataset: { hours: '72' } } : null) }), true);
  assert.ok(p.body().includes(S.noneAtAge.replace('{age}', S.ages[72])));
  assert.deepEqual(p.focusLog.at(-1), '[data-hours="72"]');
  assert.equal(p.cmp.click({ closest: () => null }), false, 'a click that is not for the comparison goes on');
});

// ---- Add the numbers ----
const past = { currentHours: 72, availableHours: [24, 72] };
const open = async (api) => { const p = page({ api }); p.cmp.open(['v1', 'v2']); await wait(); return p; };
const form = (values, side = 'a', post = 'youtube1') => ({ dataset: { add: side, post }, preventDefault() {},
  querySelectorAll: () => Object.entries(values).map(([name, value]) => ({ name, value })),
  querySelector: () => ({ disabled: false, textContent: '' }) });

function numbersApi({ save, after = answer() }) {
  const calls = [];
  const api = async (method, path, body) => { calls.push([method, path, body]); return method === 'POST' ? save(body) : calls.filter(c => c[0] === 'GET').length === 1 ? { ...answer(), a: side('youtube1', past) } : after; };
  return { api, calls };
}

test('a wrong number is not sent: the text stays, the fold stays open, and the box with the problem takes the focus', async () => {
  const { api, calls } = numbersApi({ save: () => ({ saved: 1 }) });
  const p = await open(api);
  p.cmp.submit(form({ shownInFeed: '12x', stayedPct: '', readingAgeHours: '26' }));
  assert.equal(calls.filter(c => c[0] === 'POST').length, 0);
  assert.ok(p.body().includes('value="12x"') && p.body().includes('aria-invalid="true"') && p.body().includes('res-add" open'));
  assert.deepEqual(p.focusLog.at(-1), 'form[data-post="youtube1"] [aria-invalid="true"]', 'the focus goes to the fold he used');
});

test('Save numbers sends exactly what the route reads, then draws the pair again from the server and says it was saved', async () => {
  const { api, calls } = numbersApi({ save: () => ({ saved: 1 }), after: { ...answer(), a: side('youtube1', past), checkIns: answer().checkIns.map(c => c.hours === 24 ? { ...c, a: { ...c.a, shownInFeed: reading(540, 26) } } : c) } });
  const p = await open(api);
  p.cmp.submit(form({ shownInFeed: '540', stayedPct: '', readingAgeHours: '26' }));
  await wait(); await wait();
  assert.deepEqual(calls.filter(c => c[0] === 'POST'), [['POST', '/api/analytics/compare/youtube1/numbers', { hours: 24, readingAgeHours: 26, values: { shownInFeed: 540 } }]]);
  assert.equal(calls.filter(c => c[0] === 'GET').length, 2, 'asked again after the save');
  assert.ok(p.body().includes('540') && p.body().includes(S.add.saved));
  assert.deepEqual(p.focusLog.at(-1), '#res-compare-notice');
});

test('the Save button of a fold sends through the click, so one listener serves the page', async () => {
  const { api, calls } = numbersApi({ save: () => ({ saved: 1 }) });
  const p = await open(api);
  const f = form({ shownInFeed: '5', readingAgeHours: '26' });
  const button = { closest: s => (s === 'form' ? f : null) };
  assert.equal(p.cmp.click({ closest: s => (s === 'form[data-add] [type="submit"]' ? button : null) }), true);
  assert.equal(calls.filter(c => c[0] === 'POST').length, 1);
});

test('a second press while the first is being sent sends nothing more', async () => {
  const gate = later();
  const { api, calls } = numbersApi({ save: () => gate.promise });
  const p = await open(api);
  const f = form({ shownInFeed: '5', readingAgeHours: '26' });
  p.cmp.submit(f);
  p.cmp.submit(f);
  p.cmp.submit(f);
  assert.equal(calls.filter(c => c[0] === 'POST').length, 1);
  gate.done({ saved: 1 });
  await wait(); await wait();
  p.cmp.submit(form({ shownInFeed: '6', readingAgeHours: '26' }));
  assert.equal(calls.filter(c => c[0] === 'POST').length, 2, 'once the answer is in, a new save is allowed');
});

test('a refused save keeps what was typed, shows the server sentence, and takes the focus to it', async () => {
  const { api } = numbersApi({ save: () => { throw Object.assign(new Error('The reading must be from 15.6 to 32.4 hours after posting.'), { status: 400 }); } });
  const p = await open(api);
  p.cmp.submit(form({ shownInFeed: '5', readingAgeHours: '26' }));
  await wait(); await wait();
  assert.ok(p.body().includes('The reading must be from 15.6 to 32.4 hours after posting.') && p.body().includes('value="5"'));
  assert.deepEqual(p.focusLog.at(-1), 'form[data-post="youtube1"] [role="alert"]');
});

test('a save lost on the way may have been saved: the transport sentence is shown, what was typed stays, and the pair is read once more', async () => {
  const sentence = 'Could not reach the app. The numbers may not have been saved.';
  const { api, calls } = numbersApi({ save: () => { throw Object.assign(new Error(sentence), { code: 'offline' }); } });
  const p = await open(api);
  p.cmp.submit(form({ shownInFeed: '5', readingAgeHours: '26' }));
  await wait(); await wait();
  assert.ok(p.body().includes(sentence) && !p.body().includes(S.add.saveFailed) && p.body().includes('value="5"'));
  assert.equal(calls.filter(c => c[0] === 'GET').length, 2, 'the comparison is loaded once more, to see whether it is there');
});

test('saved, but the refresh fails: it says so and offers Try again; a save answered after the pair changed paints nothing', async () => {
  let gets = 0;
  const api = async (method) => { if (method === 'POST') return { saved: 1 }; gets += 1; if (gets === 1) return { ...answer(), a: side('youtube1', past) }; throw new Error('down'); };
  const p = await open(api);
  p.cmp.submit(form({ shownInFeed: '5', readingAgeHours: '26' }));
  await wait(); await wait();
  assert.ok(p.body().includes(S.add.refreshFailed) && p.body().includes('data-compare-retry'));
  const gate = later();
  const second = await open(async (method) => (method === 'POST' ? gate.promise : { ...answer(), a: side('youtube1', past) }));
  second.cmp.submit(form({ shownInFeed: '5', readingAgeHours: '26' }));
  second.cmp.close();
  gate.done({ saved: 1 });
  await wait(); await wait();
  assert.ok(!second.body().includes(S.add.saved));
});

test('the api helpers: a bad shape is a failure, a server sentence for a refused save, the plain sentence for anything else', async () => {
  assert.equal((await loadComparisons(async () => ({}), { shared: [{ platform: 'youtube', a: 'x', b: 'y' }] })).failed, true);
  assert.equal((await loadComparisons(async () => { throw new Error('x'); }, { shared: [{ platform: 'youtube', a: 'x', b: 'y' }] })).failed, true);
  const good = await loadComparisons(async () => answer(), { shared: [{ platform: 'youtube', a: 'x y', b: 'z' }] });
  assert.deepEqual([good.failed, good.results.map(r => r.platform)], [false, ['youtube']]);
  assert.deepEqual(await saveNumbers(async () => ({ saved: 1 }), 'a/b', {}), { ok: true });
  const refused = await saveNumbers(async () => { throw Object.assign(new Error('Enter at least one number.'), { status: 400 }); }, 'p', {});
  assert.deepEqual(refused, { ok: false, message: 'Enter at least one number.' });
  assert.deepEqual(await saveNumbers(async () => { throw Object.assign(new Error('boom'), { status: 500 }); }, 'p', {}), { ok: false, message: S.add.saveFailed });
});

const openForm = (values, side, post) => ({ ...form(values, side, post), closest: sel => (sel === 'details' ? { open: true } : null) });

test('text typed in another fold is kept, and the fold stays open, when the other post is saved; the saved fold starts empty', async () => {
  const formA = openForm({ shownInFeed: '5', readingAgeHours: '26' }, 'a', 'youtube1');
  const formB = openForm({ shownInFeed: '7', readingAgeHours: '' }, 'b', 'youtube2');
  const { api } = numbersApi({ save: () => ({ saved: 1 }) });
  const p = page({ api, forms: () => [formA, formB] });
  p.cmp.open(['v1', 'v2']);
  await wait();
  p.cmp.submit(formA);
  await wait(); await wait();
  assert.ok(p.body().includes('value="7"') && p.body().includes('res-add" open'), 'what he typed for the other post is still there');
  assert.ok(!p.body().includes('value="5"'), 'what was saved is not put back');
});

test('the age buttons and Try again keep typed text too', async () => {
  const formB = openForm({ shownInFeed: '7' }, 'b', 'youtube2');
  const p = page({ api: ok(answer()), forms: () => [formB] });
  p.cmp.open(['v1', 'v2']);
  await wait();
  p.cmp.click({ closest: s => (s === '[data-hours]' ? { dataset: { hours: '24' } } : null) });
  assert.ok(p.body().includes('value="7"'));
});

test('a 404 on one platform does not hide the other; every platform failing is a failure', async () => {
  const shared = [{ platform: 'youtube', a: 'y1', b: 'y2' }, { platform: 'instagram', a: 'i1', b: 'i2' }];
  const half = await loadComparisons(async (m, path) => { if (path.includes('i1')) throw Object.assign(new Error('Published post not found'), { status: 404 }); return answer(); }, { shared });
  assert.deepEqual([half.failed, half.results.map(r => r.platform), half.missing], [false, ['youtube'], ['instagram']]);
  assert.equal((await loadComparisons(async () => { throw new Error('x'); }, { shared })).failed, true);
  const lengths = await loadComparisons(async () => answer(), { shared: [{ platform: 'youtube', a: 'y1', b: 'y2', lengths: [20, 30] }] });
  assert.deepEqual(lengths.results[0].lengths, [20, 30]);
});

test('a lost save is told with the transport sentence and flagged; a refused one with the server sentence', async () => {
  const lost = await saveNumbers(async () => { throw Object.assign(new Error('Could not reach the app. The numbers may not have been saved.'), { code: 'offline' }); }, 'p', {});
  assert.deepEqual(lost, { ok: false, uncertain: true, message: 'Could not reach the app. The numbers may not have been saved.' });
  const timeout = await saveNumbers(async () => { throw Object.assign(new Error('The app took too long.'), { code: 'timeout' }); }, 'p', {});
  assert.deepEqual([timeout.uncertain, timeout.message], [true, 'The app took too long.']);
});
