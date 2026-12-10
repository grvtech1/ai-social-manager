// App v5 P1B (PR B4): the Script screen's line rules. Pure and immutable: counts, "N lines, about Xs", the look menu, an optimistic
// look change that returns a NEW state, and the one note above the lines (planning, picked, taken back).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { LOOKS } from '../public/v5/features/home/home.model.js';
import { menuLooks, stepLook, lookCounts, headline, clock, roleText, setLookOptimistic, withLine, lookNotes, linesWithoutLook } from '../public/v5/features/script/lines.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = () => fromLooks(DATA);
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

test('lookCounts: how many lines use each look, and how many have none yet', () => {
  assert.deepEqual(lookCounts(state().lines), { face: 2, '3d': 1, screen: 1, riso: 1, clip: 1, text: 1, other: 0, none: 1 });
  assert.deepEqual(lookCounts([]), { face: 0, '3d': 0, screen: 0, riso: 0, clip: 0, text: 0, other: 0, none: 0 });
  const odd = fromLooks({ ...DATA, lines: [{ ...DATA.lines[0], look: 'hologram' }, DATA.lines[1]] });
  assert.deepEqual(lookCounts(odd.lines), { face: 0, '3d': 0, screen: 0, riso: 0, clip: 0, text: 1, other: 1, none: 0 }, 'a look this screen does not know counts as "other", never as NaN');
});

test('headline: "8 lines · about 48 seconds"; one line is singular; unknown length leaves the seconds out', () => {
  assert.equal(headline(state()), '8 lines · about 48 seconds');
  assert.equal(headline({ lineCount: 1, seconds: 1 }), '1 line · about 1 second');
  assert.equal(headline({ lineCount: 5, seconds: null }), '5 lines');
  assert.equal(headline({ lineCount: 3, seconds: 47.6 }), '3 lines · about 48 seconds');
});

test('clock: seconds into the video as m:ss; null gives nothing', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(4), '0:04');
  assert.equal(clock(41), '0:41');
  assert.equal(clock(61.4), '1:01');
  assert.equal(clock(600), '10:00');
  assert.equal(clock(null), '');
});

test('roleText: only the hook and the ask for comments are named', () => {
  assert.equal(roleText('hook'), 'Hook');
  assert.equal(roleText('cta'), 'Ask for comments');
  assert.equal(roleText('point'), '');
  assert.equal(roleText(''), '');
});

test('menuLooks: the 6 looks in catalog order with Paper drawing (his manual pick) last; each has its use and the tag class', () => {
  const menu = menuLooks(state());
  assert.deepEqual(menu.map((m) => m.key), ['face', '3d', 'screen', 'clip', 'text', 'riso']);
  assert.equal(menu.at(-1).label, 'Paper drawing');
  assert.deepEqual(menu.map((m) => m.tag), ['t-face', 't-3d', 't-scr', 't-clip', 't-text', 't-riso']);
  assert.ok(menu.every((m) => m.use.length > 3 && m.label));
  assert.equal(menu[0].use, 'hooks and opinions');
});

test('menuLooks: the same keys as the Home catalog (one list of looks), also without the server list', () => {
  assert.deepEqual([...menuLooks(state()).map((m) => m.key)].sort(), LOOKS.map((l) => l.key).sort());
  assert.deepEqual([...menuLooks({ looks: [] }).map((m) => m.key)].sort(), LOOKS.map((l) => l.key).sort());
});

test('menuLooks: 3D and Paper drawing say "Planned. It is made in the Make step"; the others say nothing', () => {
  const by = Object.fromEntries(menuLooks(state()).map((m) => [m.key, m.note]));
  assert.equal(by['3d'], 'Planned. It is made in the Make step');
  assert.equal(by.riso, 'Planned. It is made in the Make step');
  assert.equal(by.face, '');
  assert.equal(by.screen, '');
  assert.equal(by.text, '');
  assert.equal(by.clip, '');
});

test('stepLook: Up and Down move through the menu and stop at the ends; no look yet starts at the first', () => {
  const keys = menuLooks(state()).map((m) => m.key);
  assert.equal(stepLook(keys, 'face', 1), '3d');
  assert.equal(stepLook(keys, 'riso', 1), 'riso');
  assert.equal(stepLook(keys, 'face', -1), 'face');
  assert.equal(stepLook(keys, 'riso', -1), 'text');
  assert.equal(stepLook(keys, null, 1), 'face');
  assert.equal(stepLook(keys, null, -1), 'face');
  assert.equal(stepLook(keys, 'bogus', 1), 'face');
});

test('setLookOptimistic: a NEW state with that line set to his pick; the input (even frozen) and the other lines are untouched', () => {
  const before = deepFreeze(state());
  const after = setLookOptimistic(before, 's3', 'riso');
  assert.notEqual(after, before);
  assert.notEqual(after.lines, before.lines);
  const [was, now] = [before.lines[2], after.lines[2]];
  assert.equal(was.look, 'screen');
  assert.deepEqual({ look: now.look, source: now.source, reason: now.reason, pickId: now.pickId, rev: now.rev }, { look: 'riso', source: 'owner', reason: '', pickId: null, rev: was.rev });
  assert.equal(after.lines[0], before.lines[0], 'other lines are the same objects');
  assert.ok(Object.isFrozen(after) && Object.isFrozen(after.lines) && Object.isFrozen(now));
});

