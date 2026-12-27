// "Captions and sound" (#/captions): Save never surprises him. The real route is mounted on a stand-in page with a stand-in server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { CD } from '../public/v5/strings/en.captions.js';

const E = STRINGS.edit;
const ID = 'cnt_1';
const AT = `/api/content/${ID}`;
const pkg = { scenes: [{ id: 's1', narration: 'Two made up words here.' }], disclosures: { syntheticVoice: true }, editSettings: {} };
const settings = { production: { captions: { fontSize: 76, highlightStyle: 'colour', highlightWord: true }, voice: { provider: 'sapi' }, music: {}, sfx: {} }, publishing: { mode: 'manual' } };
const still = { kinetic: false, hand: false, presenter: false, faceMeasured: false, picture: null, caption: { lines: [['Two', 'made']], size: 76, x: 501, bottom: 1450 } };
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

function place() {
  let listeners = [];
  return {
    innerHTML: '', textContent: '', hidden: false, value: '', dataset: {},
    addEventListener: (type, fn) => { listeners = [...listeners, fn && { type, fn }]; },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus() {}, removeAttribute() {}, querySelector: () => null,
  };
}

/** what: { item, posts, approvals, voice, settings, dirty } over an unapproved draft with one change to save. */
function server(what = {}) {
  const draft = { rev: 4, dirty: what.dirty ?? true };
  const calls = [];
  let posts = what.posts ?? [];
  const editor = () => ({ rev: draft.rev, dirty: draft.dirty, stale: false, takes: [], project: { package: pkg } });
  const detail = () => ({
    item: { id: ID, title: 'A made up video', language: 'en', state: 'review_required', current_version_id: 'v2', approved_version_id: null, ...what.item },
    version: { id: 'v2', package: pkg }, render: null, approvals: what.approvals ?? [], posts,
  });
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') {
      if (path === AT) return detail();
      if (path === `${AT}/editor`) return editor();
      if (path === '/api/settings') return { settings: what.settings ?? settings };
      if (path === `${AT}/editor/caption-still`) return still;
      if (path === `${AT}/preview`) return { allowed: true, preview: null, job: null };
      return [];
    }
    if (path === `${AT}/editor/command`) { draft.rev += 1; draft.dirty = true; return editor(); }
    if (path === `${AT}/editor/apply`) { draft.rev += 1; draft.dirty = false; return { draft: editor(), version: { id: 'v3' }, job: { id: 'job_1' } }; }
    return { id: 'job_2' };
  };
  return { api, calls, writes: () => calls.filter((c) => c.method !== 'GET').map((c) => c.path.replace(AT, '')), setPosts: (p) => { posts = p; } };
}

async function open(t, what = {}) {
  const places = new Map();
  const view = place();
  view.querySelector = (sel) => {
    if (sel === '.cd-more') return null;
    if (!places.has(sel)) places.set(sel, place());
    return places.get(sel);
  };
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = { querySelector: () => ({ content: 't' }), addEventListener() {} }; // v2/core/dom.js reads it when it loads
  globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '' } };
  const { mount } = await import('../public/v5/features/captions/captions.route.js');
  Object.assign(globalThis, saved);
  const app = server(what);
  const win = { setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, location: { replace() {} } };
  const tune = { wake() {}, load: async () => {}, play: async () => {}, stop() {}, close() {} };
  const stop = await mount(view, { rest: [ID], params: {} }, { apiCall: app.api, win, tune });
  await settle();
  t.after(() => stop());
  return {
    ...app,
    slot: (name) => places.get(`[data-slot="${name}"]`)?.innerHTML ?? '',
    click: async (dataset) => { view.emit('click', { target: { closest: () => ({ dataset, disabled: false }) } }); await settle(); },
  };
}

const APPROVED = { item: { state: 'approved', approved_version_id: 'v2' } };
const WAITING = { item: { state: 'scheduled', approved_version_id: 'v2' }, posts: [{ id: 'p1', state: 'scheduled' }] };

