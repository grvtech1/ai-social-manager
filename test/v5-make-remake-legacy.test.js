// S12d review follow-up (MEDIUM 1): a line whose AI clip or Real screen is already saved on a face-first opening (or on his own media) is not newly blocked (no "Fix shot N",
// Next: Check and the approval stay), but the remake route always starts a NEW run that the render would ignore, so it refuses (409 look_unsupported). The screen must not
// offer "Make it again" there: the Make state carries `remakeBlock` for exactly that line and the shot model turns the button off with the block sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const make = (change = (m) => m) => deepFreeze(fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight }));
const withLine = (patch) => make((m) => { Object.assign(m.lines.find((l) => l.lineId === 'l4'), patch); return m; });
const SESSION = { changes: [], mixPickId: null };

test('fromMake keeps remakeBlock only as "media" or "opening", and nothing else', () => {
  assert.equal(selectedLine(withLine({ look: 'clip', remakeBlock: 'opening' }), 'l4').remakeBlock, 'opening');
  assert.equal(selectedLine(withLine({ look: 'clip', remakeBlock: 'media' }), 'l4').remakeBlock, 'media');
  assert.equal(selectedLine(withLine({ look: 'clip', remakeBlock: 'x' }), 'l4').remakeBlock, null);
  assert.equal(selectedLine(withLine({ look: 'clip' }), 'l4').remakeBlock, null);
});

test('Make it again is off, with the block sentence, on a legacy line the remake route would refuse (an AI clip saved on the opening)', () => {
  const s = withLine({ look: 'clip', remakeBlock: 'opening' });
  const remake = sideButtons(s, selectedLine(s, 'l4'), SESSION).remake;
  assert.equal(remake.disabled, true);
  assert.match(remake.reason, /opening, where your face comes first/);
  assert.match(remake.reason, /an AI clip cannot go in there/);
});

test('the same for a Real screen line on his own media, and the line stays unblocked for Next: Check (no block)', () => {
  const s = withLine({ look: 'screen', remakeBlock: 'media' });
  const line = selectedLine(s, 'l4');
  assert.equal(line.block, null, 'the exemption of S12d: not newly blocked');
  const remake = sideButtons(s, line, SESSION).remake;
  assert.equal(remake.disabled, true);
  assert.match(remake.reason, /already shows your own media/);
});

test('a line with no remakeBlock keeps its Make it again button as before', () => {
  const s = withLine({ look: 'clip' });
  assert.notEqual(sideButtons(s, selectedLine(s, 'l4'), SESSION).remake.reason.includes('your face comes first'), true);
});