test('setLookOptimistic: the old picture no longer fits the new look, so the line shows a neutral well until the server answers; a rollback brings the picture back', () => {
  const before = state();
  assert.equal(before.lines[2].frame.kind, 'page');
  const after = setLookOptimistic(before, 's3', 'text');
  assert.deepEqual(after.lines[2].frame, { kind: 'none', url: null, text: null, real: false });
  assert.ok(Object.isFrozen(after.lines[2].frame));
  assert.equal(before.lines[2].frame.url, '/files/pages/gemini-tasks.png', 'the input is untouched');
  assert.deepEqual(withLine(after, before.lines[2]).lines[2].frame, before.lines[2].frame);
});

test('setLookOptimistic: picking for a line with no look lowers the "no look yet" count; choosing the same look or an unknown line changes nothing', () => {
  const before = state();
  assert.equal(before.unplanned, 1);
  assert.equal(setLookOptimistic(before, 's7', 'face').unplanned, 0);
  assert.equal(setLookOptimistic(before, 's1', 'face'), before, 'the look already there');
  assert.equal(setLookOptimistic(before, 'nope', 'face'), before);
  assert.equal(setLookOptimistic(before, 's1', 'neon'), before, 'a look that is not in the catalog');
});

test('setLookOptimistic: picking a known look on a line whose look this screen did not know clears the "Other look" flag at once', () => {
  const odd = fromLooks({ ...DATA, lines: [{ ...DATA.lines[0], look: 'hologram' }, DATA.lines[1]] });
  const id = odd.lines[0].lineId;
  assert.equal(odd.lines[0].unknownLook, true);
  const after = setLookOptimistic(odd, id, 'screen');
  assert.equal(after.lines[0].look, 'screen');
  assert.ok(!after.lines[0].unknownLook, 'the tag no longer reads Other look');
  assert.equal(lookCounts(after.lines).other, 0);
  assert.equal(odd.lines[0].unknownLook, true, 'the input is untouched (a rollback brings the flag back)');
});

test('withLine: swaps in the line the server answered (or the old one, to roll back) as a new state', () => {
  const before = state();
  const changed = setLookOptimistic(before, 's2', '3d');
  const answered = withLine(changed, { ...changed.lines[1], rev: 2 });
  assert.equal(answered.lines[1].rev, 2);
  assert.equal(answered.lines[1].look, '3d');
  const rolledBack = withLine(changed, before.lines[1]);
  assert.deepEqual(rolledBack.lines, before.lines);
  assert.equal(rolledBack.unplanned, before.unplanned);
  assert.equal(withLine(before, { lineId: 'nope', look: 'face' }), before);
});

test('linesWithoutLook counts what the plan still has to do', () => {
  assert.equal(linesWithoutLook(state()), 1);
  assert.equal(linesWithoutLook({ lines: [] }), 0);
});

const PICK = { kind: 'pick', reason: 'Looks picked from what each line shows.', undoId: 'pck_lookplan0001' };

test('lookNotes: the AI PICK with its Undo, and under it what is going on: planning, "taken back" with Plan looks again, or "no look yet"', () => {
  const s = state();
  assert.deepEqual(lookNotes(s, { planning: true }), [PICK, { kind: 'planning' }]);
  assert.deepEqual(lookNotes(s, { undone: true }), [PICK, { kind: 'undone' }]);
  const planned = setLookOptimistic(s, 's7', 'face');
  assert.deepEqual(lookNotes(planned, {}), [PICK]);
});

test('lookNotes: the fixture (one line has no look, the others are AI picks) shows the pick with its Undo AND "Some lines have no look yet" together', () => {
  assert.deepEqual(lookNotes(state(), {}), [PICK, { kind: 'missing' }]);
});

test('lookNotes: lines with no look and no pick say so alone; hand-picked lines say nothing', () => {
  const none = fromLooks({ ...DATA, lines: DATA.lines.map((l) => ({ ...l, source: 'owner', pickId: null })) });
  assert.deepEqual(lookNotes(none, {}), [{ kind: 'missing' }]);
  const handPicked = fromLooks({ ...DATA, unplanned: 0, lines: DATA.lines.map((l) => ({ ...l, look: 'face', source: 'owner', pickId: null })) });
  assert.deepEqual(lookNotes(handPicked, {}), []);
});

test('lookNotes: an open pick whose lines he has all changed since has nothing left to undo, so no Undo button', () => {
  const lines = DATA.lines.map((l) => ({ ...l, look: l.look ?? 'face', source: 'owner', pickId: null }));
  assert.deepEqual(lookNotes(fromLooks({ ...DATA, unplanned: 0, lines }), {}), []);
});

test('lookNotes is frozen', () => {
  assert.ok(Object.isFrozen(lookNotes(state(), {})));
});
