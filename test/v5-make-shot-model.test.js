// App v5 P1D (PR D4): the selected shot model (pure). The "Show this line as" tiles (state, estimate, reason, Fix, Paper last
// "Pick by hand"), the side buttons and their states, and the arrow keys between cards. Inputs are frozen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { selectedLine, optionTiles, sideButtons, moveSelection, defaultSelection } from '../public/v5/features/make/shot.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const make = (change = (m) => m, opts = {}) => deepFreeze(fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts }));
const line = (state, id) => selectedLine(state, id);

test('selectedLine: the chosen line, else the first; defaultSelection is the first line', () => {
  const s = make();
  assert.equal(line(s, 'l4').n, 4);
  assert.equal(line(s, 'nope').n, 1);
  assert.equal(defaultSelection(s), 'l1');
  assert.equal(selectedLine(make((m) => { m.lines = []; return m; }), 'l1'), null);
});

test('a paused shot (waits for D: or space on C:): Make it again is off with that reason, never "Try again"', () => {
  const s = make((m) => { Object.assign(m.shots.find((x) => x.lineId === 'l7'), { state: 'paused', progress: null, position: null, ahead: [] }); return m; });
  const b = sideButtons(s, line(s, 'l7'), { changes: [], mixPickId: null });
  assert.equal(b.remake.disabled, true);
  assert.equal(b.remake.reason, 'This shot waits for the second drive or free space on the main drive.');
});

test('tiles: every catalog look, Paper drawing last and marked "Pick by hand"', () => {
  const tiles = optionTiles(make(), line(make(), 'l4'));
  assert.deepEqual(tiles.map((t) => t.key), ['face', '3d', 'screen', 'clip', 'text', 'riso']);
  assert.equal(tiles.at(-1).byHand, true);
  assert.ok(tiles.slice(0, -1).every((t) => !t.byHand));
});

test('tiles: In use on the line\'s look; frames prefer the made preview, then the line\'s own frame, then the catalog frame', () => {
  const s = make();
  assert.equal('samples' in FIX.make.lines[0], false, 'the D2 answer has no lines[].samples');
  const tiles = optionTiles(s, line(s, 'l4'));
  const t = (k) => tiles.find((x) => x.key === k);
  assert.equal(t('3d').inUse, true);
  assert.equal(tiles.filter((x) => x.inUse).length, 1);
  assert.equal(t('3d').img, '/v5/looks/d3b.jpg');
  assert.equal(t('riso').img, '/v5/looks/riso.jpg', 'no samples: the catalog still from his reels');
  assert.equal(t('clip').img, '/v5/looks/clip.jpg');
  const withSamples = make((m) => { m.lines[3].samples = { riso: '/v5/looks/riso2.jpg' }; return m; });
  assert.equal(optionTiles(withSamples, line(withSamples, 'l4')).find((x) => x.key === 'riso').img, '/v5/looks/riso2.jpg', 'an answer that has samples still uses them');
  assert.equal(t('face').img, '/v5/looks/face.jpg');
  assert.equal(t('text').img, null);
  assert.equal(t('text').card, true);
  assert.equal(t('text').cardText, 'India mein free hai, bina subscription.');
});

test('tiles: estimates read "ready" or "about 1 min" from the server, and nothing when it cannot say: never a default number', () => {
  const s = make();
  const tiles = optionTiles(s, line(s, 'l4'));
  const t = (k) => tiles.find((x) => x.key === k);
  assert.equal(t('face').est, 'ready');
  assert.equal(t('text').est, 'ready');
  assert.equal(t('screen').est, 'about 1 min');
  assert.equal(t('3d').est, 'ready', 'the look in use is made already');
  const none = make((m) => m, { estimates: null });
  const t2 = optionTiles(none, line(none, 'l4')).find((x) => x.key === 'screen');
  assert.equal(t2.est, 'time not checked');
  const empty = structuredClone(FIX.estimates);
  empty.lines[3].byLook.screen = { minutes: null, label: '', basis: 'none', samples: 0 };
  const s3 = make((m) => m, { estimates: empty });
  assert.equal(optionTiles(s3, line(s3, 'l4')).find((x) => x.key === 'screen').est, '', 'no time to tell is no words at all');
});

