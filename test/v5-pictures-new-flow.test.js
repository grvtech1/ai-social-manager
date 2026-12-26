// A new picture post, the flow and its wires, with stubs only: opening, picking, typing and opening the looks send nothing; one press of "Make it" sends one
// request, also on a double press; a lost answer holds the page (never a second post); a story that is gone is taken off the list and nothing he typed is lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../public/v5/core/drafts.js';
import { createNewFlow } from '../public/v5/features/pictures/new.flow.js';
import { createKept } from '../public/v5/features/pictures/new.kept.js';
import { wireNew } from '../public/v5/features/pictures/new.wire.js';
import { newView } from '../public/v5/features/pictures/new.view.js';
import { createPost, loadOptions } from '../public/v5/features/pictures/pictures.api.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';

const story = (id, title, over = {}) => ({ topicId: id, title, trending: false, score: 0.5, publisher: 'Example Blog', publishedAt: '2026-12-26T06:00:00Z', ...over });
const OPTIONS = {
  news: [story('tp_one', 'Example AI reads long files', { trending: true }), ...['two', 'three', 'four', 'five', 'six'].map((n) => story(`tp_${n}`, `Story ${n}`))],
  themes: { daily: { next: 'trip ka plan', all: ['trip ka plan', 'budget banana'] }, work: { next: 'meeting notes ka summary', all: ['meeting notes ka summary', 'Excel formula'] } },
  daily: { ai: 'free' }, template: 'auto',
  templates: [{ id: 'newsroom', name: 'x', help: 'x', kinds: ['news'] }, { id: 'chat', name: 'x', help: 'x', kinds: ['daily', 'work'] }, { id: 'classic', name: 'x', help: 'x', kinds: ['news', 'daily', 'work'] }],
};
const refused = (status, message, code = 'conflict') => Object.assign(new Error(message), { status, code, hint: '' });

async function rig({ options = OPTIONS, create = async () => 'ip_new1', words, keep } = {}) {
  const log = { reads: 0, sent: [], went: [], parts: [] };
  let answer = options;
  const flow = createNewFlow({
    load: async () => { log.reads += 1; if (answer instanceof Error) throw answer; return answer; },
    create: async (body) => { log.sent.push(body); return create(body); },
    go: (id) => log.went.push(id), onChange: (part) => log.parts.push(part), words, keep,
  });
  await flow.open();
  return { flow, log, answer: (next) => { answer = next; } };
}
const page = (r) => String(newView(r.flow.state(), Date.parse('2026-12-26T09:00:00Z')));

test('opening reads once and sends nothing; picking, typing, a note and opening the looks send nothing either', async () => {
  const r = await rig();
  r.flow.pick('news:tp_two'); r.flow.own('packing list'); r.flow.ownKind('work'); r.flow.note('Short'); r.flow.looks(true); r.flow.look('chat');
  assert.deepEqual([r.log.reads, r.log.sent], [1, []]);
});

test('Make it sends one request with what he picked, then opens the new post; the button stays off until then', async () => {
  const r = await rig();
  r.flow.pick('news:tp_two');
  await r.flow.make();
  await r.flow.make();
  assert.deepEqual(r.log.sent, [{ kind: 'news', topicId: 'tp_two', template: 'auto' }]);
  assert.deepEqual(r.log.went, ['ip_new1']);
  assert.match(page(r), /data-new="make"[^>]*aria-busy="true"[^>]* disabled>Starting/);
});

test('a second press while the first is on its way sends nothing more; with nothing picked nothing is sent at all', async () => {
  let release;
  const r = await rig({ create: () => new Promise((res) => { release = res; }) });
  await r.flow.make();
  assert.equal(r.log.sent.length, 0);
  assert.match(page(r), new RegExp(MAKE.new.bar.pick.replace('.', '\\.')));
  r.flow.pick('daily:0');
  const first = r.flow.make();
  await r.flow.make();
  release('ip_a');
  await first;
  assert.equal(r.log.sent.length, 1);
});

test('typing his own words makes them the pick, and what he typed is what is sent', async () => {
  const r = await rig();
  r.flow.pick('daily:1');
  r.flow.own('packing list for a trip');
  assert.equal(r.flow.state().about, 'own');
  await r.flow.make();
  assert.deepEqual(r.log.sent, [{ kind: 'daily', theme: 'packing list for a trip', template: 'auto' }]);
});

for (const [name, create] of [
  ['no answer', async () => { throw Object.assign(new Error('offline'), { status: 0, code: 'offline' }); }],
  ['an answer without a post', async () => null],
]) {
  test(`${name}: the page says the app may be making it already, shows the way to the list and sends nothing more`, async () => {
    const r = await rig({ create });
    r.flow.pick('work:0');
    await r.flow.make();
    await r.flow.make();
    assert.equal(r.log.sent.length, 1, 'sent once, never again by itself or by a press');
    assert.deepEqual(r.log.went, []);
    assert.match(page(r), /role="alert"[^>]*>No clear reply\.[^<]*<a class="link" href="#\/pictures">/);
  });
}

