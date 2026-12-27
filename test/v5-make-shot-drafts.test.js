// App v5 W1.4 "Never lose typing" on the Make screen: what he types in "What the clip shows" is kept per line (field shot-<lineId>), comes
// back when the video is opened again with "Restored your unsaved typing" and a "Clear my typing" button (there is no saved version of
// that box is an empty one), and is cleared once the shot is sent. Pure parts over an injected drafts store, plus the action wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDrafts } from '../public/v5/core/drafts.js';
import { shotField, createShotDrafts } from '../public/v5/features/make/shot-drafts.js';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { createActions } from '../public/v5/features/make/make.actions.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const ID = 'cnt_makefixture01';
const TYPED = 'Two hands move paper cards on a desk';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const shot = (lineId, over = {}) => ({ lineId, look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: true, ...over });
const withClip = () => make((m) => {
  m.lines[1].look = 'clip';
  m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = [...m.shots.filter((s) => s.lineId !== m.lines[1].lineId), shot(m.lines[1].lineId)];
  return m;
});
const L2 = () => withClip().lines[1].lineId;
const NARRATION = () => withClip().lines[1].text;
const NARR = 'The narration of line two';

function store() {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
  const drafts = createDrafts({ storage, now: () => 9000 });
  const writes = [];
  const writer = { write: (...a) => { writes.push(a); }, cancel: (...a) => { writes.push(['cancel', ...a]); } };
  return { map, drafts, writer, writes };
}

test('shotField is shot-<lineId>, and null for an id that cannot be a key', () => {
  assert.equal(shotField('l4'), 'shot-l4');
  assert.equal(shotField('ln_ab-12'), 'shot-ln_ab-12');
  assert.equal(shotField('a b'), null);
  assert.equal(shotField(''), null);
  assert.equal(shotField(undefined), null);
});

test('restore: kept typing comes back per line with a "restored" mark; lines with nothing kept are left out', () => {
  const { drafts, writer } = store();
  drafts.save(ID, 'shot-l2', TYPED, NARR);
  drafts.save(ID, 'shot-l9', 'Another line', 'Other narration');
  drafts.save('cnt_other', 'shot-l3', 'Not this video', '');
  const sd = createShotDrafts({ drafts, writer, id: ID });
  assert.deepEqual(sd.restore([{ lineId: 'l2', text: NARR }, { lineId: 'l3', text: 'x' }]), { shotTexts: { l2: TYPED }, shotNotes: { l2: 'restored' } });
});

test('restore drops a draft typed for a different narration (the script was written again: same line id, new words)', () => {
  const { map, drafts, writer } = store();
  drafts.save(ID, 'shot-l2', TYPED, NARR);
  const sd = createShotDrafts({ drafts, writer, id: ID });
  assert.deepEqual(sd.restore([{ lineId: 'l2', text: 'A new narration for line two' }]), { shotTexts: {}, shotNotes: {} });
  assert.equal(map.size, 0, 'the old draft is removed, not offered');
});

test('emptying the box forgets the draft instead of keeping an empty one', () => {
  const { drafts, writer, writes } = store();
  createShotDrafts({ drafts, writer, id: ID }).typed('l2', '   ', NARR);
  assert.deepEqual(writes, [['cancel', ID, 'shot-l2']]);
});

test('restore with nothing kept is empty', () => {
  const { drafts, writer } = store();
  assert.deepEqual(createShotDrafts({ drafts, writer, id: ID }).restore([{ lineId: 'l2', text: NARR }]), { shotTexts: {}, shotNotes: {} });
});

test('typed hands the words to the writer over an empty saved text; an unusable line id is ignored', () => {
  const { drafts, writer, writes } = store();
  const sd = createShotDrafts({ drafts, writer, id: ID });
  sd.typed('l2', TYPED, NARR);
  sd.typed('bad id', 'x', NARR);
  assert.deepEqual(writes, [[ID, 'shot-l2', TYPED, NARR]]);
});

test('forget removes the kept typing and any write still waiting', () => {
  const { map, drafts, writer, writes } = store();
  drafts.save(ID, 'shot-l2', TYPED, NARR);
  createShotDrafts({ drafts, writer, id: ID }).forget('l2');
  assert.equal(map.size, 0);
  assert.deepEqual(writes, [['cancel', ID, 'shot-l2']]);
});

// ---- the box ----
const view = (ui = {}) => { const s = withClip(); return String(detailView(s, s.lines[1], ui)); };

