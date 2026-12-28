// The card of Check while there is no finished video to check, on the page: the seconds go on without a redraw, the keyboard stays where it was, each new
// step is heard once, and a video that is ready never throws away what he is typing. A stand-in for the few elements the panel uses; made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMaking } from '../public/v5/features/review/making.panel.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';

const step = (id, state, more = {}) => ({ id, state, ...(state === 'done' ? {} : { about: 30 }), ...more });
const BASE = Object.freeze({ state: 'making', seconds: 50, where: 'laptop', ahead: 0, paused: false, stop: null });
const joining = { ...BASE, stop: 'j1', steps: [step('edit', 'done'), step('join', 'running', { seconds: 5 }), step('video', 'later'), step('check', 'later')] };
const picture = { ...BASE, steps: [step('edit', 'done'), step('join', 'done'), step('video', 'running', { seconds: 2 }), step('check', 'later')] };
const notMade = { ...BASE, state: 'notMade', steps: [step('edit', 'done'), step('join', 'later'), step('video', 'later'), step('check', 'later')] };
const video = (making, state = 'scripted') => ({ item: { id: 'c1', title: 'My video', state }, version: { id: 'v1', package: { generation: { method: 'manual', provider: 'recording' } } }, render: null, posts: [], making });
const READY = video({ ...BASE, state: 'made', steps: [] }, 'review_required');
const turn = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

