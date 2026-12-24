// App v5: a double press on the Make screen (public/v5/features/make/make.route.js). The real route is mounted on a
// stand-in page with a stand-in server. The reply to "Undo last change" can come back before the second tap lands, and the
// button is then drawn again for the change before it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const ID = 'cnt_makefixture01';
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => { setTimeout(resolve, 0); }); };

globalThis.document = { querySelector: () => null, addEventListener() {} };
globalThis.window = { addEventListener() {}, location: { hash: '' } };
globalThis.CSS ??= { escape: (s) => String(s) };
const { mount, createEvents } = await import('../public/v5/features/make/make.route.js');
const { createActions } = await import('../public/v5/features/make/make.actions.js');

async function open(t) {
  let answer = structuredClone(FIX.make);
  const writes = [];
  const api = async (method, path, body) => {
    if (method === 'PUT') {
      const lineId = path.split('/').at(-1);
      writes.push(`${lineId}:${body.look}`);
      answer = { ...answer, lines: answer.lines.map((l) => (l.lineId === lineId ? { ...l, look: body.look, rev: l.rev + 1 } : l)) };
      return {};
    }
    if (path.endsWith('/make')) return structuredClone(answer);
    if (path.endsWith('/looks/estimates')) return structuredClone(FIX.estimates);
    if (path === '/api/preflight') return structuredClone(FIX.preflight);
    return structuredClone(FIX.waveform);
  };
  const slots = new Map();
  const slot = (sel) => { if (!slots.has(sel)) slots.set(sel, { innerHTML: '', contains: () => false, querySelector: () => null }); return slots.get(sel); };
  let shell = false;
  let onClick = null;
  const view = {
    get innerHTML() { return ''; },
    set innerHTML(v) { shell = String(v).includes('make-page'); },
    removeAttribute() {}, setAttribute() {},
    addEventListener(type, fn) { if (type === 'click') onClick = fn; },
    querySelector(sel) { if (!shell) return null; if (sel === '.make-page') return {}; return /^#mk-/.test(sel) ? slot(sel) : null; },
  };
  const cleanup = await mount(view, { name: 'make', rest: [ID], params: {} }, { api });
  t.after(() => cleanup());
  await settle();
  const click = async (dataset) => { onClick({ target: { dataset, closest() { return this; } } }); await settle(); };
  return { writes, click };
}

test('the file chooser stays locked until the upload of the chosen file has ended', async () => {
  const line = { lineId: 'l1', look: 'riso', block: null, long3d: false };
  const state = { versionId: 'ver_1', canWrite: true, shotPromotion: true, lines: [line], shots: [] };
  let ui = { selected: 'l1', session: { changes: [], mixPickId: null } };
  let chooserOpened = 0;
  const upload = Promise.withResolvers();
  const actions = createActions({
    id: ID, get state() { return state; }, get ui() { return ui; }, set: (patch) => { ui = { ...ui, ...patch }; }, draw() {}, $: () => null,
    choose: async () => { chooserOpened += 1; return [{ name: 'drawing.png', type: 'image/png' }]; },
    calls: { reuse: () => upload.promise }, refresher: { wrote() {} }, poller: { resume() {}, kick() {} }, refreshAfterChange: async () => {},
  });
  const first = actions.reuse('l1');
  await settle();
  await actions.reuse('l1');
  assert.equal(chooserOpened, 1, 'no second chooser while the file is on its way');
  upload.resolve({});
  await first;
  await actions.reuse('l1');
  assert.equal(chooserOpened, 2, 'free again when the upload has ended');
});

// Each of these starts work on the laptop: two taps in a row must reach the action once.
for (const [name, dataset, method] of [
  ['Make it again', { act: 'remake' }, 'remake'],
  ['Try again on a failed shot', { retry: 'l1' }, 'remake'],
  ['Make the full-size shot', { act: 'master' }, 'master'],
  ['Save this shot', { act: 'promote' }, 'promote'],
  ['Make the rest', { act: 'rest' }, 'makeRest'],
  ['Pick looks', { act: 'plan' }, 'plan'],
  ['Mix', { mode: 'mix' }, 'mix'],
  ['Next: Check', { act: 'next' }, 'next'],
  ['Save the spoken words', { act: 'vw-save' }, 'save'],
]) {
  test(`a double press on "${name}" reaches the action once`, () => {
    const calls = [];
    const spy = new Proxy({}, { get: (_, key) => () => calls.push(key) });
    const events = createEvents({
      state: { lines: [{ lineId: 'l1' }] }, ui: { selected: 'l1' }, actions: spy, voiceWords: spy, player: spy,
    }, {});
    const press = () => events.onClick({ target: { dataset, closest() { return this; } } });
    press();
    press();
    assert.deepEqual(calls, [method]);
  });
}

test('a double press on "Undo last change" takes back one change, not two', async (t) => {
  const p = await open(t);
  await p.click({ look: 'riso' });
  await p.click({ look: '3d' });
  await p.click({ act: 'undo' });
  await p.click({ act: 'undo' });
  assert.deepEqual(p.writes, ['l1:riso', 'l1:3d', 'l1:riso']);
});