test('tiles: an unavailable look stays visible, dimmed, with its reason AND Fix, and cannot be picked', () => {
  const s = make();
  const clip = optionTiles(s, line(s, 'l4')).find((x) => x.key === 'clip');
  assert.equal(clip.available, false);
  assert.equal(clip.dim, true);
  assert.equal(clip.disabled, true);
  assert.equal(clip.reason, 'The Kaggle hours for this week are used up.');
  assert.match(clip.fix, /Monday/);
});

test('tiles: a PC that was not checked shows heavy looks as "not checked" with a Fix; Your face and Text card stay usable', () => {
  const s = make((m) => m, { preflight: null });
  const tiles = optionTiles(s, line(s, 'l4'));
  const t = (k) => tiles.find((x) => x.key === k);
  assert.equal(t('screen').available, null);
  assert.equal(t('screen').est, 'not checked');
  assert.ok(t('screen').reason && t('screen').fix);
  assert.equal(t('screen').disabled, false, 'he may still pick it: the server checks again');
  assert.equal(t('3d').est, 'ready', 'a shot made already is ready whatever the PC check says');
  assert.equal(t('face').available, true);
  assert.equal(t('face').est, 'ready');
  assert.equal(t('text').available, true);
});

test('tiles: on the phone (no writes) every tile is off', () => {
  const s = make((m) => { m.canWrite = false; return m; });
  assert.ok(optionTiles(s, line(s, 'l4')).every((t) => t.disabled));
});

test('tiles: the line in use is never "disabled" for being in use, and picking it again is a no-op flag', () => {
  const s = make();
  const t = optionTiles(s, line(s, 'l4')).find((x) => x.key === '3d');
  assert.equal(t.disabled, false);
  assert.equal(t.inUse, true);
});

test('side buttons: Make it again on a ready shot; off while it is being made; off on the phone with the laptop note', () => {
  const s = make();
  const ready = sideButtons(s, line(s, 'l4'), {});
  assert.equal(ready.remake.label, 'Make it again');
  assert.equal(ready.remake.disabled, false);
  assert.equal(ready.note, 'Each change only remakes this shot.');
  const busy = sideButtons(s, line(s, 'l7'), {});
  assert.equal(busy.remake.disabled, true);
  assert.equal(busy.remake.reason, 'This shot is being made now.');
  const phone = make((m) => { m.canWrite = false; return m; });
  const off = sideButtons(phone, line(phone, 'l4'), {});
  assert.equal(off.remake.disabled, true);
  assert.equal(off.undo.disabled, true);
  assert.equal(off.laptop, 'Change this at the laptop');
});

test('side buttons: a shot not made yet says "Make this shot"; a look that cannot be made gives its reason', () => {
  const notMade = make((m) => { m.shots = m.shots.filter((x) => x.lineId !== 'l3'); return m; });
  assert.equal(sideButtons(notMade, line(notMade, 'l3'), {}).remake.label, 'Make this shot');
  const clip = make((m) => { m.shots = m.shots.filter((x) => x.lineId !== 'l6'); return m; });
  const b = sideButtons(clip, line(clip, 'l6'), {});
  assert.equal(b.remake.disabled, true);
  assert.equal(b.remake.reason, 'The Kaggle hours for this week are used up.');
});

test('side buttons: Paper drawing says the whole video is remade', () => {
  const s = make();
  assert.match(sideButtons(s, line(s, 'l5'), {}).note, /whole video/);
});

test('side buttons: Undo last change = this session\'s last change on this shot, else the last Mix, else off', () => {
  const s = make();
  const l4 = line(s, 'l4');
  const none = sideButtons(s, l4, {});
  assert.equal(none.undo.disabled, true);
  assert.equal(none.undo.kind, null);
  const own = sideButtons(s, l4, { changes: [{ lineId: 'l4', from: 'screen', to: '3d' }] });
  assert.equal(own.undo.kind, 'look');
  assert.equal(own.undo.label, 'Undo last change');
  assert.equal(own.undo.disabled, false);
  const other = sideButtons(s, l4, { changes: [{ lineId: 'l2', from: 'screen', to: '3d' }] });
  assert.equal(other.undo.kind, null);
  const mix = sideButtons(s, l4, { mixPickId: 'pck_x' });
  assert.equal(mix.undo.kind, 'mix');
  assert.equal(mix.undo.label, 'Undo the mix');
});

