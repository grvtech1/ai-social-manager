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

const button = (dataset) => ({ dataset, id: '', disabled: false, getAttribute: () => null, closest() { return this; } });

/** `over.editor` changes the draft answer; `over.unreadable` = the draft the server cannot read (409 with details) until a reset. */
function server(over = {}) {
  const draft = { rev: 2, project: { package: pkg } };
  let unreadable = over.unreadable === true;
  let refuse = null;
  const editor = () => ({ rev: draft.rev, baseVersionId: 'ver_2', project: draft.project, canUndo: true, canRedo: false, dirty: true, stale: false, history: [], ...over.editor, takes: [{ id: TAKE_ID, name: 'rec.mp4', seconds: 12, clock: 'file', words: WORDS }] });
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
  const refused = (status, error) => ({ ok: false, status, json: async () => ({ ok: false, error }) });
  const fetch = async (path, opts = {}) => {
    if ((opts.method ?? 'GET') === 'GET') {
      if (unreadable && path === `/api/content/${ID}/editor`) return refused(409, { code: 'conflict', message: 'This saved draft cannot be read', details: { rev: 7, resettable: true } });
      return reply(reads[path]?.() ?? []);
    }
    const body = JSON.parse(opts.body);
    writes.push({ path, body });
    if (holding) await new Promise((resolve) => { held = [...held, resolve]; });
    if (refuse) return refused(refuse.status, refuse.error);
    if (path.endsWith('/reset')) unreadable = false;
    draft.rev += 1;
    if (body.command?.type === 'mix.set') {
      const { type, ...levels } = body.command;
      draft.project = { package: { ...draft.project.package, editSettings: { ...draft.project.package.editSettings, mix: { ...draft.project.package.editSettings.mix, ...levels } } } };
    }
    return reply(editor());
  };
  return {
    writes, fetch,
    refuseWrites: (status, error) => { refuse = { status, error }; },
    allowWrites: () => { refuse = null; },
    hold: () => { holding = true; },
    release: async () => { holding = false; for (const go of held.splice(0)) go(); await settle(); },
  };
}

