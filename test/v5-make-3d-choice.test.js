// The Make screen: on a 3D line he chooses what the 3D shot shows, "Word" (the default) or "Repair". The choice goes out with "Make it again"; until then an older
// preview is marked as showing the old choice and the full-size shot waits. Pure views, the data layer and the actions; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { fullShot, optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { makeApi } from '../public/v5/features/make/make.api.js';

globalThis.document = { querySelector: () => null, addEventListener() {} };
globalThis.window = { addEventListener() {}, location: { hash: '' } };
const { createEvents } = await import('../public/v5/features/make/make.route.js');

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (shot = {}, change = (m) => m) => fromMake(change({ ...structuredClone(FIX.make), shots: structuredClone(FIX.make.shots).map((s, i) => (i === 3 ? { ...s, ...shot } : s)) }), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight }); // l4: a 3D shot that is ready
const view = (state, ui = {}, id = 'l4') => String(detailView(state, selectedLine(state, id), ui));
const button = (markup, act) => new RegExp(`<button[^>]*data-act="${act}"[^>]*>`).exec(markup)?.[0] ?? '';
const OLD = /This shot still shows your old choice\./;

test('only a 3D line has the choice, and Word is on by default', () => {
  const markup = view(make());
  assert.match(button(markup, 'three-word'), /aria-pressed="true"/);
  assert.match(button(markup, 'three-repair'), /aria-pressed="false"/);
  assert.match(markup, /What the 3D shot shows/);
  assert.doesNotMatch(markup, OLD);
  assert.equal(button(view(make(), {}, 'l3'), 'three-word'), '');
});

test('the choice the shot was made with is the one that is on; an unknown value is Word', () => {
  assert.match(button(view(make({ action: 'repair' })), 'three-repair'), /aria-pressed="true"/);
  assert.match(button(view(make({ action: 'explode' })), 'three-word'), /aria-pressed="true"/);
});

test('a new choice marks the made shot as the old one and holds the full-size shot and its save until the preview is made again', () => {
  const master = (state) => make({ master: { state } }, (m) => ({ ...m, shotPromotion: true }));
  const ui = { threeAction: { l4: 'repair' } };
  const markup = view(master('none'), ui);
  assert.match(button(markup, 'three-repair'), /aria-pressed="true"/);
  assert.match(markup, OLD);
  assert.match(button(markup, 'master'), /disabled/);
  assert.match(button(view(master('ready'), ui), 'promote'), /disabled/);
  assert.match(markup, /Make the preview with your new choice first\./);
  assert.doesNotMatch(button(view(master('none')), 'master'), /disabled/);
  assert.doesNotMatch(view(master('none'), { threeAction: { l4: 'word' } }), OLD, 'back to what it shows: nothing is old');
  assert.doesNotMatch(view(make({ state: 'none' }), ui), OLD, 'nothing made yet: nothing is old');
});

test('a saved shot of the other choice says why it does not go in', () => {
  const state = make({ master: { state: 'none' }, saved: { verdict: 'stale', reason: 'wrong_action' } }, (m) => ({ ...m, shotPromotion: true }));
  assert.match(fullShot(state, selectedLine(state, 'l4')).reason, /^The saved shot shows the other choice \(Word or Repair\)\./);
});

test('the choice is off on the phone and while the shot is being made', () => {
  assert.match(button(view(make({}, (m) => ({ ...m, canWrite: false }))), 'three-repair'), /disabled/);
  assert.match(button(view(make({ state: 'making' })), 'three-repair'), /disabled/);
  assert.match(button(view(make({ master: { state: 'making' } }, (m) => ({ ...m, shotPromotion: true }))), 'three-repair'), /disabled/);
});

function screen(remake, shot = {}) {
  const state = make(shot);
  const box = { ui: { selected: 'l4', busy: false, session: { changes: [], mixPickId: null } } };
  const ctx = {
    id: 'cnt_makefixture01', get state() { return state; }, get ui() { return box.ui; }, set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw() {}, $: () => null, go() {}, calls: { remake }, refresher: { wrote() {} }, poller: { resume() {}, kick() {} }, refreshAfterChange: async () => {},
  };
  return { box, ctx, actions: createActions(ctx) };
}

