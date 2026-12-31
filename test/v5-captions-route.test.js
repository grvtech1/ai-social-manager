// "Captions and sound" (#/captions): Save never surprises him. The real route is mounted on a stand-in page with a stand-in server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, fmt } from '../public/v5/strings/en.js';
import { CD } from '../public/v5/strings/en.captions.js';
import { CS } from '../public/v5/strings/en.capsound.js';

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

/**
 * what: { item, posts, approvals, voice, settings, dirty } over an unapproved draft with one change to save.
 * steps: changes the draft held before he came; stale: it was started on an older version.
 */
function server(what = {}) {
  const held = what.steps ?? ((what.dirty ?? true) ? 1 : 0);
  const draft = { rev: 4, steps: Array.from({ length: held }, (_, i) => `before ${i + 1}`), stale: what.stale ?? false };
  const calls = [];
  let posts = what.posts ?? [];
  const editor = () => ({ rev: draft.rev, dirty: draft.steps.length > 0, stale: draft.stale, takes: [], history: draft.steps.map(() => ({ type: 'x', applied: true })), project: { package: pkg } });
  const detail = () => ({
    item: { id: ID, title: 'A made up video', language: 'en', state: 'review_required', current_version_id: 'v2', approved_version_id: null, ...what.item },
    version: { id: 'v2', package: pkg }, render: null, approvals: what.approvals ?? [], posts,
  });
  const refuse = () => { throw Object.assign(new Error('A newer saved version is available'), { status: 409 }); };
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') {
      if (path === AT) return detail();
      if (path === `${AT}/editor`) return editor();
      if (path === '/api/settings') return { settings: what.settings ?? settings };
      if (path === `${AT}/editor/caption-still`) return what.still ?? still;
      if (path === `${AT}/preview`) return { allowed: true, preview: null, job: null };
      return [];
    }
    if (path === `${AT}/regenerate`) return { id: 'job_2' };
    if (body.rev !== draft.rev) refuse();
    if (path === `${AT}/editor/reset`) { draft.steps = []; draft.stale = false; draft.rev += 1; return editor(); }
    if (draft.stale) refuse();
    if (path === `${AT}/editor/command`) { draft.steps = [...draft.steps, body.command.type]; draft.rev += 1; return editor(); }
    if (path === `${AT}/editor/undo`) { draft.steps = draft.steps.slice(0, -1); draft.rev += 1; return editor(); }
    draft.steps = [];
    draft.rev += 1;
    return { draft: editor(), version: { id: 'v3' }, job: { id: 'job_1' } };
  };
  return {
    api, calls,
    writes: () => calls.filter((c) => c.method !== 'GET').map((c) => c.path.replace(AT, '')),
    steps: () => draft.steps,
    setPosts: (p) => { posts = p; },
    newVersion: () => { draft.stale = true; }, // made on another screen
    otherWindow: () => { draft.steps = [...draft.steps, 'another window']; draft.rev += 1; },
  };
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

// ---- "Throw away" never takes more than it says ----
const WITH_WORK = { steps: 2 }; // two cuts he made on Edit and did not save

test('"Throw away my changes" takes back only what was changed here: the work from before stays', async (t) => {
  const p = await open(t, WITH_WORK);
  assert.ok(!p.slot('save').includes('data-cs="throw"'), 'nothing was changed here yet, so there is nothing of this screen to throw away');
  await p.click({ cs: 'old:keep' });
  await p.click({ cap: 'box' });
  await p.click({ place: 'top' });
  await p.click({ cs: 'throw' });
  assert.deepEqual(p.writes(), ['/editor/command', '/editor/command', '/editor/undo', '/editor/undo']);
  assert.deepEqual(p.steps(), ['before 1', 'before 2']);
  assert.ok(p.slot('save').includes(CD.thrownMine), p.slot('save'));
  assert.ok(!p.slot('save').includes('data-cs="throw"'));
});

test('"Throw them away" on the slip asks once more, says how many, and "Keep them" keeps them', async (t) => {
  const p = await open(t, WITH_WORK);
  await p.click({ cs: 'old:throw' });
  assert.deepEqual(p.writes(), [], 'one press deletes nothing');
  assert.ok(p.slot('old').includes(fmt(CD.throwAskMany, { n: 2 })), p.slot('old'));
  await p.click({ cs: 'old:no' });
  assert.ok(!p.slot('old').includes('data-cs="old:yes"'));
  assert.deepEqual(p.writes(), []);
  await p.click({ cs: 'old:throw' });
  await p.click({ cs: 'old:yes' });
  assert.deepEqual(p.writes(), ['/editor/reset']);
  assert.deepEqual(p.steps(), []);
});

test('another window changed the draft in between: taking back step by step is not safe, so it asks first', async (t) => {
  const p = await open(t, { dirty: false });
  await p.click({ cap: 'box' });
  p.otherWindow();
  await p.click({ place: 'top' }); // refused: the page reads the draft again
  await p.click({ cs: 'throw' });
  assert.ok(!p.writes().includes('/editor/reset') && !p.writes().includes('/editor/undo'), p.writes().join(' '));
  assert.ok(p.slot('save').includes(fmt(CD.throwAskMany, { n: 2 })), p.slot('save'));
  await p.click({ cs: 'throw:no' });
  assert.equal(p.steps().length, 2);
  await p.click({ cs: 'throw' });
  await p.click({ cs: 'throw:yes' });
  assert.deepEqual(p.steps(), []);
});

// ---- a new version from another screen ----
test('a draft of an older version that holds no change is made new without a word, and the presses work', async (t) => {
  const p = await open(t, { dirty: false, stale: true });
  assert.deepEqual(p.writes(), ['/editor/reset']);
  assert.ok(!p.slot('old').includes(CD.staleText), p.slot('old'));
  await p.click({ cap: 'box' });
  assert.deepEqual(p.steps(), ['captions.set']);
});

test('a new version made while the page is open: the press still does what it says', async (t) => {
  const p = await open(t, { dirty: false });
  p.newVersion();
  await p.click({ cap: 'box' });
  assert.deepEqual(p.steps(), ['captions.set']);
  assert.ok(!p.slot('old').includes(CD.staleText) && !p.slot('save').includes(CD.moved), p.slot('save'));
});

test('a draft of an older version that does hold changes is never thrown away by itself', async (t) => {
  const p = await open(t, { steps: 3, stale: true });
  assert.deepEqual(p.writes(), []);
  assert.ok(p.slot('old').includes(CD.staleText));
  await p.click({ cap: 'box' });
  await p.click({ cs: 'old:throw' });
  assert.deepEqual(p.writes(), []);
  await p.click({ cs: 'old:yes' });
  assert.deepEqual(p.writes(), ['/editor/reset']);
});

test('a moving look with no room beside his face: the screen says so, with what the server answered', async (t) => {
  const paper = { production: { ...settings.production, captions: { ...settings.production.captions, highlightStyle: 'paper' } }, publishing: settings.publishing };
  const crowded = await open(t, { settings: paper, still: { ...still, crowded: ['paper'] } });
  assert.ok(crowded.slot('captions').includes(CS.roomKeeps), 'it is said');
  assert.doesNotMatch(crowded.slot('still'), /<path d="M/, 'and the still has no strip');
  const roomy = await open(t, { settings: paper, still: { ...still, crowded: [] } });
  assert.ok(!roomy.slot('captions').includes(CS.roomKeeps));
  assert.match(roomy.slot('still'), /<path d="M/);
});