test('what he typed is there when he comes back, as his pick, until a post is made from it', async () => {
  const kept = [];
  const words = { own: 'packing list', ownKind: 'work', note: 'Short' };
  const keep = (...a) => kept.push(a);
  const r = await rig({ words, keep });
  const { about, own, ownKind, note } = r.flow.state();
  assert.deepEqual([about, own, ownKind, note], ['own', 'packing list', 'work', 'Short']);
  assert.match(page(r), /value="own" checked/);
  r.flow.own('packing list two'); r.flow.ownKind('daily'); r.flow.note('Shorter');
  assert.deepEqual(kept.splice(0), [['own', 'packing list two'], ['ownKind', 'daily'], ['note', 'Shorter']]);
  await r.flow.make();
  assert.deepEqual(kept.splice(0), [['note', ''], ['own', ''], ['ownKind', '']]);

  const story = await rig({ words, keep });
  story.flow.pick('news:tp_two');
  await story.flow.make();
  assert.deepEqual(kept.splice(0), [['note', '']], 'his own words were not used: they stay');

  const no = await rig({ words, keep, create: async () => { throw refused(400, 'No key'); } });
  await no.flow.make();
  assert.deepEqual(kept, []);
  assert.equal((await rig({ words: { own: '', ownKind: 'daily', note: '' } })).flow.state().about, null, 'nothing typed: nothing is picked for him');
});