async function open(t, over = {}) {
  const places = new Map();
  const view = place();
  view.contains = () => true;
  view.querySelector = (sel) => {
    if (sel === '#e-video') return null;
    if (!places.has(sel)) places.set(sel, place());
    return places.get(sel);
  };
  const keys = place();
  const app = server(over);
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = { activeElement: null, body: {}, querySelector: () => ({ content: 't' }), addEventListener: keys.addEventListener, removeEventListener() {}, createElement: () => place() };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '' } };
  globalThis.fetch = app.fetch;
  const { mount } = await import('../public/v5/features/edit/edit.route.js');
  const stop = await mount(view, { rest: [ID] });
  await settle();
  t.after(async () => { await app.release(); stop(); Object.assign(globalThis, saved); });
  return {
    ...app,
    /** What a slot of the page holds now (the markup the route drew into it), or the whole page when no slot is given. */
    shown: (sel) => (sel ? places.get(sel)?.innerHTML ?? '' : view.innerHTML),
    /** The text of one of the status chip's persistent nodes. */
    text: (sel) => places.get(sel)?.textContent ?? '',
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

const UNDO = `/api/content/${ID}/editor/undo`;
const RESET = `/api/content/${ID}/editor/reset`;
const step = (type, extra = {}) => ({ type, applied: true, commandKinds: [type], ...extra });

test('the Undo and Redo buttons send one step for every press, each with the newest rev', async (t) => {
  const p = await open(t, { editor: { canRedo: true } }); // the stand-in server's answers say there is something to redo
  p.hold();
  await p.click({ travel: 'undo' });
  await p.click({ travel: 'undo' });
  await p.release();
  assert.deepEqual(p.writes.map((w) => [w.path, w.body.rev]), [[UNDO, 2], [UNDO, 3]]);
  await p.click({ travel: 'redo' });
  assert.equal(p.writes.at(-1).path, `/api/content/${ID}/editor/redo`, 'Redo is the same path as the key');
  assert.match(p.shown('#e-head'), /id="e-undo" data-travel="undo"/);
});

test('Reset asks first: the question names the loss, Cancel sends nothing, only the yes sends one reset', async (t) => {
  const history = [step('words.cut'), step('words.cut'), step('words.cut'), step('insert.set'), step('words.cut', { kind: 'ai-pass' })];
  const p = await open(t, { editor: { stale: true, history } });
  assert.equal(p.shown('#e-dialog'), '', 'nothing is asked until he presses Reset');
  await p.click({ reset: '' });
  assert.deepEqual(p.writes, [], 'pressing Reset sends nothing');
  assert.match(p.shown('#e-dialog'), /Reset this edit\?/);
  await p.click({ resetDo: 'cancel' });
  assert.deepEqual(p.writes, [], 'Cancel sends nothing');
  assert.equal(p.shown('#e-dialog'), '', 'and the question is put away');
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  assert.deepEqual(p.writes.map((w) => [w.path, w.body.rev]), [[RESET, 2]]);
  assert.equal(p.shown('#e-dialog'), '');
});

test('the Reset question names no number, whatever the history holds', async (t) => {
  const history = [step('words.cut'), step('words.cut'), step('insert.set'), step('words.cut', { applied: false })];
  const p = await open(t, { editor: { dirty: true, stale: false, history } });
  await p.click({ reset: '' });
  assert.match(p.shown('#e-dialog'), /removes the changes saved in this edit\./);
});

test('a double press on the yes sends one reset', async (t) => {
  const p = await open(t, { editor: { stale: true } });
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  await p.click({ resetDo: 'go' });
  assert.equal(p.writes.filter((w) => w.path === RESET).length, 1);
});

test('a change the server refuses shows "Could not save" with Retry; Retry sends the same change on the newest rev, and the chip then says where it is', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, { code: 'validation_failed', message: 'The draft is full' });
  await p.click({ w: '3' });
  assert.match(p.text('#e-alert'), /Could not save\. Your last change is not kept\./);
  assert.match(p.shown('#e-sacts'), /data-retry/);
  p.allowWrites();
  await p.click({ retry: '' });
  assert.deepEqual(p.writes.map((w) => w.body.command.ranges[0].firstWord), [3, 3], 'the same change twice: the first refused, the second saved');
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.equal(p.text('#e-alert'), '');
  assert.match(p.text('#e-status'), /Saved in your draft\. Not in your video yet\./);
});

test('two presses of Retry send the change once', async (t) => {
  const p = await open(t);
  p.refuseWrites(422, { code: 'validation_failed', message: 'The draft is full' });
  await p.click({ w: '3' });
  p.allowWrites();
  p.hold();
  await p.click({ retry: '' });
  await p.click({ retry: '' });
  await p.release();
  assert.equal(p.writes.length, 2, 'one refused, one retry');
});

test('a reply that never came is not called "not kept": the chip says it is not sure, with no Retry', async (t) => {
  const p = await open(t);
  p.refuseWrites(500, { message: 'oops' });
  await p.click({ mix: 'voice-up' });
  assert.match(p.text('#e-status'), /Not sure this was saved/);
  assert.doesNotMatch(p.shown('#e-sacts'), /data-retry/);
  assert.equal(p.text('#e-alert'), '');
});

test('a draft the server cannot read shows a page with Reset behind the same question, and resets with the revision the server named', async (t) => {
  const p = await open(t, { unreadable: true });
  assert.match(p.shown(), /This saved edit cannot be read\./);
  assert.match(p.shown(), /data-reset/);
  await p.click({ reset: '' });
  assert.deepEqual(p.writes, [], 'asked first');
  assert.match(p.shown('#e-dialog'), /Reset this edit\?/);
  assert.match(p.shown('#e-dialog'), /removes the changes saved in this edit\./, 'nothing can be counted in a draft that cannot be read');
  await p.click({ resetDo: 'cancel' });
  assert.deepEqual(p.writes, []);
  await p.click({ reset: '' });
  await p.click({ resetDo: 'go' });
  assert.deepEqual(p.writes.map((w) => [w.path, w.body.rev]), [[RESET, 7]]);
  assert.doesNotMatch(p.shown(), /cannot be read/, 'the edit opens after the reset');
});

test('the open Edit screen leads to the takes of this video', async (t) => {
  const p = await open(t);
  assert.ok(p.shown('#e-doc').includes(`href="#/takes/${ID}"`), 'beside the tabs, in the sheet of his words');
});