test('a video that is not approved: one press saves, and only then is anything made', async (t) => {
  const p = await open(t);
  assert.ok(p.slot('save').includes('id="cd-save"'));
  assert.deepEqual(p.writes(), [], 'opening the screen changes nothing');
  await p.click({ cs: 'save' });
  assert.deepEqual(p.writes(), ['/editor/apply']);
  assert.equal(p.calls.find((c) => c.path === `${AT}/editor/apply`).body.rev, 4);
  assert.ok(p.slot('save').includes(CD.savedTitle));
  assert.ok(p.slot('save').includes(CD.makeFull), 'Check offers no "make it again" for a video just saved, so this screen does');
});

test('an approved video: Save asks in the words of the Edit screen, and "Keep editing" takes nothing back', async (t) => {
  const p = await open(t, APPROVED);
  await p.click({ cs: 'save' });
  assert.ok(p.slot('save').includes(E.warn), p.slot('save'));
  assert.deepEqual(p.writes(), []);
  await p.click({ cs: 'save:no' });
  assert.ok(!p.slot('save').includes(E.warn));
  assert.deepEqual(p.writes(), []);
  await p.click({ cs: 'save' });
  await p.click({ cs: 'save:yes' });
  assert.deepEqual(p.writes(), ['/editor/apply']);
});

test('a waiting post: the question says the post will stop', async (t) => {
  const p = await open(t, WAITING);
  await p.click({ cs: 'save' });
  assert.ok(p.slot('save').includes(E.warnScheduled), p.slot('save'));
  assert.deepEqual(p.writes(), []);
});

test('a post scheduled after the question was asked: asked again, with the post in it, before anything is saved', async (t) => {
  const p = await open(t, APPROVED);
  await p.click({ cs: 'save' });
  p.setPosts([{ id: 'p1', state: 'scheduled' }]);
  await p.click({ cs: 'save:yes' });
  assert.ok(p.slot('save').includes(E.warnScheduled), p.slot('save'));
  assert.deepEqual(p.writes(), []);
  await p.click({ cs: 'save:yes' });
  assert.deepEqual(p.writes(), ['/editor/apply']);
});

test('a post on its way out: nothing is saved, and the page says why', async (t) => {
  const p = await open(t, { posts: [{ id: 'p1', state: 'uploading' }] });
  await p.click({ cs: 'save' });
  assert.ok(p.slot('save').includes(CD.blocked), p.slot('save'));
  assert.deepEqual(p.writes(), []);
});

test('nothing changed: Save is off', async (t) => {
  const p = await open(t, { dirty: false });
  assert.match(p.slot('save'), /id="cd-save"[^>]*disabled/);
  await p.click({ cs: 'save' });
  assert.deepEqual(p.writes(), []);
});

test('presses go to the server one after the other, each on the draft the one before left', async (t) => {
  const p = await open(t, { dirty: false });
  await p.click({ cap: 'box' });
  await p.click({ place: 'top' });
  const sent = p.calls.filter((c) => c.path === `${AT}/editor/command`).map((c) => [c.body.rev, c.body.command.type]);
  assert.deepEqual(sent, [[4, 'captions.set'], [5, 'caption.place']]);
});

test('the full video: asked first when it can post by itself, and started only by its own press', async (t) => {
  const p = await open(t, { settings: { ...settings, publishing: { mode: 'auto', auto: { enabled: true } } } });
  await p.click({ cs: 'save' });
  assert.deepEqual(p.writes(), ['/editor/apply']);
  await p.click({ cs: 'full' });
  assert.ok(p.slot('save').includes(CD.fullAsk));
  assert.deepEqual(p.writes(), ['/editor/apply'], 'nothing is started by the question');
  await p.click({ cs: 'full:yes' });
  assert.deepEqual(p.writes(), ['/editor/apply', '/regenerate']);
  assert.deepEqual(p.calls.at(-1).body, { stage: 'render' });
});