/** The slot: its elements are read out of the markup, and a new markup drops the focus to the page. */
function standIn() {
  const page = { name: 'page', dataset: {} };
  const heard = {};
  const on = (list) => (type, fn, { signal } = {}) => { list[type] = fn; signal?.addEventListener('abort', () => { delete list[type]; }); };
  const doc = { body: page, activeElement: page, visibilityState: 'visible', addEventListener: on(heard) };
  const place = (into) => {
    let markup = '';
    let inside = [];
    const make = (tag) => {
      const data = [...tag.matchAll(/data-([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value = '']) => [name, value]);
      const el = { tag, textContent: '', dataset: Object.fromEntries(data.map(([name, value]) => [name.replace(/-(\w)/g, (_, c) => c.toUpperCase()), value])),
        matches: (selector) => (selector.startsWith('#') ? tag.includes(`id="${selector.slice(1)}"`) : tag.includes(selector.slice(1, -1))),
        closest: (selector) => (el.matches(selector) ? el : null), focus: () => { doc.activeElement = el; } };
      return el;
    };
    return { ...into, ownerDocument: doc, writes: 0,
      get innerHTML() { return markup; },
      set innerHTML(value) { this.writes += 1; if (inside.includes(doc.activeElement)) doc.activeElement = page; markup = String(value); inside = [...markup.matchAll(/<[a-z][^>]*(?:data-|id=)[^>]*>/g)].map(([tag]) => make(tag)); },
      contains: (el) => inside.includes(el),
      querySelector: (selector) => inside.find((el) => el.matches(selector)) ?? null,
      querySelectorAll: (selector) => inside.filter((el) => selector.split(',').some((s) => el.matches(s))) };
  };
  const inBody = {};
  const body = place({ addEventListener: on(inBody) });
  const say = { textContent: '' };
  const slot = { ownerDocument: doc, innerHTML: '', querySelector: (selector) => (selector === '[data-mv-heard]' ? say : body) };
  return { doc, page, body, say, slot, heard, inBody };
}

function open(making, { settings = { publishing: { mode: 'publish_approved' } }, videos = null, writing = () => false } = {}) {
  const ui = standIn();
  const h = { ...ui, now: 0, latest: video(making), left: [], posts: [], reads: 0, loads: 0, ticks: new Set(), data: null };
  const api = async (method, path) => {
    if (method === 'POST') { h.posts.push(path); h.latest = h.after ?? h.latest; return {}; }
    if (path === '/api/settings') return { settings };
    h.reads += 1;
    return h.latest;
  };
  const jobs = { subscribe: (fn) => { h.listen = fn; return () => { h.listen = null; }; }, tickNow: () => {} };
  let snapshot = videos && { videos };
  const data = { load: () => { h.loads += 1; }, store: { get: () => ({ snapshot }), subscribe: (fn) => { h.data = fn; return () => { h.data = null; }; } } };
  h.arrive = (list) => { snapshot = { videos: list }; h.data(); };
  const timers = { setInterval: (fn) => { h.ticks.add(fn); return fn; }, clearInterval: (fn) => { h.ticks.delete(fn); } };
  h.panel = mountMaking(h.slot, { detail: h.latest, api, jobs, data, timers, workshop: 'edit', now: () => h.now, writing, stays: (d) => !['review_required', 'approved'].includes(d.item.state), leave: (d) => { h.left.push(d); } });
  h.second = (ms) => { h.now += ms; h.ticks.forEach((fn) => fn()); };
  h.tick = async (...list) => { h.listen?.({ type: 'tick', jobs: list.map((status, i) => ({ id: `j${i}`, status })) }); await turn(); };
  h.time = (name) => h.body.querySelector(`[data-mv="${name}"]`)?.textContent;
  h.press = async (action) => { const el = h.body.querySelector(`[data-mv-do="${action}"]`); assert.ok(el, `there is no ${action}`); el.focus(); h.inBody.click({ target: el }); await turn(); };
  return h;
}

test('no place for the card on this page: nothing is mounted', () => {
  assert.equal(mountMaking(null, {}), null);
});

test('the time of the running step goes on every second, and the card is not drawn again for it', () => {
  const h = open(joining);
  assert.match(h.time('now'), /^5 s so far, about 30 s left$/);
  assert.match(h.time('ready'), /^Ready in about 1 min 30 s\.$/);
  const drawn = h.body.writes;
  h.second(1000);
  h.second(1000);
  assert.match(h.time('now'), /^7 s so far/);
  assert.equal(h.body.writes, drawn);
});

test('a step that ends: the focus stays on the control that had it, and the new step is heard once', async () => {
  const h = open(joining);
  h.body.querySelector('[data-focus="mv-to"]').focus();
  h.latest = video(picture);
  await h.tick('running');
  assert.match(h.body.innerHTML, /is-now" aria-current="step">[\s\S]*?Making the picture and sound/);
  assert.equal(h.doc.activeElement.dataset.focus, 'mv-to');
  assert.equal(h.say.textContent, 'Now: Making the picture and sound.');
  assert.match(h.time('now'), /^2 s so far/, 'the new places have their time at once');
});

test('the control he was on is gone: the heading has the focus, not the top of the page', async () => {
  const h = open(joining);
  h.body.querySelector('[data-mv-do="stop"]').focus();
  h.latest = video(picture);
  await h.tick('running');
  assert.match(h.doc.activeElement.tag, /id="mv-h"/);
});

test('he is somewhere else on the page: a new step does not take the focus', async () => {
  const h = open(notMade);
  h.after = video(joining);
  const field = { dataset: {} };
  h.body.querySelector('[data-mv-do="go"]').focus();
  h.inBody.click({ target: h.doc.activeElement });
  h.doc.activeElement = field;
  await turn();
  assert.match(h.body.innerHTML, /Your video is being made/);
  assert.equal(h.doc.activeElement, field);
});

test('the question: Go back has the focus, Escape is Go back, and the yes starts it once', async () => {
  const h = open(notMade, { settings: { publishing: { mode: 'auto', auto: { enabled: true } } } });
  await h.press('go');
  assert.ok(h.body.innerHTML.includes(REMAKE.autoOn.split('.')[0]));
  assert.equal(h.doc.activeElement.dataset.mvDo, 'no', 'the press guard knows it as the safe one too');
  let stopped = 0;
  h.inBody.keydown({ key: 'Escape', preventDefault: () => { stopped += 1; } });
  assert.deepEqual([stopped, h.posts, h.doc.activeElement.dataset.mvDo], [1, [], 'go']);
  h.inBody.keydown({ key: 'Escape', preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1, 'with no question Escape is not ours');
  await h.press('go');
  h.after = video(joining);
  await h.press('yes');
  assert.deepEqual([h.posts, h.say.textContent], [['/api/content/c1/make-video'], 'Your video is being made. Now: Joining your takes.']);
});

test('his picture comes with the list of the videos: an empty print until then, asked for only when the list is not there', () => {
  const h = open(joining);
  assert.equal(h.loads, 1);
  assert.match(h.body.innerHTML, /<div class="mv-print hf" aria-hidden="true"><\/div>/);
  h.arrive([{ id: 'other', title: 'x', frameUrl: '/x.jpg' }, { id: 'c1', title: 'My video', lang: '', coverUrl: '', frameUrl: '/c1.jpg' }]);
  assert.match(h.body.innerHTML, /<img src="\/c1\.jpg"/);
  const known = open(joining, { videos: [{ id: 'c1', title: 'My video', lang: '', coverUrl: '', frameUrl: '' }] });
  assert.equal(known.loads, 0);
  assert.match(known.body.innerHTML, /class="mv-print hf paper nopic"/);
});

test('he comes back to the tab: the video is read again at once', async () => {
  const h = open({ state: 'needs', needs: 'recording' });
  h.latest = video(joining);
  h.doc.visibilityState = 'hidden';
  h.heard.visibilitychange();
  await turn();
  assert.equal(h.reads, 0);
  h.doc.visibilityState = 'visible';
  h.heard.visibilitychange();
  await turn();
  assert.deepEqual([h.reads, /Your video is being made/.test(h.body.innerHTML)], [1, true]);
});

test('the video is there: the page is handed over by itself; while he is typing it waits for his press', async () => {
  const h = open(picture);
  h.latest = READY;
  await h.tick();
  assert.deepEqual(h.left, [READY]);
  const busy = open(picture, { writing: () => true });
  busy.latest = READY;
  await busy.tick();
  assert.deepEqual(busy.left, []);
  assert.match(busy.body.innerHTML, /Your video is ready<\/h2>[\s\S]*Watch it once with sound\.[\s\S]*data-mv-do="go"[^>]*>Show the video</);
  assert.equal(busy.say.textContent, M.isReady);
  await busy.press('go');
  assert.deepEqual([busy.left, busy.posts], [[READY], []]);
  const posted = open(picture, { writing: () => true });
  posted.latest = video(null, 'approved'); // auto publishing was quicker than he was
  await posted.tick();
  posted.second(1000);
  assert.match(posted.body.innerHTML, /Show the video/);
});

test('left: the clock, the listeners and the reader stop', () => {
  const h = open(joining);
  h.panel.cleanup();
  assert.deepEqual([h.ticks.size, h.listen, h.data, Object.keys(h.heard), Object.keys(h.inBody)], [0, null, null, [], []]);
});