test('moveSelection: arrows move along the row and stop at the ends; Home and End jump', () => {
  const ids = ['l1', 'l2', 'l3'];
  assert.equal(moveSelection(ids, 'l1', 'ArrowRight'), 'l2');
  assert.equal(moveSelection(ids, 'l2', 'ArrowLeft'), 'l1');
  assert.equal(moveSelection(ids, 'l3', 'ArrowRight'), 'l3');
  assert.equal(moveSelection(ids, 'l1', 'ArrowLeft'), 'l1');
  assert.equal(moveSelection(ids, 'l2', 'Home'), 'l1');
  assert.equal(moveSelection(ids, 'l1', 'End'), 'l3');
  assert.equal(moveSelection(ids, 'l1', 'a'), null);
  assert.equal(moveSelection([], 'l1', 'ArrowRight'), null);
});

const LONG = 'This line is too long for a 3D shot (more than 15 seconds).';
const LONG_FIX = 'Split it into two lines in the script, or pick another look.';
const longLine = (id, extra = {}) => (m) => { Object.assign(m.lines.find((l) => l.lineId === id), { long3d: true, ...extra }); return m; };

test('long 3D: the 3D tile of a line over 15 s is dim and off with its reason and Fix; the other tiles are not touched', () => {
  const s = make(longLine('l1'));
  const tiles = optionTiles(s, line(s, 'l1'));
  const three = tiles.find((x) => x.key === '3d');
  assert.deepEqual([three.available, three.dim, three.disabled, three.reason, three.fix], [false, true, true, LONG, LONG_FIX]);
  for (const t of tiles.filter((x) => x.key !== '3d')) assert.equal(t.reason === LONG, false, t.key);
  assert.equal(tiles.find((x) => x.key === 'face').disabled, false);
});

test('long 3D: a line that is not long keeps its 3D tile usable', () => {
  const s = make(longLine('l1', { long3d: false }));
  const three = optionTiles(s, line(s, 'l1')).find((x) => x.key === '3d');
  assert.deepEqual([three.available, three.dim, three.disabled, three.reason], [true, false, false, '']);
  const plain = make();
  assert.equal(optionTiles(plain, line(plain, 'l1')).find((x) => x.key === '3d').disabled, false, 'an answer with no long3d flag at all');
});

test('long 3D: a 3D look that is already unavailable keeps its own reason', () => {
  const off = make((m) => { m.availability['3d'] = { available: false, reason: 'Chrome is missing.', fix: 'Install it.' }; return longLine('l1')(m); });
  const t = optionTiles(off, line(off, 'l1')).find((x) => x.key === '3d');
  assert.deepEqual([t.reason, t.fix], ['Chrome is missing.', 'Install it.']);
});

test('long 3D: Make it again is off for a 3D line over 15 s, with that reason; not for another look', () => {
  const s = make(longLine('l4'));
  const b = sideButtons(s, line(s, 'l4'), {});
  assert.deepEqual([b.remake.disabled, b.remake.reason], [true, LONG]);
  const other = make(longLine('l4', { look: 'screen' }));
  assert.equal(sideButtons(other, line(other, 'l4'), {}).remake.reason === LONG, false);
  const phone = make((m) => { m.canWrite = false; return longLine('l4')(m); });
  assert.equal(sideButtons(phone, line(phone, 'l4'), {}).remake.reason, 'Change this at the laptop', 'the laptop reason comes first');
});

test('long 3D: a PC that was not checked still shows the long-line reason, since that refusal is certain', () => {
  const s = make(longLine('l1'), { preflight: null });
  const three = optionTiles(s, line(s, 'l1')).find((x) => x.key === '3d');
  assert.deepEqual([three.available, three.reason, three.disabled], [false, LONG, true]);
});

test('long 3D: Make it again for a 3D line that is already unavailable on this PC keeps that reason', () => {
  const s = make((m) => { m.availability['3d'] = { available: false, reason: 'Chrome is missing.', fix: 'Install it.' }; return longLine('l4')(m); });
  const b = sideButtons(s, line(s, 'l4'), {});
  assert.deepEqual([b.remake.disabled, b.remake.reason], [true, 'Chrome is missing.']);
});