test('Make it again sends the choice he made, forgets it once the job is taken, and keeps it when the queue was full', async () => {
  const sent = [];
  let answer = { shot: { state: 'wait' }, wait: {} };
  const s = screen(async (...args) => { sent.push(args[5]); return answer; });
  await s.actions.remake('l4');
  s.actions.pickAction('repair');
  await s.actions.remake('l4');
  assert.equal(s.box.ui.threeAction.l4, 'repair', 'a full queue took nothing');
  answer = { shot: { state: 'queued' }, job: { id: 'job_1' } };
  await s.actions.remake('l4');
  assert.deepEqual(sent, [undefined, 'repair', 'repair'], 'no choice made: none is sent');
  assert.equal(s.box.ui.threeAction.l4, undefined);
});

test('Make the rest sends the choice of a 3D line that has no shot yet', async () => {
  const sent = [];
  const s = screen(async (id, lineId, look, words, versionId, action) => { sent.push([lineId, action]); return { shot: { state: 'queued' } }; }, { state: 'none' });
  s.actions.pickAction('repair');
  await s.actions.makeRest();
  assert.deepEqual(sent.find(([lineId]) => lineId === 'l4'), ['l4', 'repair']);
  assert.ok(sent.filter(([lineId]) => lineId !== 'l4').every(([, action]) => action === undefined));
  assert.equal(s.box.ui.threeAction.l4, undefined);
});

test('the call carries the choice only when there is one', async () => {
  const bodies = [];
  const api = makeApi(async (method, url, body) => { bodies.push(body); });
  await api.remake('c1', 'l4', null, null, 'v1', 'repair');
  await api.remake('c1', 'l4', null, null, 'v1');
  assert.deepEqual(bodies, [{ action: 'repair', versionId: 'v1' }, { versionId: 'v1' }]);
});

test('a press on Word or Repair reaches the choice', () => {
  const picked = [];
  const ctx = { actions: { pickAction: (a) => picked.push(a) }, player: {}, state: make(), ui: { selected: 'l4' } };
  const events = createEvents(ctx, {});
  for (const act of ['three-repair', 'three-word', 'three-object']) {
    const el = { dataset: { act }, disabled: false, getAttribute: () => null, hasAttribute: () => false, matches: () => false };
    events.onClick({ target: { closest: () => el } });
  }
  assert.deepEqual(picked, ['repair', 'word', 'object']);
});

test('an object shot presses neither Word nor Repair; the 3D tile says what it shows and why', () => {
  const why = 'Alarm clock, because you say: deadline.';
  const withWhy = (shot) => make(shot, (m) => ({ ...m, lines: m.lines.map((l) => (l.lineId === 'l4' ? { ...l, show3d: why } : l)) }));
  const tile = (state) => optionTiles(state, selectedLine(state, 'l4')).find((t) => t.key === '3d').use;
  const object = view(withWhy({ action: 'object' }));
  assert.match(button(object, 'three-word'), /aria-pressed="false"/);
  assert.match(button(object, 'three-repair'), /aria-pressed="false"/);
  assert.ok(object.includes(why));
  assert.equal(tile(withWhy({ state: 'none' })), why);
  assert.notEqual(tile(withWhy({ state: 'ready', action: 'repair' })), why, 'a shot of his own choice: the tile does not speak for it');
});

const thingLine = (shot, thing = 'cash register') => make(shot, (m) => ({ ...m, lines: m.lines.map((l) => (l.lineId === 'l4' ? { ...l, object3d: thing } : l)) }));

test('a line that names an object has a third button for it, named by the object; a line with none has two', () => {
  const markup = view(thingLine({ action: 'word' }));
  assert.match(markup, /data-act="three-object"[^>]*>Object: cash register</);
  assert.match(button(markup, 'three-object'), /aria-pressed="false"/);
  assert.match(button(markup, 'three-word'), /aria-pressed="true"/);
  assert.match(markup, /Object: a real thing this line names\./);
  assert.equal(button(view(make()), 'three-object'), '');
  assert.doesNotMatch(view(make()), /Object: a real thing/);
});

test('with no shot yet a line with an object has the object on, as Make would make it; a press on Word changes it', () => {
  const fresh = view(thingLine({ state: 'none' }));
  assert.match(button(fresh, 'three-object'), /aria-pressed="true"/);
  assert.match(button(fresh, 'three-word'), /aria-pressed="false"/);
  assert.match(button(view(thingLine({ state: 'none' }), { threeAction: { l4: 'word' } }), 'three-word'), /aria-pressed="true"/);
});

test('after Word or Repair the object can be chosen again, and the made shot is marked as the old choice', () => {
  const again = view(thingLine({ action: 'repair' }), { threeAction: { l4: 'object' } });
  assert.match(button(again, 'three-object'), /aria-pressed="true"/);
  assert.match(again, OLD);
});