test('a restored box shows "Restored your unsaved typing" and a visible "Clear my typing" button', () => {
  const html = view({ shotTexts: { [L2()]: TYPED }, shotNotes: { [L2()]: 'restored' } });
  assert.match(html, /Restored your unsaved typing/);
  assert.match(html, /<button type="button" class="btn sm" data-shotdraft="discard">Clear my typing<\/button>/);
  assert.doesNotMatch(html, /saved version/i, 'this box has no saved version');
  assert.ok(html.indexOf('Restored your unsaved typing') < html.indexOf('<textarea'), 'the notice is above the box');
  assert.doesNotMatch(html, /\sstyle=/i);
});

test('no notice when nothing was restored, and none for another line', () => {
  assert.doesNotMatch(view({ shotTexts: { [L2()]: TYPED } }), /data-shotdraft/);
  assert.doesNotMatch(view({ shotNotes: { other_line: 'restored' } }), /data-shotdraft/);
});

// ---- the actions ----
function screen(answer = {}) {
  const box = { ui: { selected: L2(), busy: false, error: null, confirm: null, recapture: [], session: { changes: [], mixPickId: null }, shotTexts: {}, shotNotes: {} } };
  const kept = store();
  const state = withClip();
  const ctx = {
    id: ID,
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => {},
    $: () => null,
    go: () => {},
    calls: { remake: async () => { answer.during?.(); if (answer.fail) throw new Error('refused'); return answer.body ?? {}; } },
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
    shotDrafts: createShotDrafts({ drafts: kept.drafts, writer: kept.writer, id: ID }),
  };
  return { box, kept, actions: createActions(ctx) };
}

test('typing in the box is handed to the draft writer', () => {
  const s = screen();
  s.actions.typeShot(L2(), TYPED);
  assert.deepEqual(s.kept.writes, [[ID, `shot-${L2()}`, TYPED, NARRATION()]]);
  assert.equal(s.box.ui.shotTexts[L2()], TYPED, 'the screen still keeps the words as before');
});

test('a shot that was sent clears the kept typing and its notice', async () => {
  const s = screen();
  s.kept.drafts.save(ID, `shot-${L2()}`, TYPED, NARRATION());
  s.actions.typeShot(L2(), TYPED);
  s.box.ui = { ...s.box.ui, shotNotes: { [L2()]: 'restored' } };
  await s.actions.remake(L2());
  assert.equal(s.kept.map.size, 0, 'nothing kept any more');
  assert.equal(s.box.ui.shotNotes[L2()], undefined);
});

test('words typed while the shot is being sent are not thrown away when the send returns', async () => {
  const more = `${TYPED}, in warm light`;
  const hold = { during: null };
  const s = screen(hold);
  s.actions.typeShot(L2(), TYPED);
  hold.during = () => s.actions.typeShot(L2(), more); // he types on while the request is out
  await s.actions.remake(L2());
  assert.equal(s.box.ui.shotTexts[L2()], more, 'the box keeps what he typed last');
  assert.deepEqual(s.kept.writes.at(-1), [ID, `shot-${L2()}`, more, NARRATION()], 'and it is still on its way to be kept');
  assert.equal(s.kept.writes.some((w) => w[0] === 'cancel'), false, 'nothing was forgotten');
});

test('a refused shot, or one that waits behind a full queue, keeps the typing', async () => {
  const refused = screen({ fail: true });
  refused.kept.drafts.save(ID, `shot-${L2()}`, TYPED, NARRATION());
  refused.actions.typeShot(L2(), TYPED);
  await refused.actions.remake(L2());
  assert.equal(refused.kept.map.size, 1);
  const waiting = screen({ body: { shot: { state: 'wait' }, wait: { message: 'Waiting', fix: 'Wait' } } });
  waiting.kept.drafts.save(ID, `shot-${L2()}`, TYPED, NARRATION());
  waiting.actions.typeShot(L2(), TYPED);
  await waiting.actions.remake(L2());
  assert.equal(waiting.kept.map.size, 1);
});

test('"Clear my typing" empties the box, forgets the typing and drops the notice', () => {
  const s = screen();
  s.kept.drafts.save(ID, `shot-${L2()}`, TYPED, NARRATION());
  s.actions.typeShot(L2(), TYPED);
  s.box.ui = { ...s.box.ui, shotNotes: { [L2()]: 'restored' } };
  s.actions.discardShotDraft(L2());
  assert.equal(s.kept.map.size, 0);
  assert.equal(s.box.ui.shotTexts[L2()] ?? '', '');
  assert.equal(s.box.ui.shotNotes[L2()], undefined);
});