test('the words are kept in this browser only, under one name, and an empty box keeps nothing', () => {
  const map = new Map();
  const storage = { get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
  const kept = createKept(createDrafts({ storage }));
  assert.deepEqual(kept.words(), { own: '', ownKind: 'daily', note: '' });
  kept.keep('own', 'packing <list>'); kept.keep('ownKind', 'work'); kept.keep('note', 'Short');
  assert.deepEqual(createKept(createDrafts({ storage })).words(), { own: 'packing <list>', ownKind: 'work', note: 'Short' });
  kept.keep('own', ''); kept.keep('ownKind', ''); kept.keep('note', '');
  assert.equal(map.size, 0);
  assert.deepEqual(createKept(createDrafts({ storage: null })).words(), { own: '', ownKind: 'daily', note: '' }, 'no storage: the page works without it');
});

test('the story is gone: the list is read again without it, the pick is empty, and his typed words are still there', async () => {
  const r = await rig({ create: async () => { throw refused(409, 'This news topic cannot be used for an image post'); } });
  r.flow.own('my words'); r.flow.note('for students');
  r.flow.pick('news:tp_one');
  r.answer({ ...OPTIONS, news: OPTIONS.news.slice(1) });
  await r.flow.make();
  const html = page(r);
  assert.equal(r.log.reads, 2);
  assert.match(html, /This story cannot be used any more/);
  assert.doesNotMatch(html, /Example AI reads long files/);
  assert.match(html, /id="pn-own"[^>]*value="my words"/);
  assert.match(html, />for students<\/textarea>/);
  r.flow.pick('news:tp_two');
  assert.equal(r.flow.state().error, '', 'a new pick clears the problem');
});

test('another refusal is said in the server\u2019s words and he can press again', async () => {
  const r = await rig({ create: async () => { throw refused(409, 'Drafts are paused'); } });
  r.flow.pick('daily:0');
  await r.flow.make();
  assert.match(page(r), /Not made: Drafts are paused/);
  await r.flow.make();
  assert.equal(r.log.sent.length, 2);
});

test('the choices could not be read: the reason and Try again, which reads them', async () => {
  const r = await rig({ options: refused(500, 'The app is starting') });
  assert.match(page(r), /The app is starting/);
  assert.match(page(r), /data-new="retry"/);
  r.answer(OPTIONS);
  await r.flow.open();
  assert.match(page(r), /name="pic-about"/);
});

test('the page: one choice for everything, the best story first and large, the rest folded, the trending ones stamped, ages in words', async () => {
  const r = await rig();
  const html = page(r);
  const values = [...html.matchAll(/name="pic-about" value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(values.slice(0, 6), OPTIONS.news.map((s) => `news:${s.topicId}`));
  assert.equal(new Set(values).size, values.length);
  assert.ok(values.includes('own') && values.includes('work:1'));
  assert.equal((html.match(/pic-story-lead/g) ?? []).length, 1);
  assert.match(html, /Show 2 more stories/);
  assert.equal((html.match(/>Trending</g) ?? []).length, 1);
  assert.match(html, /3 hours ago/);
  assert.match(html, /1 more idea</);
  assert.equal((html.match(/class="btn y/g) ?? []).length, 1, 'one main button');
  assert.doesNotMatch(html, /\/preview"/, 'no cover is asked for before he opens the looks');
});

test('the looks show as covers when he opens them, only the ones that suit; a look that stops suiting is named', async () => {
  const r = await rig();
  r.flow.pick('news:tp_one'); r.flow.looks(true); r.flow.look('newsroom');
  let html = page(r);
  assert.deepEqual([...html.matchAll(/name="pic-look" value="([^"]+)"/g)].map((m) => m[1]), ['auto', 'newsroom', 'classic']);
  assert.match(html, /src="\/api\/image-posts\/templates\/newsroom\/preview"/);
  r.flow.pick('work:0');
  html = page(r);
  assert.deepEqual([...html.matchAll(/name="pic-look" value="([^"]+)"/g)].map((m) => m[1]), ['auto', 'chat', 'classic']);
  assert.match(html, /Newsroom does not suit this kind of post/);
  assert.equal(r.log.parts.at(-1), 'looks', 'another kind of post: the looks are drawn again');
  r.flow.pick('work:1');
  assert.equal(r.log.parts.at(-1), 'bar', 'the same kind: only the bar');
});

test('no story, and everything he types or a source writes is escaped', async () => {
  const r = await rig({ options: { ...OPTIONS, news: [] } });
  assert.match(page(r), /No fresh story/);
  const evil = await rig({ options: { ...OPTIONS, news: [story('tp_x', '<img src=x onerror=alert(1)>', { publisher: '"><script>' })] } });
  evil.flow.pick('news:tp_x');
  assert.doesNotMatch(page(evil), /<img src=x|<script>/);
  evil.flow.own('"><b>');
  assert.doesNotMatch(page(evil), /<b>"|"><b>/);
});

// ---- the wires, on a hand-made page ----
function fakeView() {
  const on = [];
  return { addEventListener: (type, fn) => on.push([type, fn]), fire: (type, ev) => { for (const [t, fn] of on) if (t === type) fn(ev); } };
}
const press = (act, over = {}) => ({ target: { closest: (sel) => (sel === '[data-new]' ? { dataset: { new: act }, disabled: false, ...over } : null) } });

test('the wires: a double press of Make it reaches the flow once, a grey one never; radios and boxes reach it with their values', () => {
  const log = [];
  const flow = Object.fromEntries(['open', 'pick', 'own', 'ownKind', 'note', 'look', 'looks', 'make'].map((n) => [n, (...a) => log.push([n, ...a])]));
  const view = fakeView();
  let at = 0;
  wireNew({ view, flow, signal: undefined, allow: ((last) => () => { const ok = at - last > 500 || last === -1; last = at; return ok; })(-1) });
  view.fire('click', press('make')); view.fire('click', press('make'));
  assert.deepEqual(log, [['make']]);
  at = 5000;
  view.fire('click', press('make', { disabled: true }));
  view.fire('click', press('looks')); view.fire('click', press('retry'));
  view.fire('change', { target: { name: 'pic-about', value: 'news:tp_one' } });
  view.fire('change', { target: { name: 'pic-own-kind', value: 'work' } });
  view.fire('change', { target: { name: 'pic-look', value: 'chat' } });
  view.fire('input', { target: { id: 'pn-own', value: 'trip' } });
  view.fire('input', { target: { id: 'pn-note', value: 'short' } });
  assert.deepEqual(log.slice(1), [['looks', true], ['open'], ['pick', 'news:tp_one'], ['ownKind', 'work'], ['look', 'chat'], ['own', 'trip'], ['note', 'short']]);
});

test('the wires: a press on "In your own words" puts the cursor in its box; with the keys he stays on the choices', () => {
  const at = [];
  const view = { ...fakeView(), querySelector: (sel) => ({ focus: () => at.push(sel) }) };
  const picked = [];
  wireNew({ view, flow: { pick: (key) => picked.push(key) }, signal: undefined });
  const own = { target: { name: 'pic-about', value: 'own' } };
  view.fire('keydown', {}); view.fire('change', own);
  assert.deepEqual(at, []);
  view.fire('pointerdown', {}); view.fire('change', { target: { name: 'pic-about', value: 'news:tp_one' } });
  assert.deepEqual(at, []);
  view.fire('change', own);
  assert.deepEqual(at, ['#pn-own']);
  assert.deepEqual(picked, ['own', 'news:tp_one', 'own']);
});

test('the calls: one GET for the choices, one POST for a new post, and only a real post id comes back', async () => {
  const seen = [];
  const api = (reply) => async (method, path, body) => { seen.push([method, path, body]); return reply; };
  await loadOptions(api({}));
  assert.equal(await createPost(api({ post: { id: 'ip_a1' }, job: {} }), { kind: 'work' }), 'ip_a1');
  assert.equal(await createPost(api({ post: { id: '../x' } }), { kind: 'work' }), null);
  assert.deepEqual(seen.slice(0, 2), [['GET', '/api/image-posts/options', undefined], ['POST', '/api/image-posts', { kind: 'work' }]]);
});
