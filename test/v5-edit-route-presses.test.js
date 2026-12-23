// App v5: repeated presses on the Edit screen (public/v5/features/edit/edit.route.js). The real route is mounted on a
// stand-in page with a stand-in server, so no browser is needed. A step that stacks (undo, Louder, Quieter) must send
// one request for each press, also while the request before it is still on its way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PKG, TAKE, TAKE_ID, WORDS } from './v5-edit-fixture.js';

const ID = 'cnt_1';
const pkg = { ...PKG, takePlan: { engine: 'lines', lines: PKG.takePlan.lines }, editSettings: {} };
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

/** A place on the page: keeps its listeners; any other call a drawing step makes does nothing. */
function place() {
  let listeners = [];
  return {
    innerHTML: '', textContent: '', className: '', hidden: false, disabled: false, value: '', dataset: {}, firstElementChild: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener: (type, fn) => { listeners = [...listeners, { type, fn }]; },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus() {}, setAttribute() {}, removeAttribute() {}, scrollIntoView() {}, querySelector: () => null,
  };
}

const button = (dataset) => ({ dataset, id: '', disabled: false, closest() { return this; } });

function server() {
  const draft = { rev: 2, project: { package: pkg } };
  const editor = () => ({ rev: draft.rev, baseVersionId: 'ver_2', project: draft.project, canUndo: true, canRedo: false, dirty: true, stale: false, history: [], takes: [{ id: TAKE_ID, name: 'rec.mp4', seconds: 12, clock: 'file', words: WORDS }] });
  const reads = {
    [`/api/content/${ID}`]: () => ({ item: { id: ID, title: 'My recording', language: 'hinglish', current_version_id: 'ver_2', targetPlatforms: ['instagram'] }, version: { id: 'ver_2', package: pkg }, versions: [], approvals: [], posts: [], render: null, urls: {} }),
    [`/api/content/${ID}/editor`]: editor,
    [`/api/content/${ID}/takes`]: () => ({ takes: [{ id: TAKE_ID, url: TAKE.url, seconds: 12 }], pauses: { face: 1.4, broll: 1 }, speed: 1 }),
    '/api/accounts': () => ({ instagram: { status: 'connected' } }),
    '/api/settings': () => ({ settings: { publishing: { platforms: ['instagram'] } } }),
    '/api/preflight': () => ({ checks: [] }),
  };
  const writes = [];
  let held = [];
  let holding = false;
  const reply = (data) => ({ ok: true, status: 200, json: async () => structuredClone({ ok: true, data }) });
  const fetch = async (path, opts = {}) => {
    if ((opts.method ?? 'GET') === 'GET') return reply(reads[path]?.() ?? []);
    const body = JSON.parse(opts.body);
    writes.push({ path, body });
    if (holding) await new Promise((resolve) => { held = [...held, resolve]; });
    draft.rev += 1;
    if (body.command?.type === 'mix.set') {
      const { type, ...levels } = body.command;
      draft.project = { package: { ...draft.project.package, editSettings: { ...draft.project.package.editSettings, mix: { ...draft.project.package.editSettings.mix, ...levels } } } };
    }
    return reply(editor());
  };
  return {
    writes, fetch,
    hold: () => { holding = true; },
    release: async () => { holding = false; for (const go of held.splice(0)) go(); await settle(); },
  };
}

async function open(t) {
  const places = new Map();
  const view = place();
  view.contains = () => true;
  view.querySelector = (sel) => {
    if (sel === '#e-video') return null;
    if (!places.has(sel)) places.set(sel, place());
    return places.get(sel);
  };
  const keys = place();
  const app = server();
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = { activeElement: null, body: {}, querySelector: () => ({ content: 't' }), addEventListener: keys.addEventListener, createElement: () => place() };
  globalThis.window = { addEventListener() {}, location: { hash: '' } };
  globalThis.fetch = app.fetch;
  const { mount } = await import('../public/v5/features/edit/edit.route.js');
  const stop = await mount(view, { rest: [ID] });
  await settle();
  t.after(async () => { await app.release(); stop(); Object.assign(globalThis, saved); });
  return {
    ...app,
    click: async (dataset) => { view.emit('click', { target: button(dataset) }); await settle(); },
    ctrlZ: async ({ shift = false, repeat = false } = {}) => {
      keys.emit('keydown', { key: shift ? 'Z' : 'z', ctrlKey: true, shiftKey: shift, repeat, target: { closest: () => null }, preventDefault() {} });
      await settle();
    },
  };
}

test('a fast second Ctrl+Z is not dropped while the first undo is on its way; a held-down key still counts once', async (t) => {
  const p = await open(t);
  p.hold();
  await p.ctrlZ();
  await p.ctrlZ();
  await p.ctrlZ({ repeat: true });
  await p.release();
  assert.deepEqual(p.writes.map((w) => w.path), [`/api/content/${ID}/editor/undo`, `/api/content/${ID}/editor/undo`]);
  assert.deepEqual(p.writes.map((w) => w.body.rev), [2, 3], 'the second undo takes the newest rev');
});

test('every Louder and Quieter press counts, also while the step before is still saving', async (t) => {
  const p = await open(t);
  p.hold();
  for (const mix of ['voice-up', 'voice-up', 'voice-up']) await p.click({ mix });
  await p.release();
  const levels = () => p.writes.map((w) => w.body.command.voiceDb);
  assert.deepEqual(levels(), [2, 4, 6], 'three steps up, each on the one before');
  p.hold();
  for (const mix of ['voice-down', 'voice-down']) await p.click({ mix });
  await p.release();
  assert.deepEqual(levels().slice(3), [4, 2]);
});
